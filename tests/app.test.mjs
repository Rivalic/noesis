import test from "node:test";
import assert from "node:assert/strict";
import { reviewStatus } from "../app.mjs";
import { readFile } from "node:fs/promises";
test("session review queue sorts due cards and reports next future reminder", () => {
  const reviews = new Map([
    ["a", {passageId:"a",due:"2026-03-01T12:00:00.000Z"}],
    ["b", {passageId:"b",due:"2026-03-01T11:50:00.000Z"}],
    ["c", {passageId:"c",due:"2026-03-02T12:00:00.000Z"}]
  ]);
  const result=reviewStatus(reviews,Date.parse("2026-03-01T12:00:00.000Z"));
  assert.equal(result.reviewed,3);
  assert.deepEqual(result.due.map(item=>item.passageId),["b","a"]);
  assert.equal(result.next,"2026-03-02T12:00:00.000Z");
  assert.deepEqual(reviewStatus(new Map(),0),{reviewed:0,due:[],next:null});
});
test("downloadable original PDF fixture contains four pages and the self-authored lesson", async () => {
  const pdf=await readFile(new URL("../fixtures/noesis-demo.pdf",import.meta.url),"ascii");
  assert.match(pdf,/^%PDF-1\.4/);
  assert.match(pdf,/\/Count 4\b/);
  assert.match(pdf,/Domain Name System/);
  assert.match(pdf,/%%EOF\s*$/);
});