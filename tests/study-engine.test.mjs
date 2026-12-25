import test from 'node:test';
import assert from 'node:assert/strict';
import {
  indexDocument, searchPassages, simplifyPassage, exampleFor, quizFor,
  validateAnswer, flashcardFor, planStudy, scheduleReview,
  MAX_PAGES, MAX_DOCUMENT_CHARS, MAX_PASSAGE_CHARS,
} from '../study-engine.mjs';
import { DEMO_DOCUMENT } from '../demo.mjs';

const doc = (pages, id = 'doc-one', title = 'Study notes') => indexDocument({ id, title, pages });
const one = (text, page = 1) => doc([{ page, text }]).passages[0];
const normalized = (text) => text.replace(/\s+/gu, ' ').trim();

test('indexes page-cited passages in page order without mutating input or identity', () => {
  const input = { id: 'doc-A', title: '  Study\nNotes ', pages: [
    { page: 3, text: 'Third page.' }, { page: 1, text: 'First\n page.' },
  ] };
  const before = structuredClone(input);
  const indexed = indexDocument(input);
  assert.deepEqual(input, before);
  assert.equal(indexed.title, 'Study Notes');
  assert.deepEqual(indexed.pages, [{ page: 1, text: 'First page.' }, { page: 3, text: 'Third page.' }]);
  assert.deepEqual(indexed.passages, [
    { id: 'doc-A:p1:1', page: 1, text: 'First page.', title: 'Study Notes' },
    { id: 'doc-A:p3:1', page: 3, text: 'Third page.', title: 'Study Notes' },
  ]);
  assert.deepEqual(indexDocument(input), indexed);
});

test('segments long text without crossing page boundaries or losing ordinary words', () => {
  const page1 = Array.from({length: 90}, (_, i) => `Page one topic number ${i} has an explanation.`).join(' ');
  const page2 = Array.from({length: 45}, (_, i) => `Page two contains example number ${i}.`).join(' ');
  const indexed = doc([{page: 1, text: page1}, {page: 2, text: page2}]);
  assert.ok(indexed.passages.length > 2);
  for (const [page, source] of [[1,page1],[2,page2]]) {
    const parts = indexed.passages.filter((p) => p.page === page);
    assert.equal(parts.map((p) => p.text).join(' '), normalized(source));
    assert.ok(parts.every((p) => p.text.length <= MAX_PASSAGE_CHARS));
  }
});

test('hard segment limit handles very long words and preserves surrogate pairs', () => {
  const text = 'x'.repeat(599) + '🌱'.repeat(700) + 'z'.repeat(800);
  const pieces = doc([{ page: 1, text }]).passages.map((p) => p.text);
  assert.ok(pieces.every((p) => p.length <= MAX_PASSAGE_CHARS));
  assert.equal(pieces.join(''), text);
  assert.ok(pieces.every((p) => !/[\uD800-\uDBFF]$/.test(p) && !/^[\uDC00-\uDFFF]/.test(p)));
});

test('hard passage splitting keeps extended graphemes intact, with bounded pathological input', () => {
  for (const grapheme of ['e\u0301', '\u{1F469}\u200D\u{1F4BB}', '\u{1F1EE}\u{1F1F3}']) {
    const text = 'x'.repeat(599) + grapheme + 'y'.repeat(661);
    const parts = doc([{ page: 1, text }]).passages.map(p => p.text);
    assert.equal(parts.join(''), text);
    assert.equal(parts[0], 'x'.repeat(599));
    assert.ok(parts[1].startsWith(grapheme));
    assert.ok(parts.every(p => p.length <= MAX_PASSAGE_CHARS));
  }
  const complex = 'e' + '\u0301'.repeat(700);
  const parts = doc([{ page: 1, text: complex + 'x'.repeat(700) }]).passages.map(p => p.text);
  assert.deepEqual(parts, [complex, 'x'.repeat(600), 'x'.repeat(100)]);
  assert.throws(() => doc([{ page: 1, text: 'e' + '\u0301'.repeat(MAX_PASSAGE_CHARS) }]), RangeError);
});

test('blank pages remain represented without invented passage content', () => {
  const indexed = doc([{page: 1, text: '  \t\n'},{page: 2,text:'Useful source.'}]);
  assert.deepEqual(indexed.pages[0], { page: 1, text: '' });
  assert.equal(indexed.passages.length, 1);
  assert.equal(indexed.passages[0].page, 2);
  assert.deepEqual(doc([{page:1,text:''}]).passages, []);
});

test('rejects malformed IDs, titles, page numbers, duplicates and nontext', () => {
  for (const input of [
    null, {}, { id: '../path', title: 'Title', pages: [{page:1,text:'x'}] },
    { id: 'doc\n', title:'Title', pages:[{page:1,text:'x'}] },
    { id:'doc',title:' ',pages:[{page:1,text:'x'}]},
    { id:'doc',title:'x'.repeat(161),pages:[{page:1,text:'x'}]},
    { id:'doc',title:'Title',pages:[]},
    { id:'doc',title:'Title',pages:[{page:1,text:42}]},
    { id:'doc',title:'Title',pages:[{page:0,text:'x'}]},
    { id:'doc',title:'Title',pages:[{page:2.5,text:'x'}]},
    { id:'doc',title:'Title',pages:[{page:101,text:'x'}]},
    { id:'doc',title:'Title',pages:[{page:1,text:'x'},{page:1,text:'y'}]},
  ]) assert.throws(() => indexDocument(input), TypeError);
});

test('enforces exact page limit and rejects larger arrays', () => {
  const pages = Array.from({length: MAX_PAGES}, (_, i) => ({page:i+1,text:'Small page.'}));
  assert.equal(doc(pages).pages.length, MAX_PAGES);
  assert.throws(() => doc([...pages,{page:101,text:'Too far.'}]), RangeError);
});

test('enforces aggregate raw character limit before normalization', () => {
  const accepted = doc([{page:1,text:'x'.repeat(MAX_DOCUMENT_CHARS)}]);
  assert.equal(accepted.passages.map((p) => p.text).join('').length, MAX_DOCUMENT_CHARS);
  assert.ok(accepted.passages.every((p) => p.text.length <= MAX_PASSAGE_CHARS));
  assert.throws(() => doc([{page:1,text:' '.repeat(MAX_DOCUMENT_CHARS)},{page:2,text:'x'}]), RangeError);
});

test('search is case insensitive, ranks phrase matches and returns citation metadata', () => {
  const a = doc([{page:1,text:'A protocol is a set of shared rules.'},{page:2,text:'Rules may define a message format.'}], 'a','Collection A');
  const b = doc([{page:1,text:'Shared rules are a feature of communication.'}], 'b','Collection B');
  const found = searchPassages([a,b], 'PROTOCOL SHARED RULES');
  assert.equal(found[0].id,'a:p1:1');
  assert.equal(found[0].docId,'a');
  assert.equal(found[0].documentTitle,'Collection A');
  assert.equal(found[0].page,1);
  assert.ok(found[0].score > found[1].score);
  assert.equal(found[0].snippet, found[0].text);
});

test('search safely handles empty, punctuation-only, absent and malformed arguments', () => {
  const a = doc([{page:1,text:'Networks carry messages.'}]);
  for (const query of ['', '  ', '[]^$.*', 'foobar']) {
    assert.deepEqual(searchPassages([a], query), []);
  }
  assert.deepEqual(searchPassages(null, 'Networks'), []);
  assert.deepEqual(searchPassages([a], null), []);
  assert.deepEqual(searchPassages([a], 'Networks', 0), []);
  assert.deepEqual(searchPassages([null,{}], 'Networks'), []);
});

test('search result limit is bounded and snippets remain source excerpts', () => {
  const text = 'Intro '.repeat(45) + 'target phrase ' + 'details '.repeat(40);
  const a = doc([{page:1,text}]);
  const result = searchPassages([a], 'target phrase', 1);
  assert.equal(result.length,1);
  assert.ok(result[0].snippet.includes('target phrase'));
  assert.ok(result[0].snippet.length <= 190);
  const clean = result[0].snippet.replace(/^…|…$/g, '');
  assert.ok(result[0].text.includes(clean));
  const many = doc(Array.from({length:100},(_,i)=>({page:i+1,text:'target'})), 'many');
  assert.equal(searchPassages([many], 'target', 1000).length, 100);
});

test('case-fold expansion maps a search hit to its exact source context', () => {
  const source = '\u0130'.repeat(120) + ' target ' + 'z'.repeat(220);
  const indexed = doc([{ page: 7, text: source }], 'unicode', 'Study notes');
  const result = searchPassages([indexed], 'TARGET', 1)[0];
  assert.equal(result.page, 7);
  assert.equal(result.id, 'unicode:p7:1');
  assert.ok(result.snippet.includes(' target '));
  assert.ok(source.includes(result.snippet.replace(/^\u2026|\u2026$/g, '')));
  assert.ok(result.snippet.length <= 190);
});

test('search snippets do not cut a surrogate pair or extended grapheme at either edge', () => {
  const emoji = '\u{1F680}';
  const combining = 'e\u0301';
  const joined = '\u{1F469}\u200D\u{1F4BB}';
  for (const g of [emoji, combining, joined]) {
    const source = 'a'.repeat(183) + g + 'b'.repeat(150);
    const indexed = doc([{ page: 5, text: source }]);
    const result = searchPassages([indexed], 'a', 1)[0];
    assert.equal(result.snippet, 'a'.repeat(183) + '\u2026');
    assert.equal(result.page, 5);
  }
  const source = 'x'.repeat(60) + combining + 'q'.repeat(44) + 'target' + 'z'.repeat(200);
  const result = searchPassages([doc([{ page: 1, text: source }])], 'target', 1)[0];
  assert.ok(result.snippet.startsWith('\u2026' + combining));
  assert.ok(result.snippet.includes('target'));
  assert.ok(source.includes(result.snippet.replace(/^\u2026|\u2026$/g, '')));
});

test('special markup remains source data; search does not execute or interpret patterns', () => {
  const source = '<script>alert("example")</script> This is a source note.';
  const indexed = doc([{page:1,text:source}]);
  assert.equal(indexed.passages[0].text,source);
  assert.equal(searchPassages([indexed], 'script')[0].snippet,source);
});

test('reading aids never truncate inside a surrogate, combining pair or joined emoji', () => {
  for (const [prefix, grapheme] of [
    [298, '\u{1F680}'], [298, 'e\u0301'], [296, '\u{1F469}\u200D\u{1F4BB}']
  ]) {
    const source = 'x'.repeat(prefix) + grapheme + 'y'.repeat(70) + '.';
    const passage = one(source, 3);
    const aid = simplifyPassage(passage, 'beginner');
    assert.equal(aid.body, 'x'.repeat(prefix) + '\u2026');
    assert.equal(aid.citation.page, 3);
    assert.ok(source.startsWith(aid.body.slice(0, -1)));
  }
  // The same excerpt helper is used by source examples and flashcard answers.
  const lead = 'For example: ' + 'x'.repeat(435);
  const example = exampleFor(one(lead + '\u{1F680}' + 'y'.repeat(70) + '.', 4));
  assert.equal(example.kind, 'source');
  assert.ok(example.body.endsWith('\u2026'));
  assert.ok(!/[\uD800-\uDBFF]\u2026$/.test(example.body));
  assert.equal(example.citation.page, 4);
});

test('all study reading levels select source wording and cite exact page', () => {
  const passage = one('Observe the material. A network is a set of connected devices. The protocol defines rules. Each message follows its structure.', 2);
  for (const level of ['beginner','intermediate','exam']) {
    const aid = simplifyPassage(passage,level);
    assert.equal(aid.citation.page,2);
    assert.equal(aid.citation.passageId,passage.id);
    assert.ok(passage.text.includes(aid.body));
    assert.ok(aid.bullets.every((item) => passage.text.includes(item)));
    assert.match(aid.disclosure,/Extractive/);
  }
  assert.equal(simplifyPassage(passage,'exam').body,'A network is a set of connected devices.');
  assert.throws(() => simplifyPassage(passage,'unknown'),RangeError);
});

test('long source aids disclose omission and do not fabricate content', () => {
  const passage = one('Word '.repeat(105) + 'ending.');
  const aid = simplifyPassage(passage);
  assert.ok(aid.body.endsWith('…'));
  assert.ok(passage.text.startsWith(aid.body.slice(0,-1)));
  assert.match(aid.disclosure,/Ellipses mark omitted text/);
});

test('examples either quote explicit source wording or provide a clearly marked template', () => {
  const a = one('A packet holds a share of data. For example, a short note may use several packets.',3);
  const found = exampleFor(a);
  assert.equal(found.kind,'source');
  assert.equal(found.body,'For example, a short note may use several packets.');
  assert.equal(found.citation.page,3);
  const b = one('A protocol specifies a message format.');
  const template = exampleFor(b);
  assert.equal(template.kind,'template');
  assert.match(template.disclosure,/Practice prompt only/);
  assert.equal(template.citation.passageId,b.id);
});

test('quiz cloze answer can be restored to exact source wording and is cited', () => {
  const passage = one('A computer network is a collection of devices that exchange information according to shared rules.',4);
  const q = quizFor(passage);
  assert.ok(q);
  const reconstructed = q.question.replace('Complete the source sentence: ','').replace('____',q.answer);
  assert.equal(reconstructed,passage.text);
  assert.equal(q.citation.page,4);
  assert.ok(q.explanation.includes(passage.text));
  assert.equal(quizFor(passage).answer,q.answer);
});

test('cloze validation is exact, case-insensitive and tolerates incidental punctuation', () => {
  assert.equal(validateAnswer(' INFORMATION. ','information'),true);
  assert.equal(validateAnswer('"information"','Information'),true);
  assert.equal(validateAnswer('information network','information'),false);
  assert.equal(validateAnswer('info','information'),false);
  assert.equal(validateAnswer(null,'information'),false);
  assert.equal(validateAnswer('',''),false);
});

test('unanswerable short passage yields no artificial quiz; flashcard falls back to source recall', () => {
  const passage = one('A cat sat.');
  assert.equal(quizFor(passage),null);
  const card = flashcardFor(passage);
  assert.equal(card.answer,'A cat sat.');
  assert.equal(card.citation.passageId,passage.id);
  const rich = one('Information is exchanged between devices.');
  assert.equal(flashcardFor(rich).answer,quizFor(rich).answer);
});

test('study helpers reject malformed passage instead of hallucinating facts', () => {
  for (const operation of [simplifyPassage,exampleFor,quizFor,flashcardFor]) {
    assert.throws(()=>operation(null),TypeError);
    assert.throws(()=>operation({id:'x',page:1,title:'x',text:''}),TypeError);
  }
});

test('planner allocates every page exactly once across available full study days', () => {
  const plan = planStudy(10,'2026-04-04',30,'2026-04-01');
  assert.equal(plan.availableDays,3);
  assert.deepEqual(plan.days,[
    {date:'2026-04-01',fromPage:1,toPage:4,minutes:30},
    {date:'2026-04-02',fromPage:5,toPage:7,minutes:30},
    {date:'2026-04-03',fromPage:8,toPage:10,minutes:30},
  ]);
  assert.deepEqual(plan,planStudy(10,'2026-04-04',30,'2026-04-01'));
});

test('planner recommends remaining review days instead of duplicating study pages', () => {
  const plan = planStudy(3,'2026-04-09',20,'2026-04-01');
  assert.equal(plan.availableDays,8);
  assert.equal(plan.days.length,3);
  assert.match(plan.recommendation,/remaining 5 days/);
});

test('planner warns about a dense schedule relative to daily time budget', () => {
  const plan = planStudy(100,'2026-04-02',5,'2026-04-01');
  assert.equal(plan.days[0].toPage,100);
  assert.match(plan.recommendation,/daily budget is 5/);
  assert.match(plan.recommendation,/heuristic/);
});

test('planner handles leap days and no remaining full study days', () => {
  const leap=planStudy(3,'2028-03-02',30,'2028-02-28');
  assert.deepEqual(leap.days.map((d)=>d.date),['2028-02-28','2028-02-29','2028-03-01']);
  for(const date of ['2026-04-01','2026-03-31']) {
    const plan=planStudy(5,date,30,'2026-04-01');
    assert.deepEqual(plan.days,[]);
    assert.equal(plan.availableDays,0);
    assert.match(plan.recommendation,/No full study days/);
  }
});

test('planner rejects invalid dates, unbounded page counts and time budgets', () => {
  assert.throws(()=>planStudy(101,'2026-04-04',30,'2026-04-01'),RangeError);
  assert.throws(()=>planStudy(0,'2026-04-04',30,'2026-04-01'),RangeError);
  assert.throws(()=>planStudy(5,'2026-04-04',4,'2026-04-01'),RangeError);
  assert.throws(()=>planStudy(5,'2026-04-04',481,'2026-04-01'),RangeError);
  assert.throws(()=>planStudy(5,'2026-02-30',30,'2026-02-20'),TypeError);
  assert.throws(()=>planStudy(5,'04-04-2026',30,'2026-04-01'),TypeError);
  assert.throws(()=>planStudy(5,'2026-04-04',30),TypeError);
});

test('review schedule uses explicit current time, ordered intervals and no hidden wall clock', () => {
  const now='2026-04-01T12:00:00.000Z';
  assert.equal(scheduleReview('again',now),'2026-04-01T12:10:00.000Z');
  assert.equal(scheduleReview('hard',now),'2026-04-02T12:00:00.000Z');
  assert.equal(scheduleReview('good',now),'2026-04-04T12:00:00.000Z');
  assert.equal(scheduleReview('easy',new Date(now)),'2026-04-08T12:00:00.000Z');
  assert.throws(()=>scheduleReview('unknown',now),RangeError);
  assert.throws(()=>scheduleReview('good','bad'),TypeError);
  assert.throws(()=>scheduleReview('good'),TypeError);
});

test('original demo has four pages, stable citations, real examples, quiz and relevant search', () => {
  const indexed=indexDocument(DEMO_DOCUMENT);
  assert.equal(indexed.pages.length,4);
  assert.equal(indexed.passages.length,8);
  assert.equal(searchPassages([indexed],'DNS')[0].page,2);
  assert.equal(searchPassages([indexed],'TCP')[0].page,3);
  assert.equal(searchPassages([indexed],'TLS')[0].page,4);
  assert.equal(exampleFor(indexed.passages[0]).kind,'source');
  assert.ok(quizFor(indexed.passages[0]).answer);
  for (const passage of indexed.passages) {
    assert.ok(indexed.pages.find((p)=>p.page===passage.page).text.includes(passage.text));
  }
});