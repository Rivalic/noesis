<div align="center">
  <img src="assets/noesis-banner.svg" width="100%" alt="NOESIS, the study workbench, original book and understanding-inspired academic illustration">
  <h3>From reading to understanding.</h3>
  <p>A local-first study workspace that turns your own source material into cited reading aids, practice questions and structured study sessions.</p>
  <p><code>JavaScript</code> &nbsp; <code>PDF.js</code> &nbsp; <code>Node.js</code> &nbsp; <code>Optional local Ollama</code></p>
</div>

---

## What is NOESIS?

NOESIS takes its name from the Greek idea of understanding. It is a privacy-conscious learning workbench for studying text-based PDFs, plain text and Markdown without creating an account or automatically uploading study materials.

Select a source passage and choose **Simplify**, **Give an example**, or **Test me**. Every study aid stays connected to its source document and exact PDF page. The default mode is deterministic and useful offline after installation; optional local model assistance adds genuinely generated explanations and examples if you bring your own installed local Ollama model.

## The workspace

<img src="assets/workspace-preview.jpg" width="100%" alt="Actual NOESIS dashboard showing a source-cited reading workspace with an original networking lesson, document library, review progress and study planner">

<details>
<summary><strong>See the example and learning interface</strong></summary>

<img src="assets/example-preview.jpg" width="100%" alt="Actual NOESIS learning workspace with Simplify, Give an example, Test me, and an example taken from the selected fictional source passage">

</details>

*Actual local-browser screenshots. The lesson shown is the original fictional study demo, not a user's uploaded document.*

| Study feature | What it does |
| :--- | :--- |
| **Import a document** | PDF.js extracts readable PDF text using a local browser worker. TXT and Markdown are read as plain UTF-8 text. |
| **Page-cited search** | Search across session documents, select a passage and jump to its original extracted PDF page or text section. |
| **Simplify** | Choose Beginner, Intermediate or Exam level; the default reading aid selects and organizes actual source wording. Optional local model mode can generate a more natural rephrasing after confirmation. |
| **Give an example** | Shows an explicit source-grounded example when available. Otherwise provides a clearly labeled practice template instead of making up factual examples. Optional local model generates an unverified suggested example. |
| **Test me & flashcards** | Generates a source-based cloze question, checks an exact answer, supports reveal and self-graded flashcards. Optional local model can suggest a study question without replacing the deterministic quiz. |
| **Review & plan** | Schedule session-only card reviews, check due cards, and distribute document pages across study days before a chosen exam date. |

## Run locally

Requires **Node.js 22.13+** and a modern browser. The exact PDF.js dependency is pinned in the lockfile.

```bash
git clone https://github.com/Rivalic/noesis.git
cd noesis
npm ci --omit=optional --ignore-scripts
npm start
```

Open **http://127.0.0.1:4174**. This numeric loopback address is intentional: the local server rejects other hostnames. No account, provider API key, cloud subscription, or external model is needed.

Use another local port if required:

```bash
node server.mjs 4180
```

Once dependencies are installed, the default study tools and PDF extraction run locally without internet access.

## Start with the original demo

The included four-page lesson, **The journey of a network message**, introduces packets, addressing/DNS, transport and TLS using self-authored teaching prose and fictional examples. It is not taken from a real private document, textbook, or network log.

1. Load the demo and select a passage.
2. Try the three level options and **Give an example**.
3. Use **Test me** to answer the source cloze question.
4. Create a flashcard, reveal the answer and grade yourself.
5. Choose a target exam date and daily study time.
6. Try the actual PDF import path using [the original four-page demo PDF](fixtures/noesis-demo.pdf).

The PDF fixture can be regenerated from the original demo text using:

```bash
node scripts/generate-demo-pdf.mjs
```

## Supported study materials

- Text-based PDF files up to **16 MiB**, up to **100 pages**.
- UTF-8 `.txt`, `.md` and `.markdown` up to **1.4 MB**. Form feeds indicate explicit sections; without page delimiters the text is a single source section.
- Up to **350,000 extracted text characters per document**, five simultaneous session documents, and 650,000 total text characters in the session library.
- Original PDF page numbers are preserved. Text documents use source sections rather than claiming original pagination. Search snippets and reading aids preserve complete Unicode characters and grapheme clusters in modern browsers, including joined emoji and combining marks. Case-folded search matches are mapped back to the original source text; a pathological single grapheme larger than the passage limit is rejected.
- Password-protected, malformed, oversized and image-only/scanned PDFs are rejected or reported with a clear explanation. OCR, document editing, rich PDF rendering, Word and PowerPoint import are not included.

Original PDF bytes are passed only to the browser's local PDF.js worker for text extraction, not to the application server. Only extracted source text remains in session memory, and no document filename or full document is included in an optional model request.

## Optional local model assistance

The default mode is **not generative AI**. To enable actual model-generated simplification or examples, you may separately install Ollama and an appropriate local model on your own machine. NOESIS never downloads a model or enables a cloud provider by itself.

Configure the separate Ollama process for local-only operation (for example, `OLLAMA_NO_CLOUD=1` or `disable_ollama_cloud: true`) using the [official Ollama instructions](https://docs.ollama.com/faq). Then declare your already-installed local model when starting NOESIS. Replace the example value with its actual local model name.

PowerShell:

```powershell
$env:NOESIS_OLLAMA_LOCAL_ONLY = "1"
$env:NOESIS_OLLAMA_MODEL = "your-installed-local-model"
npm start
```

macOS / Linux:

```bash
NOESIS_OLLAMA_LOCAL_ONLY=1 NOESIS_OLLAMA_MODEL=your-installed-local-model npm start
```

In the workspace, enable the optional local model, select a source passage, confirm the single-use consent checkbox and press one action. Only the selected excerpt, page number, study level and action are sent to the fixed loopback Ollama endpoint. No API key, whole PDF, entire library, automatic request, external model URL or model download is involved.

The application enforces its own loopback-only connection and refuses cloud-labeled model names, but cannot independently verify the separate Ollama process's configuration. Ensure its cloud features are disabled and its model is installed locally. Model assistance is optional and outputs are labeled unverified: compare them against the cited source. No real provider request is part of the test suite.

## Architecture

```text
User-selected PDF or original demo
             |
     PDF.js local browser worker
             |
     Cited page/passages in memory
             |
     Search / reading aid / example
       /           |           \
   Cloze       Flashcards     Study plan
             |
       Optional explicit consent
             |
      Loopback server -> local Ollama
```

- `pdf-loader.mjs` — bounded PDF/text decoding and local worker extraction.
- `study-engine.mjs` — deterministic segmentation, search, source-based aids, quizzes and planning.
- `app.mjs` — session-only library, selected passage, quiz/flashcard/review UI and optional model consent.
- `provider.mjs` — fixed loopback model request, strict schema, bounded response, deadline, one concurrent request and safe error mapping.
- `server.mjs` — loopback-only static server and optional model endpoint, restrictive path and origin checks.
- `demo.mjs` and `fixtures/noesis-demo.pdf` — original, reproducible demo lesson.

## Verify

```bash
npm test
```

The 50-test automated suite covers source indexing, exact page citations, bounded search, grapheme-safe source excerpts and case-fold offset mapping, examples and extractive reading levels, cloze answer validation, flashcards, plans, review schedules, malformed/oversized document input, strict loopback server routes and mocked provider consent/limits/errors.

Actual isolated Chromium entry-point testing additionally verified the real PDF.js worker with a four-page PDF, exact page navigation and citation, search, example and quiz actions, flashcard grading, saved-in-session plan, malformed and oversized file rejection, literal markup rendering, session clearing/reload without local storage, and browser widths of 360, 768 and 1440 pixels. The optional provider UI was tested against an injected local mock; no real model was installed, invoked or downloaded.

## Privacy and limitations

NOESIS defaults to session memory only. There is no account, persistent application storage, analytics, remote PDF conversion or external ingestion. Closing or reloading the page resets the session; **Clear library** removes loaded documents and progress from the application.

It is an educational prototype, not a fact-checking or tutoring guarantee. Extraction can lose layout from multi-column PDFs, equations or unusual fonts. Deterministic summaries select source wording and do not truly paraphrase it. A source example may not exist; the default mode will give a practice template instead of fabricating a new factual example. The optional local model can make mistakes. Source pages remain available for verification.

Spaced review schedules exist only for the active session and do not set background notifications. The local HTTP service is not meant to be exposed remotely or to other users; independent local processes may have access to the loopback interface. Use materials you are authorized to study and avoid importing sensitive documents on shared or untrusted machines.

## License

Original application, artwork and study demo: [MIT](LICENSE). PDF.js and its bundled dependency assets retain their own license terms; see [third-party notices](THIRD_PARTY_NOTICES.md).