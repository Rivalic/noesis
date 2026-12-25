import test from "node:test";
import assert from "node:assert/strict";
import { classifyFile, validatePdfHeader, parseTextBytes, normalizeExtractedText, MAX_PDF_BYTES } from "../pdf-loader.mjs";
const bytes = text => new TextEncoder().encode(text);
test("file classification supports only PDF and text/Markdown, with byte caps", () => {
  assert.equal(classifyFile("Study.PDF", 120), "pdf");
  assert.equal(classifyFile("note.MD", 120), "text");
  assert.throws(() => classifyFile("presentation.pptx", 12));
  assert.throws(() => classifyFile("empty.pdf", 0));
  assert.throws(() => classifyFile("huge.pdf", MAX_PDF_BYTES + 1));
  assert.throws(() => classifyFile("huge.txt", 1400001));
});
test("PDF signature is checked before loading the worker", () => {
  assert.ok(validatePdfHeader(bytes("%PDF-1.7\n")));
  assert.throws(() => validatePdfHeader(bytes("not a document")));
  assert.throws(() => validatePdfHeader(bytes("%PDF-9.9\n")));
});
test("text and Markdown stay plain text with explicit section boundaries", () => {
  const result = parseTextBytes(bytes("# Topic\r\n<b>literal</b>\fSecond section"));
  assert.deepEqual(result, [{page:1,text:"# Topic\n<b>literal</b>"},{page:2,text:"Second section"}]);
  assert.throws(() => parseTextBytes(new Uint8Array([0xff,0xfe,0x00])));
  assert.throws(() => parseTextBytes(bytes("   ")));
  assert.throws(() => parseTextBytes(bytes("x".repeat(350001))));
  assert.throws(() => parseTextBytes(bytes(Array(101).fill("p").join("\f"))));
});
test("extracted text strips unsupported controls without executing markup", () => {
  assert.equal(normalizeExtractedText("one\u0000two   <b>three</b>\r\n four"),"one two <b>three</b>\nfour");
});