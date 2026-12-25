import {
  indexDocument, searchPassages, simplifyPassage, exampleFor, quizFor, validateAnswer,
  flashcardFor, planStudy, scheduleReview
} from "./study-engine.mjs";
import { DEMO_DOCUMENT } from "./demo.mjs";
import { importStudyFile, ImportError } from "./pdf-loader.mjs";

const MAX_DOCUMENTS = 5;
const MAX_LIBRARY_CHARS = 650000;
const clampTitle = fileName => fileName.replace(/\.[A-Za-z0-9]+$/, "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 140) || "Imported document";
const docChars = doc => doc.pages.reduce((n, page) => n + page.text.length, 0);
const citationLabel = (doc, page) => doc.title + " · " + (doc.kind === "text" ? "Section " : "Page ") + page;
const localDate = (date = new Date()) => [
  date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")
].join("-");
export function reviewStatus(reviews, now = Date.now()) {
  const entries = [...reviews.values()];
  const due = entries.filter(item => Date.parse(item.due) <= now)
    .sort((a, b) => a.due.localeCompare(b.due) || a.passageId.localeCompare(b.passageId));
  const future = entries.filter(item => Date.parse(item.due) > now).sort((a, b) => a.due.localeCompare(b.due));
  return { reviewed: entries.length, due, next: future[0]?.due ?? null };
}

function initialize() {
  const byId = id => {
    const value = document.getElementById(id);
    if (!value) throw new Error("Missing study control: " + id);
    return value;
  };
  const ids = [
    "file-input", "demo-btn", "clear-library", "library-list", "library-status", "import-status", "error-list",
    "passage-search", "search-results", "doc-title", "page-prev", "page-next", "page-label", "source-text", "passage-list",
    "concept-title", "level-select", "simplify-btn", "example-btn", "test-btn", "learning-output", "citation", "jump-source",
    "quiz-panel", "quiz-question", "quiz-answer", "quiz-submit", "quiz-reveal", "quiz-feedback",
    "flashcard-btn", "flashcard-panel", "flashcard-question", "flashcard-answer", "flashcard-flip",
    "review-again", "review-good", "review-easy", "review-next", "progress-label",
    "planner-form", "exam-date", "minutes-per-day", "plan-output", "provider-status", "provider-toggle", "provider-consent", "provider-mode-hint"
  ];
  const ui = Object.fromEntries(ids.map(id => [id, byId(id)]));
  const $ = id => ui[id];
  const state = {
    documents: [], currentId: null, page: null, passageId: null, nextId: 1,
    quiz: null, quizAnswered: false, flashcard: null, flipped: false,
    reviews: new Map(), plans: new Map(), attempts: 0, correct: 0,
    importController: null, providerController: null, providerVersion: 0,
    providerEnabled: false
  };
  const make = (tag, className = "", label = null) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (label !== null) el.textContent = String(label);
    return el;
  };
  const add = (parent, ...children) => { parent.append(...children); return parent; };
  const say = text => { $("import-status").textContent = text; };
  const empty = (target, label) => target.replaceChildren(make("p", "empty-state muted", label));
  const currentDoc = () => state.documents.find(doc => doc.id === state.currentId);
  const currentPassage = () => currentDoc()?.passages.find(passage => passage.id === state.passageId);
  const titleFor = passage => {
    const sentence = passage.text.match(/^[^.!?\n]{12,105}(?:[.!?]|$)/)?.[0] || passage.text.slice(0, 102);
    return sentence.length < passage.text.length && !/[.!?]$/.test(sentence) ? sentence.trim() + "…" : sentence.trim();
  };

  function abortModel() {
    state.providerVersion++;
    state.providerController?.abort();
    state.providerController = null;
  }
  function cancelProvider() {
    abortModel();
    $("provider-consent").checked = false;
  }

  function setError(message = "") {
    const target = $("error-list");
    target.replaceChildren();
    if (message) target.append(make("li", "error-message", message));
    target.hidden = !message;
  }

  function renderProgress() {
    const status = reviewStatus(state.reviews);
    $("progress-label").textContent = state.correct + "/" + state.attempts + " quiz answers · " +
      status.reviewed + " cards reviewed · " + status.due.length + " due now";
    $("review-next").disabled = !status.due.length;
    if (status.next) $("review-next").title = "Next scheduled review: " + new Date(status.next).toLocaleString();
    else $("review-next").removeAttribute("title");
  }

  function resetPractice() {
    state.quiz = null; state.quizAnswered = false; state.flashcard = null; state.flipped = false;
    $("quiz-panel").hidden = true; $("flashcard-panel").hidden = true;
    $("quiz-answer").value = ""; $("quiz-feedback").textContent = "";
    $("quiz-submit").disabled = false;
    $("flashcard-answer").hidden = true;
    $("flashcard-answer").textContent = "";
    $("flashcard-flip").textContent = "Reveal answer";
    for (const id of ["review-again", "review-good", "review-easy"]) $(id).disabled = true;
  }

  function library() {
    const target = $("library-list");
    target.replaceChildren();
    $("library-status").textContent = state.documents.length + "/" + MAX_DOCUMENTS + " documents · session only";
    if (!state.documents.length) {
      empty(target, "Import a PDF or load the original demo to start studying.");
      return;
    }
    for (const doc of state.documents) {
      const wrapper = make("div", "library-entry");
      const button = make("button", "library-item");
      button.type = "button"; button.dataset.docId = doc.id;
      button.setAttribute("aria-pressed", String(state.currentId === doc.id));
      add(button, make("strong", "", doc.title),
        make("span", "muted", doc.kind === "pdf" ? doc.pages.length + " PDF pages" :
          doc.kind === "text" ? doc.pages.length + " text sections" : doc.pages.length + " demo pages"));
      button.addEventListener("click", () => selectDoc(doc.id));
      const remove = make("button", "remove-document", "×");
      remove.type = "button"; remove.setAttribute("aria-label", "Remove " + doc.title + " from this session");
      remove.addEventListener("click", () => {
        cancelProvider();
        state.documents = state.documents.filter(item => item.id !== doc.id);
        state.plans.delete(doc.id);
        for (const [id, review] of state.reviews) if (review.docId === doc.id) state.reviews.delete(id);
        if (state.currentId === doc.id) {
          state.currentId = null; state.page = null; state.passageId = null;
          if (state.documents[0]) selectDoc(state.documents[0].id);
          else renderSelection(true);
        }
        library(); search(); renderProgress();
        say("Document removed from application memory.");
      });
      add(wrapper, button, remove); target.append(wrapper);
    }
  }

  function search() {
    const query = $("passage-search").value;
    const target = $("search-results");
    target.replaceChildren();
    if (!query.trim()) return empty(target, "Search words or concepts across the loaded pages.");
    const matches = searchPassages(state.documents, query, 30);
    if (!matches.length) return empty(target, "No source passages match this search.");
    for (const match of matches) {
      const button = make("button", "search-result");
      button.type = "button";
      const doc = state.documents.find(item => item.id === match.docId);
      add(button, make("strong", "", doc ? citationLabel(doc, match.page) : match.documentTitle),
        make("span", "muted", match.snippet));
      button.addEventListener("click", () => selectDoc(match.docId, match.page, match.id));
      target.append(button);
    }
  }

  function selectDoc(id, pageNumber, passageId) {
    const doc = state.documents.find(item => item.id === id);
    if (!doc) return;
    const page = doc.pages.find(item => item.page === pageNumber) || doc.pages.find(item => item.text.length) || doc.pages[0];
    state.currentId = id; state.page = page.page;
    const passages = doc.passages.filter(p => p.page === page.page);
    state.passageId = passages.find(p => p.id === passageId)?.id ?? passages[0]?.id ?? null;
    cancelProvider();
    renderSelection(true); library();
  }

  function selectPassage(id) {
    const p = currentDoc()?.passages.find(item => item.id === id);
    if (!p) return;
    state.page = p.page; state.passageId = p.id;
    cancelProvider(); renderSelection(true);
  }

  function learningOutput({ heading, body, bullets = [], disclosure, label = "Local reading aid" }) {
    const target = $("learning-output");
    const badge = make("span", "response-label", label);
    const main = make("div", "response-body");
    add(main, make("h3", "", heading), make("p", "", body));
    if (bullets.length) {
      const list = make("ul", "response-points");
      for (const bullet of bullets) list.append(make("li", "", bullet));
      main.append(list);
    }
    if (disclosure) main.append(make("p", "response-disclosure muted", disclosure));
    target.replaceChildren(badge, main);
  }

  function localSimplify() {
    const p = currentPassage();
    if (!p) return;
    const result = simplifyPassage(p, $("level-select").value);
    learningOutput({ ...result, label: "Local reading aid" });
  }

  function renderSelection(reset) {
    const doc = currentDoc(), p = currentPassage();
    const pageIndex = doc?.pages.findIndex(item => item.page === state.page) ?? -1;
    const page = doc?.pages[pageIndex];
    $("doc-title").textContent = doc?.title || "No document selected";
    $("page-label").textContent = page ? (doc.kind === "text" ? "Section " : "Page ") + page.page +
      " / " + doc.pages.length : "No pages";
    $("page-prev").disabled = !doc || pageIndex <= 0;
    $("page-next").disabled = !doc || pageIndex >= doc.pages.length - 1;
    $("source-text").textContent = page ? page.text || "No readable text was extracted from this page." :
      "Load the demo or import a document to view source text here.";
    $("source-text").tabIndex = -1;
    const list = $("passage-list");
    list.replaceChildren();
    const passages = doc?.passages.filter(item => item.page === state.page) || [];
    if (!passages.length) empty(list, "No study passages on this page.");
    passages.slice(0, 60).forEach((item, i) => {
      const button = make("button", "passage-item");
      button.type = "button"; button.dataset.passageId = item.id;
      button.setAttribute("aria-pressed", String(item.id === state.passageId));
      add(button, make("span", "passage-index", String(i + 1).padStart(2, "0")),
        make("span", "", titleFor(item)));
      button.addEventListener("click", () => selectPassage(item.id));
      list.append(button);
    });
    if (passages.length > 60) list.append(make("p", "muted", "More passages are available using library search."));
    $("concept-title").textContent = p ? titleFor(p) : "Select a passage to study";
    $("citation").textContent = p && doc ? citationLabel(doc, p.page) : "No source selected";
    for (const id of ["simplify-btn", "example-btn", "test-btn", "flashcard-btn", "jump-source", "level-select"])
      $(id).disabled = !p;
    if (reset) {
      resetPractice();
      if (p) localSimplify();
      else empty($("learning-output"), "Choose readable source text to create a study aid.");
      renderPlan(doc, doc ? state.plans.get(doc.id) : null);
    }
    renderProgress();
  }

  function movePage(offset) {
    const doc = currentDoc();
    if (!doc) return;
    const index = doc.pages.findIndex(item => item.page === state.page);
    const page = doc.pages[index + offset];
    if (page) selectDoc(doc.id, page.page);
  }

  function loadDemo() {
    const existing = state.documents.find(doc => doc.id === DEMO_DOCUMENT.id);
    if (existing) { selectDoc(existing.id); say("Original fictional study demo selected."); return; }
    if (state.documents.length >= MAX_DOCUMENTS) {
      setError("Library is full. Remove a session document before adding the demo."); return;
    }
    const doc = { ...indexDocument(DEMO_DOCUMENT), kind: "demo" };
    if (state.documents.reduce((sum, item) => sum + docChars(item), 0) + docChars(doc) > MAX_LIBRARY_CHARS) {
      setError("Library text limit reached. Remove a document first."); return;
    }
    state.documents.unshift(doc);
    setError(); selectDoc(doc.id); search(); say("Original study demo loaded. All data remains in this browser session.");
  }

  $("file-input").addEventListener("change", async event => {
    const files = [...(event.target.files || [])];
    if (!files.length) return;
    state.importController?.abort();
    const controller = new AbortController();
    state.importController = controller;
    setError();
    let loaded = 0, rejected = 0, lastError = "";
    for (const file of files.slice(0, MAX_DOCUMENTS)) {
      if (controller.signal.aborted) break;
      if (state.documents.length >= MAX_DOCUMENTS) { lastError = "Library is full (five documents maximum)."; rejected++; break; }
      say("Extracting readable source text locally…");
      try {
        const result = await importStudyFile(file, { signal: controller.signal });
        if (controller.signal.aborted) return;
        const indexed = { ...indexDocument({
          id: "local-" + state.nextId++,
          title: clampTitle(file.name), pages: result.pages
        }), kind: result.kind };
        if (!indexed.passages.length) throw new ImportError("No readable study passages were found.");
        if (state.documents.reduce((sum, item) => sum + docChars(item), 0) + docChars(indexed) > MAX_LIBRARY_CHARS)
          throw new ImportError("Session library exceeds 650,000 text characters. Remove a document first.");
        state.documents.push(indexed); loaded++;
        selectDoc(indexed.id);
      } catch (error) {
        if (controller.signal.aborted) return;
        rejected++;
        lastError = error instanceof ImportError ? error.message : "Document exceeds study limits or cannot be indexed.";
      }
    }
    if (state.importController !== controller) return;
    if (files.length > MAX_DOCUMENTS) { rejected += files.length - MAX_DOCUMENTS; lastError = "Only the first five selected files were considered."; }
    event.target.value = "";
    state.importController = null;
    setError(lastError);
    say(loaded ? loaded + " document(s) loaded locally." + (rejected ? " " + rejected + " rejected." : "") :
      "No new document loaded; existing library unchanged.");
    library(); search(); renderProgress();
  });

  $("demo-btn").addEventListener("click", loadDemo);
  $("clear-library").addEventListener("click", () => {
    state.importController?.abort(); state.importController = null;
    $("file-input").value = ""; $("passage-search").value = "";
    cancelProvider();
    state.documents = []; state.currentId = null; state.page = null; state.passageId = null;
    state.reviews.clear(); state.plans.clear(); state.attempts = 0; state.correct = 0;
    setError(); library(); search(); renderSelection(true);
    say("Library, quiz progress and review schedule cleared from application memory.");
  });
  $("passage-search").addEventListener("input", search);
  $("page-prev").addEventListener("click", () => movePage(-1));
  $("page-next").addEventListener("click", () => movePage(1));
  $("jump-source").addEventListener("click", () => {
    $("source-text").scrollIntoView({ block: "nearest", behavior: "instant" });
    $("source-text").focus({ preventScroll: true });
  });

  function localQuiz() {
    const p = currentPassage();
    if (!p) return;
    const quiz = quizFor(p);
    state.quiz = quiz; state.quizAnswered = false;
    $("quiz-panel").hidden = false; $("flashcard-panel").hidden = true;
    $("quiz-answer").value = ""; $("quiz-feedback").textContent = "";
    $("quiz-submit").disabled = !quiz; $("quiz-reveal").disabled = !quiz;
    $("quiz-question").textContent = quiz?.question || "This passage is too short for a source-grounded cloze question. Select another passage.";
    if (quiz) $("quiz-answer").focus();
  }

  async function optionalModel(action) {
    const doc = currentDoc(), p = currentPassage();
    if (!p || !doc || !state.providerEnabled || !$("provider-toggle").checked) return;
    if (!$("provider-consent").checked) {
      $("provider-mode-hint").textContent = "The local reading aid is ready. Check consent, then press the action again to send only this selected passage to local Ollama.";
      return;
    }
    // Consent is single-use, and is cleared on every selection or mode change.
    $("provider-consent").checked = false;
    state.providerController?.abort();
    const controller = new AbortController();
    state.providerController = controller;
    const version = ++state.providerVersion;
    const timeout = setTimeout(() => controller.abort(), 35000);
    $("provider-mode-hint").textContent = "Requesting an optional local model response for this passage…";
    try {
      const result = await fetch("/api/learn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, level: $("level-select").value, excerpt: p.text, page: p.page, consent: true }),
        signal: controller.signal,
        credentials: "same-origin",
        redirect: "error"
      });
      if (version !== state.providerVersion || controller.signal.aborted) return;
      const value = await result.json();
      if (!result.ok || typeof value.text !== "string" || !value.text.trim()) {
        $("provider-mode-hint").textContent = "Local model unavailable or returned no valid text. The deterministic reading aid remains available.";
        return;
      }
      learningOutput({
        heading: action === "example" ? "Model-suggested example" : action === "test" ? "Model-suggested study question" : "Model-assisted explanation",
        body: value.text.slice(0, 8000), label: "Optional local model · unverified",
        disclosure: "Check the model response against " + citationLabel(doc, p.page) + ". The model may be wrong; the original source excerpt remains available."
      });
      $("provider-mode-hint").textContent = "Selected passage response received. Consent reset; no whole document was sent.";
    } catch {
      if (version === state.providerVersion)
        $("provider-mode-hint").textContent = "Local model request stopped or failed. No automatic retry; the local study aid remains available.";
    } finally {
      clearTimeout(timeout);
      if (state.providerController === controller) state.providerController = null;
    }
  }

  $("simplify-btn").addEventListener("click", () => { abortModel(); localSimplify(); void optionalModel("simplify"); });
  $("example-btn").addEventListener("click", () => {
    const p = currentPassage();
    if (!p) return;
    abortModel();
    const result = exampleFor(p);
    learningOutput({ ...result, label: result.kind === "source" ? "Example from the source" : "Practice template · not a factual example" });
    void optionalModel("example");
  });
  $("test-btn").addEventListener("click", () => { abortModel(); localQuiz(); void optionalModel("test"); });
  $("level-select").addEventListener("change", () => { cancelProvider(); localSimplify(); });
  $("quiz-submit").addEventListener("click", () => {
    if (!state.quiz || state.quizAnswered) return;
    if (!$("quiz-answer").value.trim()) { $("quiz-feedback").textContent = "Enter an answer first."; return; }
    const correct = validateAnswer($("quiz-answer").value, state.quiz.answer);
    state.quizAnswered = true; state.attempts++;
    if (correct) state.correct++;
    $("quiz-submit").disabled = true;
    $("quiz-feedback").textContent = (correct ? "Correct. " : "Not quite. ") + "Expected answer: " + state.quiz.answer +
      ". " + state.quiz.explanation;
    renderProgress();
  });
  $("quiz-reveal").addEventListener("click", () => {
    if (!state.quiz) return;
    state.quizAnswered = true; $("quiz-submit").disabled = true;
    $("quiz-feedback").textContent = "Answer: " + state.quiz.answer + ". " + state.quiz.explanation;
  });

  function openFlashcard() {
    const p = currentPassage();
    if (!p) return;
    const card = flashcardFor(p);
    state.flashcard = card; state.flipped = false;
    $("flashcard-panel").hidden = false; $("quiz-panel").hidden = true;
    $("flashcard-question").textContent = card.question;
    $("flashcard-answer").textContent = card.answer;
    $("flashcard-answer").hidden = true;
    $("flashcard-flip").textContent = "Reveal answer";
    for (const id of ["review-again", "review-good", "review-easy"]) $(id).disabled = true;
  }

  $("flashcard-btn").addEventListener("click", openFlashcard);
  $("flashcard-flip").addEventListener("click", () => {
    if (!state.flashcard) return;
    state.flipped = !state.flipped;
    $("flashcard-answer").hidden = !state.flipped;
    $("flashcard-flip").textContent = state.flipped ? "Hide answer" : "Reveal answer";
    for (const id of ["review-again", "review-good", "review-easy"]) $(id).disabled = !state.flipped;
  });
  for (const rating of ["again", "good", "easy"]) $("review-" + rating).addEventListener("click", () => {
    const p = currentPassage(), doc = currentDoc();
    if (!p || !doc || !state.flashcard || !state.flipped) return;
    const due = scheduleReview(rating, new Date());
    state.reviews.set(p.id, { docId: doc.id, passageId: p.id, due });
    renderProgress();
    $("flashcard-panel").hidden = true;
    say("Card scheduled for " + new Date(due).toLocaleString() + " in this session.");
  });
  $("review-next").addEventListener("click", () => {
    const entry = reviewStatus(state.reviews).due[0];
    if (!entry) return;
    const doc = state.documents.find(item => item.id === entry.docId);
    const p = doc?.passages.find(item => item.id === entry.passageId);
    if (!p) return;
    selectDoc(doc.id, p.page, p.id); openFlashcard();
  });

  function renderPlan(doc, plan) {
    const target = $("plan-output");
    if (!doc) return empty(target, "Load a document first.");
    if (!plan) return empty(target, "Choose an exam date and daily study time to plan this document.");
    const list = make("ol", "plan-list");
    for (const day of plan.days.slice(0, 21)) {
      const unit = doc.kind === "text" ? "Sections " : "Pages ";
      const entry = make("li", "plan-day");
      add(entry, make("strong", "", day.date),
        make("span", "", unit + day.fromPage + "–" + day.toPage + " · " + day.minutes + " min"));
      list.append(entry);
    }
    target.replaceChildren(make("p", "plan-summary", plan.recommendation), list);
    if (plan.days.length > 21) target.append(make("p", "muted", "Showing the first 21 planned study days."));
  }
  $("planner-form").addEventListener("submit", event => {
    event.preventDefault();
    const doc = currentDoc(), target = $("plan-output");
    if (!doc) return empty(target, "Load a document before creating a study plan.");
    try {
      const plan = planStudy(doc.pages.length, $("exam-date").value, Number($("minutes-per-day").value), localDate());
      state.plans.set(doc.id, plan);
      renderPlan(doc, plan);
    } catch {
      empty(target, "Choose a future exam date and a valid daily duration of 5-480 minutes.");
    }
  });

  $("provider-toggle").addEventListener("change", () => {
    cancelProvider();
    $("provider-consent").disabled = !$("provider-toggle").checked || !state.providerEnabled;
    $("provider-mode-hint").textContent = $("provider-toggle").checked
      ? "Only the selected passage and study action will be sent to configured loopback Ollama after single-use consent. Use an installed local model with Ollama cloud disabled."
      : "Local reading aids use deterministic source-based rules; no model request is made.";
  });
  $("provider-toggle").checked = false; $("provider-toggle").disabled = true;
  $("provider-consent").checked = false; $("provider-consent").disabled = true;
  $("provider-status").textContent = "Local-only reading aids";
  // A status check contacts only the loopback app server; this does not contact Ollama or send a document.
  fetch("/api/provider", { cache: "no-store", credentials: "same-origin", redirect: "error" })
    .then(result => result.ok ? result.json() : { enabled: false })
    .then(result => {
      state.providerEnabled = result.enabled === true;
      $("provider-toggle").disabled = !state.providerEnabled;
      $("provider-status").textContent = state.providerEnabled ? "Optional loopback Ollama configured" : "Local-only reading aids";
    })
    .catch(() => { $("provider-status").textContent = "Local-only reading aids"; });

  $("exam-date").min = localDate();
  const nextWeek = new Date(); nextWeek.setDate(nextWeek.getDate() + 7);
  $("exam-date").value = localDate(nextWeek); $("minutes-per-day").value = "30";
  resetPractice(); renderProgress(); loadDemo();
  // Review due state is derived from the in-memory timestamps, never persisted.
  setInterval(renderProgress, 30000);
}
if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize);
  else initialize();
}