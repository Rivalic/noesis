export const MAX_PDF_BYTES = 16 * 1024 * 1024;
export const MAX_TEXT_BYTES = 1400000;
export const MAX_DOCUMENT_CHARS = 350000;
export const MAX_PAGES = 100;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

export class ImportError extends Error {
  constructor(message) { super(message); this.name = "ImportError"; }
}

export function classifyFile(name, size) {
  if (typeof name !== "string" || !Number.isFinite(size) || size <= 0)
    throw new ImportError("Choose a nonempty PDF, plain text or Markdown file.");
  const suffix = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  const kind = suffix === "pdf" ? "pdf" : ["txt", "md", "markdown"].includes(suffix) ? "text" : null;
  if (!kind) throw new ImportError("Supported formats: PDF, .txt and .md/.markdown. Convert other documents to one of these first.");
  if (size > (kind === "pdf" ? MAX_PDF_BYTES : MAX_TEXT_BYTES))
    throw new ImportError(kind === "pdf" ? "PDF exceeds the 16 MiB import limit." : "Text file exceeds the 1.4 MB import limit.");
  return kind;
}

export function validatePdfHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 8 || bytes.length > MAX_PDF_BYTES)
    throw new ImportError("Choose a nonempty PDF up to 16 MiB.");
  const prefix = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  if (!/%PDF-[12]\.\d/.test(prefix)) throw new ImportError("The file does not have a valid PDF header.");
  return true;
}

export function normalizeExtractedText(text) {
  return text.replace(CONTROL_CHARS, " ").replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{4,}/g, "\n\n\n").trim();
}

export function parseTextBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_TEXT_BYTES)
    throw new ImportError("Choose a nonempty UTF-8 text file up to 1.4 MB.");
  let decoded;
  try { decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new ImportError("This text file is not valid UTF-8."); }
  if (decoded.length > MAX_DOCUMENT_CHARS) throw new ImportError("Extracted text exceeds 350,000 characters.");
  // Plain text and Markdown remain text, never parsed as HTML. Form feed marks an explicit section boundary.
  const rawSections = decoded.split("\f");
  if (rawSections.length > MAX_PAGES) throw new ImportError("Text contains more than 100 sections.");
  const pages = rawSections.map((text, index) => ({ page: index + 1, text: normalizeExtractedText(text) }));
  if (!pages.some(page => page.text.length)) throw new ImportError("No readable text found.");
  return pages;
}

export async function extractPdfPages(bytes, { signal, timeoutMs = 30000 } = {}) {
  validatePdfHeader(bytes);
  if (signal?.aborted) throw new ImportError("Import cancelled.");
  let task, timer, abortListener, timedOut = false, passwordRequired = false;
  const halt = new Promise((_, reject) => {
    timer = setTimeout(() => { timedOut = true; reject(new ImportError("PDF extraction timed out. Try a smaller text-based PDF.")); }, timeoutMs);
    abortListener = () => reject(new ImportError("Import cancelled."));
    signal?.addEventListener("abort", abortListener, { once: true });
  });
  // The timeout covers loading the local PDF.js module, parsing and text extraction.
  try {
    return await Promise.race([halt, (async () => {
      const pdfjs = await import("/pdfjs/pdf.mjs");
      if (signal?.aborted || timedOut) throw new ImportError("Import cancelled.");
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.mjs";
      task = pdfjs.getDocument({
        data: bytes,
        cMapUrl: "/pdfjs/cmaps/",
        cMapPacked: true,
        standardFontDataUrl: "/pdfjs/standard_fonts/",
        disableAutoFetch: true,
        disableRange: true,
        disableStream: true,
        disableFontFace: true,
        useSystemFonts: false,
        useWasm: false,
        enableXfa: false,
        stopAtErrors: true
      });
      task.onPassword = () => { passwordRequired = true; void task.destroy(); };
      const doc = await task.promise;
      if (!Number.isInteger(doc.numPages) || doc.numPages < 1 || doc.numPages > MAX_PAGES)
        throw new ImportError("PDF must contain 1–100 pages.");
      const pages = [];
      let total = 0;
      for (let number = 1; number <= doc.numPages; number++) {
        if (signal?.aborted || timedOut) throw new ImportError("Import cancelled.");
        const page = await doc.getPage(number);
        const reader = page.streamTextContent({ includeMarkedContent: false }).getReader();
        const pieces = [];
        let pageChars = 0;
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (signal?.aborted || timedOut) throw new ImportError("Import cancelled.");
            for (const item of value.items || []) {
              if (typeof item.str !== "string") continue;
              const piece = item.str + (item.hasEOL ? "\n" : " ");
              pageChars += piece.length;
              if (total + pageChars > MAX_DOCUMENT_CHARS)
                throw new ImportError("Extracted PDF text exceeds 350,000 characters. Use a shorter document.");
              pieces.push(piece);
            }
          }
        } finally {
          try { await reader.cancel(); } catch {}
          reader.releaseLock();
          page.cleanup();
        }
        const text = normalizeExtractedText(pieces.join(""));
        total += text.length;
        pages.push({ page: number, text });
      }
      if (!pages.some(page => page.text.length))
        throw new ImportError("No readable text found. Scanned/image-only PDFs need OCR before importing.");
      return pages;
    })()]);
  } catch (error) {
    if (passwordRequired) throw new ImportError("Password-protected PDFs are not supported. Use an authorized, unlocked copy.");
    if (error instanceof ImportError) throw error;
    throw new ImportError("Could not read this PDF. Check that it is a valid, text-based document.");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abortListener);
    if (task) {
      try { await task.destroy(); } catch {}
    }
  }
}

export async function importStudyFile(file, { signal } = {}) {
  const kind = classifyFile(file.name, file.size);
  if (signal?.aborted) throw new ImportError("Import cancelled.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (signal?.aborted) throw new ImportError("Import cancelled.");
  const pages = kind === "pdf" ? await extractPdfPages(bytes, { signal }) : parseTextBytes(bytes);
  // Do not retain the original PDF bytes or local path in app state.
  return { kind, pages };
}