/**
 * NOESIS study engine — deterministic, extractive, browser/Node-compatible.
 * No storage, model, telemetry, network calls, or third-party dependency.
 */
export const MAX_PAGES = 100;
export const MAX_DOCUMENT_CHARS = 350_000;
export const TARGET_PASSAGE_CHARS = 600;
export const MAX_PASSAGE_CHARS = 1200;
export const MAX_PASSAGES = 1800;

const DAY_MS = 86_400_000;
const STOPWORDS = new Set('about above after again against also always among another because before being below between both could does during each either even every first from further have having here however into itself just like made many might more most much must near neither never next only other over same should since some still such than that their them then there these they thing those through thus under until upon very what when where which while will with would your'.split(' '));
const safeId = /^[A-Za-z0-9_-]{1,80}$/;
// Modern browsers and the supported Node runtime expose grapheme segmentation.
// Keep a code-point-safe fallback for older browser engines.
const graphemes = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('en', { granularity: 'grapheme' })
  : null;

function boundaryBefore(text, index, segments = graphemes?.segment(text)) {
  if (index <= 0) return 0;
  if (index >= text.length) return text.length;
  if (segments) return segments.containing(index)?.index ?? index;
  return /[\uDC00-\uDFFF]/.test(text.charAt(index)) &&
    /[\uD800-\uDBFF]/.test(text.charAt(index - 1)) ? index - 1 : index;
}

function boundaryAfter(text, index, segments) {
  if (index >= text.length) return text.length;
  const segment = segments?.containing(index);
  if (segment) return segment.index + segment.segment.length;
  return index + (text.codePointAt(index) > 0xFFFF ? 2 : 1);
}
const normalizeText = (text) => text
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, ' ')
  .replace(/\s+/gu, ' ')
  .trim();

function sentences(text) {
  const out = [];
  let start = 0;
  const matcher = /[.!?。！？]+(?:["”'’)\]]*)\s+/gu;
  for (const match of text.matchAll(matcher)) {
    const end = match.index + match[0].length;
    const s = text.slice(start, end).trim();
    if (s) out.push(s);
    start = end;
  }
  const last = text.slice(start).trim();
  if (last) out.push(last);
  return out;
}

function splitLong(text) {
  if (text.length <= MAX_PASSAGE_CHARS) return [text];
  const out = [];
  const segments = graphemes?.segment(text);
  let offset = 0;
  while (offset < text.length) {
    const endLimit = Math.min(text.length, offset + TARGET_PASSAGE_CHARS);
    let end = endLimit;
    if (endLimit < text.length) {
      const boundary = text.lastIndexOf(' ', endLimit);
      if (boundary >= offset + Math.floor(TARGET_PASSAGE_CHARS / 2)) end = boundary;
      // Preserve grapheme clusters (emoji, combining marks, joined characters)
      // at hard passage boundaries, not just paired UTF-16 surrogates.
      end = boundaryBefore(text, end, segments);
      if (end <= offset) {
        end = boundaryAfter(text, offset, segments);
        if (end - offset > MAX_PASSAGE_CHARS) {
          throw new RangeError('A single text element exceeds the passage size limit.');
        }
      }
    }
    const part = text.slice(offset, end).trim();
    if (part) out.push(part);
    offset = end;
    while (offset < text.length && text[offset] === ' ') offset += 1;
  }
  return out;
}

function segmentPage(text) {
  const parts = [];
  let chunk = '';
  for (const sentence of sentences(text)) {
    for (const unit of splitLong(sentence)) {
      const candidate = chunk ? `${chunk} ${unit}` : unit;
      if (chunk && candidate.length > TARGET_PASSAGE_CHARS) {
        parts.push(chunk);
        chunk = unit;
      } else {
        chunk = candidate;
      }
    }
  }
  if (chunk) parts.push(chunk);
  return parts;
}

/**
 * Normalize page text, retain original page numbers, and segment only within
 * each page. The stable passage ID derives from document ID/Page/position.
 * Empty pages remain listed but contribute no passages.
 */
export function indexDocument(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Expected a document object.');
  }
  const { id, title, pages } = input;
  if (typeof id !== 'string' || !safeId.test(id) || /[^A-Za-z0-9_-]/.test(id)) {
    throw new TypeError('Document id must contain 1–80 letters, digits, underscores or hyphens.');
  }
  if (typeof title !== 'string' || !title.trim() || title.length > 160) {
    throw new TypeError('Document title must contain 1–160 characters.');
  }
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new TypeError('Document pages must be a nonempty array.');
  }
  if (pages.length > MAX_PAGES) throw new RangeError('Document exceeds the 100-page limit.');
  const seenPages = new Set();
  let rawChars = 0;
  const normalized = pages.map((value) => {
    if (!value || typeof value !== 'object' || !Number.isInteger(value.page) ||
        value.page < 1 || value.page > MAX_PAGES || typeof value.text !== 'string') {
      throw new TypeError('Each page must contain a page number from 1 to 100 and text.');
    }
    if (seenPages.has(value.page)) throw new TypeError('Duplicate page number.');
    seenPages.add(value.page);
    rawChars += value.text.length;
    if (rawChars > MAX_DOCUMENT_CHARS) throw new RangeError('Document exceeds 350,000 characters.');
    return { page: value.page, text: normalizeText(value.text) };
  }).sort((a, b) => a.page - b.page);

  const cleanTitle = normalizeText(title);
  if (!cleanTitle) throw new TypeError('Document title cannot be empty after normalization.');
  const passages = [];
  for (const page of normalized) {
    for (const [i, text] of segmentPage(page.text).entries()) {
      if (passages.length >= MAX_PASSAGES) throw new RangeError('Document creates too many passages.');
      passages.push({ id: `${id}:p${page.page}:${i + 1}`, page: page.page, text, title: cleanTitle });
    }
  }
  return { id, title: cleanTitle, pages: normalized, passages };
}

const fold = (text) => text.toLocaleLowerCase('en');
function queryTokens(query) {
  return [...new Set(fold(query).match(/[\p{L}\p{N}]+/gu) ?? [])].slice(0, 12);
}
function countOccurrences(text, token) {
  let count = 0;
  let start = 0;
  while (count < 4) {
    const match = text.indexOf(token, start);
    if (match < 0) break;
    count += 1;
    start = match + token.length;
  }
  return count;
}
// Unicode lowercase can expand a character, e.g. U+0130 -> i + combining dot.
// Map a match in folded text back to the original source's UTF-16 coordinates.
function sourceOffset(text, foldedOffset) {
  let sourceIndex = 0;
  let foldedIndex = 0;
  for (const point of text) {
    const next = foldedIndex + fold(point).length;
    if (foldedOffset < next) return sourceIndex;
    sourceIndex += point.length;
    foldedIndex = next;
  }
  return text.length;
}

function snippet(text, tokens) {
  if (text.length <= 190) return text;
  const lower = fold(text);
  const starts = tokens.map((token) => lower.indexOf(token)).filter((n) => n >= 0);
  const first = starts.length ? sourceOffset(text, Math.min(...starts)) : 0;
  const segments = graphemes?.segment(text);
  const start = boundaryBefore(text, Math.max(0, first - 45), segments);
  const end = boundaryBefore(text, Math.min(text.length, start + 184), segments);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

/** Ranked local substring/phrase search. The result snippet is source text. */
export function searchPassages(documents, query, limit = 30) {
  if (!Array.isArray(documents) || typeof query !== 'string' || !query.trim() ||
      !Number.isFinite(limit) || limit < 1) return [];
  const q = normalizeText(query.slice(0, 180));
  const tokens = queryTokens(q);
  if (!tokens.length) return [];
  const searchPhrase = fold(q);
  const results = [];
  const cappedLimit = Math.min(100, Math.floor(limit));
  for (const doc of documents) {
    if (!doc || !Array.isArray(doc.passages)) continue;
    for (const passage of doc.passages.slice(0, MAX_PASSAGES)) {
      if (!passage || typeof passage.text !== 'string' || typeof passage.id !== 'string' ||
          typeof passage.title !== 'string') continue;
      const text = fold(passage.text);
      const title = fold(passage.title);
      const matchedTokens = tokens.filter((token) => text.includes(token) || title.includes(token));
      if (!matchedTokens.length) continue;
      let score = matchedTokens.length * 5;
      if (matchedTokens.length === tokens.length) score += 6;
      if (text.includes(searchPhrase)) score += 10;
      if (title.includes(searchPhrase)) score += 4;
      for (const token of matchedTokens) {
        score += countOccurrences(text, token) * 2 + (title.includes(token) ? 1 : 0);
      }
      results.push({
        ...passage, docId: doc.id, documentTitle: doc.title,
        score,
      });
    }
  }
  return results.sort((a, b) => b.score - a.score ||
    String(a.documentTitle).localeCompare(String(b.documentTitle), 'en') ||
    a.page - b.page || a.id.localeCompare(b.id, 'en')).slice(0, cappedLimit)
    .map((result) => ({ ...result, snippet: snippet(result.text, tokens) }));
}

function validPassage(passage) {
  if (!passage || typeof passage.text !== 'string' || !passage.text.trim() ||
      passage.text.length > MAX_PASSAGE_CHARS || typeof passage.title !== 'string' ||
      !Number.isInteger(passage.page) || passage.page < 1 || typeof passage.id !== 'string') {
    throw new TypeError('Expected a nonempty indexed passage.');
  }
  return passage;
}
const citation = (passage) => ({ page: passage.page, title: passage.title, passageId: passage.id });
const sourceDisclosure = 'Extractive reading aid: wording comes from the selected passage; it is not a generated explanation. Ellipses mark omitted text.';

function excerpt(text, limit = 300) {
  if (text.length <= limit) return text;
  const last = text.lastIndexOf(' ', limit - 1);
  const end = boundaryBefore(text, last >= Math.floor(limit / 2) ? last : limit - 1);
  return text.slice(0, end).trim() + '…';
}

const conceptPattern = /\b(?:is|are|means|refers to|defined as|consists of|because|therefore|depends on|requires)\b/i;
/** Select source wording; no freeform paraphrasing or external facts. */
export function simplifyPassage(passage, level = 'beginner') {
  validPassage(passage);
  if (!['beginner', 'intermediate', 'exam'].includes(level)) {
    throw new RangeError('Unknown study reading level.');
  }
  const lines = sentences(passage.text);
  let selected;
  if (level === 'beginner') {
    selected = lines.slice(0, 2);
  } else if (level === 'intermediate') {
    selected = lines.slice(0, 4);
  } else {
    const concepts = lines.filter((line) => conceptPattern.test(line));
    selected = (concepts.length ? concepts : lines).slice(0, 3);
  }
  const cap = level === 'intermediate' ? 400 : 300;
  return {
    heading: `${passage.title} · page ${passage.page}`,
    body: excerpt(selected[0] ?? passage.text, cap),
    bullets: selected.slice(1).map((line) => excerpt(line, cap)),
    disclosure: sourceDisclosure,
    citation: citation(passage),
  };
}

const examplePattern = /(?:\bfor example\b|\bfor instance\b|\bexample\s*:|\be\.g\.|\bsuch as\b)/i;
/** Only present a concrete example when the passage itself supplies it. */
export function exampleFor(passage) {
  validPassage(passage);
  const line = sentences(passage.text).find((value) => examplePattern.test(value));
  if (line) {
    return {
      kind: 'source',
      heading: 'Example from the source',
      body: excerpt(line, 450),
      disclosure: 'This illustration is extracted from the selected passage; it has not been independently verified.',
      citation: citation(passage),
    };
  }
  return {
    kind: 'template',
    heading: 'Build your own example',
    body: 'Identify one idea in the selected passage. Describe a setting where it could apply, explain the connection in your own words, and check it against the source. Which source sentence supports your example?',
    disclosure: 'Practice prompt only. The source passage contains no explicit example, so no new factual example is asserted.',
    citation: citation(passage),
  };
}

function quizCandidate(passage) {
  // Prefer definitional text, then select a substantive word. Avoid common
  // linking words and targets already repeated in the proposed cloze sentence.
  const lines = sentences(passage.text);
  const ordered = [...lines.filter((line) => conceptPattern.test(line)), ...lines.filter((line) => !conceptPattern.test(line))];
  for (const source of ordered) {
    const text = excerpt(source, 360);
    const words = [...text.matchAll(/[\p{L}][\p{L}\p{M}]{4,}/gu)]
      .filter((m) => m[0].length <= 40 && !STOPWORDS.has(fold(m[0])) &&
        !(text.endsWith('…') && m.index + m[0].length === text.length - 1));
    const counts = new Map();
    for (const word of words) {
      const key = fold(word[0]);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const ranked = words.filter((m) => counts.get(fold(m[0])) === 1)
      .sort((a, b) => b[0].length - a[0].length || a.index - b.index);
    if (ranked.length) return { source, text, word: ranked[0][0], index: ranked[0].index };
  }
  return null;
}

/** A source cloze: the answer is a word taken directly from source wording. */
export function quizFor(passage) {
  validPassage(passage);
  const candidate = quizCandidate(passage);
  if (!candidate) return null;
  const { source, text, word, index } = candidate;
  const cloze = `${text.slice(0, index)}____${text.slice(index + word.length)}`;
  return {
    question: `Complete the source sentence: ${cloze}`,
    answer: word,
    explanation: `Source wording: ${excerpt(source, 450)}`,
    citation: citation(passage),
  };
}
function normalizeAnswer(text) {
  if (typeof text !== 'string') return '';
  return fold(text.normalize('NFKC').trim()).replace(/^[\s"'“”‘’]+|[\s"'“”‘’.!?]+$/gu, '');
}
/** Case-insensitive exact cloze answer, with incidental trailing punctuation. */
export function validateAnswer(input, answer) {
  const expected = normalizeAnswer(answer);
  return expected.length > 0 && normalizeAnswer(input) === expected;
}

export function flashcardFor(passage) {
  validPassage(passage);
  const quiz = quizFor(passage);
  if (quiz) {
    return { question: quiz.question, answer: quiz.answer, citation: quiz.citation };
  }
  return {
    question: `Recall the selected passage on page ${passage.page}. What does it state?`,
    answer: excerpt(passage.text, 450),
    citation: citation(passage),
  };
}

function dateOnly(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new TypeError(`${label} must be YYYY-MM-DD.`);
  }
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) {
    throw new TypeError(`${label} is not a valid calendar date.`);
  }
  return ms;
}

/**
 * Divide pages among full study days before the exam date. This is a planning
 * heuristic (3 minutes per page), not a prediction of mastery. Uses explicit
 * today date for deterministic results; timezone-independent UTC arithmetic.
 */
export function planStudy(pageCount, examDate, minutesPerDay, today) {
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > MAX_PAGES) {
    throw new RangeError('Page count must be an integer from 1 to 100.');
  }
  if (!Number.isInteger(minutesPerDay) || minutesPerDay < 5 || minutesPerDay > 480) {
    throw new RangeError('Minutes per day must be an integer from 5 to 480.');
  }
  const begin = dateOnly(today, 'Today');
  const deadline = dateOnly(examDate, 'Exam date');
  const availableDays = Math.max(0, Math.floor((deadline - begin) / DAY_MS));
  if (!availableDays) {
    return { days: [], availableDays: 0, minutesPerDay, recommendation: 'No full study days remain before this exam date. Prioritize key passages and active recall if time permits.' };
  }
  const readingDays = Math.min(pageCount, availableDays);
  const simplePages = Math.floor(pageCount / readingDays);
  const extra = pageCount % readingDays;
  const days = [];
  let cursor = 1;
  for (let i = 0; i < readingDays; i += 1) {
    const length = simplePages + (i < extra ? 1 : 0);
    days.push({
      date: new Date(begin + i * DAY_MS).toISOString().slice(0, 10),
      fromPage: cursor,
      toPage: cursor + length - 1,
      minutes: minutesPerDay,
    });
    cursor += length;
  }
  const est = Math.ceil(pageCount / readingDays) * 3;
  let recommendation = `Suggested distribution: ${readingDays} reading day${readingDays === 1 ? '' : 's'}. The time estimate uses a rough 3-minute-per-page reading heuristic; adjust for difficulty.`;
  if (est > minutesPerDay) {
    recommendation += ` Some days may need about ${est} minutes. Your daily budget is ${minutesPerDay}; consider starting earlier, extending study time, or prioritizing essential material.`;
  }
  if (availableDays > readingDays) {
    recommendation += ` Reserve the remaining ${availableDays - readingDays} day${availableDays - readingDays === 1 ? '' : 's'} for spaced review and practice.`;
  }
  return { days, availableDays, minutesPerDay, recommendation };
}

/** Session-only interval; caller supplies the explicit current time. */
export function scheduleReview(rating, now) {
  const gaps = { again: 10 * 60_000, hard: DAY_MS, good: 3 * DAY_MS, easy: 7 * DAY_MS };
  if (!Object.hasOwn(gaps, rating)) throw new RangeError('Review rating must be again, hard, good or easy.');
  const ms = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.parse(now);
  if (!Number.isFinite(ms)) throw new TypeError('Expected a valid review time.');
  return new Date(ms + gaps[rating]).toISOString();
}