import { DEMO_DOCUMENT } from "../demo.mjs";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function pdfString(value) {
  // The original demo is ASCII educational prose; escape PDF text syntax.
  if (/[^\x20-\x7e]/.test(value)) throw new Error("Demo PDF text must be printable ASCII.");
  return "(" + value.replace(/([\\()])/g, "\\$1") + ")";
}
function wrap(text, max = 83) {
  const lines = []; let line = "";
  for (const word of text.trim().split(/\s+/)) {
    if (line.length + word.length + 1 > max) { lines.push(line); line = ""; }
    line = line ? line + " " + word : word;
  }
  if (line) lines.push(line);
  return lines;
}
const n = DEMO_DOCUMENT.pages.length;
const objects = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Kids [" + Array.from({length:n},(_,i)=>(4+i*2)+" 0 R").join(" ") + "] /Count " + n + " >>",
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
];
for (const [i,page] of DEMO_DOCUMENT.pages.entries()) {
  const contentId = 5+i*2;
  const content = [
    "BT /F1 19 Tf 50 746 Td " + pdfString("NOESIS / Original study demo") + " Tj ET",
    "BT /F1 12 Tf 50 721 Td " + pdfString(DEMO_DOCUMENT.title + " - page " + page.page + " of " + n) + " Tj ET",
    "BT /F1 11.5 Tf 15 TL 50 685 Td",
    ...wrap(page.text).map((line,index)=>(index ? "T* " : "") + pdfString(line) + " Tj"),
    "ET"
  ].join("\n");
  objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents " + contentId + " 0 R >>");
  objects.push("<< /Length " + Buffer.byteLength(content,"ascii") + " >>\nstream\n" + content + "\nendstream");
}
let pdf="%PDF-1.4\n%NOESIS\n";
const offsets=[0];
objects.forEach((object,i)=>{offsets.push(Buffer.byteLength(pdf,"ascii"));pdf+=(i+1)+" 0 obj\n"+object+"\nendobj\n";});
const xref=Buffer.byteLength(pdf,"ascii");
pdf+="xref\n0 "+offsets.length+"\n0000000000 65535 f \n";
for(const off of offsets.slice(1))pdf+=String(off).padStart(10,"0")+" 00000 n \n";
pdf+="trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n";
writeFileSync(fileURLToPath(new URL("../fixtures/noesis-demo.pdf",import.meta.url)),pdf,"ascii");
console.log("Generated " + n + " original text-based demo pages.");