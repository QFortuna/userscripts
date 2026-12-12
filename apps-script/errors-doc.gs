/**
 * Errors Doc — receives the errors found by Claude Lab and keeps a Google Doc with the errors of the last 30 days.
 *
 * What it does
 * - Every new error is saved in a small data file in Drive. The same error again (same wrong → right) is not added twice:
 *   its counter goes up (×2, ×3…) and its date is refreshed.
 * - Errors older than 30 days disappear. A daily timer does this too, even if you write nothing.
 * - The Doc is rewritten from that data every time, with the errors grouped by level (A1 … C2), the most frequent first.
 *   Do not edit the Doc by hand: your changes are lost at the next rewrite.
 *
 * Install (once, about 5 minutes)
 * 1. Go to script.google.com → New project. Delete the sample code and paste this whole file.
 * 2. Pick the function `setup` in the toolbar and press Run. Google asks for permission (Docs, Drive, timer): allow it.
 *    Then open the Execution log: it prints the SECRET and the link of the Doc. The Doc is created in your Drive
 *    folder "Claude" (the folder must already exist; if it does not, the Doc is created in My Drive).
 * 3. Deploy → New deployment → type "Web app". Run as: Me. Who has access: Anyone. Deploy, copy the URL (ends with /exec).
 * 4. In claude.ai, in the Tampermonkey menu of Claude Lab: "Doc URL" = that URL, "Doc secret" = the SECRET,
 *    then turn "Collect errors" on (it also needs the Gemini key).
 *
 * If you change this code later: paste it, run `setup` again, then Deploy → Manage deployments → edit → New version.
 * The URL stays the same.
 */

// the name says at a glance that the Doc is a Notebook Gemini source; run `setup` again after changing it: the Doc is renamed
const DOC_NAME = 'Notebook Gemini · Errori di italiano';
const FOLDER_NAME = 'Claude';
const DATA_NAME = 'errori-dati (non toccare).json';
const DAYS = 30;
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'ALTRO'];
const KIND = { grammar: 'grammatica', lexicon: 'lessico', style: 'stile' };
const INTRO = 'Errori di italiano degli ultimi ' + DAYS + ' giorni, raccolti da Claude Lab. ' +
  'Ogni riga è un errore: [livello · tipo · «×N» = quante volte si è ripetuto] Frase, Sbagliato, Giusto, Regola. ' +
  'Il documento si riscrive da solo ogni volta che arriva un errore nuovo: non modificarlo a mano. ' +
  'Usalo come fonte in Notebook Gemini per il quiz.';

function setup() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('TOKEN');
  if (!token) { token = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('TOKEN', token); }
  const doc = getDoc_();
  if (doc.getName() !== DOC_NAME) doc.setName(DOC_NAME);
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'refresh')) {
    ScriptApp.newTrigger('refresh').timeBased().everyDays(1).atHour(4).create();   // daily clean-up
  }
  refresh();
  Logger.log('SECRET (paste it in the Tampermonkey menu, "Doc secret"): ' + token);
  Logger.log('Doc: ' + doc.getUrl());
}

// daily timer (and setup): drop the old errors, rewrite the Doc
function refresh() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const list = trim_(load_());
    save_(list);
    render_(list);
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

// removes ALL the collected errors (for example after a test) and rewrites the empty Doc: pick this function and press Run
function resetData() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { save_([]); render_([]); } finally { try { lock.releaseLock(); } catch (e) {} }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const d = JSON.parse(e.postData.contents);
    const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!token || d.token !== token) return out_({ ok: false, error: 'bad secret' });
    const errors = (d.errors || []).slice(0, 30);
    if (!errors.length) return out_({ ok: true, added: 0 });

    lock.waitLock(20000);
    const day = dayOf_(d.when ? new Date(d.when) : new Date());
    const list = trim_(load_());
    merge_(list, errors, day);
    save_(list);
    render_(list);
    return out_({ ok: true, added: errors.length });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

// --- data: a small JSON file in Drive, next to the Doc ---
function merge_(list, errors, day) {
  errors.forEach(x => {
    const wrong = clean_(x.wrong), right = clean_(x.right);
    if (!wrong || !right) return;
    const k = norm_(wrong) + '|' + norm_(right);
    const old = list.find(y => y.k === k);
    if (old) {                                   // same error again: counter up, date and sentence refreshed
      old.count++;
      old.last = day;
      old.level = level_(x.level);
      old.sentence = clean_(x.sentence) || old.sentence;
      old.rule = clean_(x.rule) || old.rule;
    } else {
      list.push({ k: k, wrong: wrong, right: right, sentence: clean_(x.sentence), rule: clean_(x.rule),
                  level: level_(x.level), kind: x.kind, l1: !!x.l1, count: 1, last: day });
    }
  });
  dedupe_(list);
}

// one mistake can come back as several entries with a different extent ("un città lontano", "un città", "lontano"):
// in the same sentence, an entry that contains the wrong words of another entry is dropped, the small ones stay
function dedupe_(list) {
  const pad = s => ' ' + norm_(s).replace(/\s+/g, ' ') + ' ';
  for (let i = list.length - 1; i >= 0; i--) {
    const big = list[i];
    const inside = list.some((small, j) => j !== i
      && norm_(small.sentence) === norm_(big.sentence)
      && norm_(small.wrong) !== norm_(big.wrong)
      && pad(big.wrong).indexOf(pad(small.wrong)) >= 0);
    if (inside) list.splice(i, 1);
  }
}

function trim_(list) {
  const cutoff = dayOf_(new Date(Date.now() - DAYS * 86400000));
  return list.filter(e => e.last >= cutoff);
}

function load_() {
  const file = dataFile_();
  try { const v = JSON.parse(file.getBlob().getDataAsString()); return Array.isArray(v) ? v : []; }
  catch (e) { return []; }
}
function save_(list) { dataFile_().setContent(JSON.stringify(list)); }

function dataFile_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('DATA_ID');
  if (id) { try { return DriveApp.getFileById(id); } catch (e) { /* gone: make a new one */ } }
  const file = DriveApp.createFile(DATA_NAME, '[]', 'application/json');
  props.setProperty('DATA_ID', file.getId());
  const folders = DriveApp.getFoldersByName(FOLDER_NAME);
  if (folders.hasNext()) file.moveTo(folders.next());
  return file;
}

// --- the Doc, rewritten from the data: level by level, the most frequent first ---
function render_(list) {
  const body = getDoc_().getBody();
  body.clear();
  const first = body.getParagraphs()[0];
  first.setText(INTRO);
  plain_(first);
  if (!list.length) { plain_(body.appendParagraph('Nessun errore negli ultimi ' + DAYS + ' giorni.')); return; }
  LEVELS.forEach(lv => {
    const items = list.filter(e => e.level === lv)
      .sort((a, b) => (b.count - a.count) || (a.last < b.last ? 1 : -1));
    if (!items.length) return;
    heading_(body.appendParagraph('Livello ' + lv + ' (' + items.length + ')'));
    items.forEach(e => {
      const tags = [lv, KIND[e.kind] || e.kind, e.l1 ? 'L1 slavo' : '', '×' + e.count].filter(Boolean).join(' · ');
      plain_(body.appendParagraph('[' + tags + '] Frase: «' + e.sentence + '» — Sbagliato: «' + e.wrong +
        '» → Giusto: «' + e.right + '». Regola: ' + e.rule));
    });
  });
}

// setHeading sometimes fails in Apps Script: bold is enough. A new paragraph copies the style of the one above it, so reset it.
function heading_(p) {
  try { p.setHeading(DocumentApp.ParagraphHeading.HEADING_2); } catch (e) { p.editAsText().setBold(true); }
}
function plain_(p) {
  try { p.setHeading(DocumentApp.ParagraphHeading.NORMAL); } catch (e) {}
  p.editAsText().setBold(false);
}

function clean_(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
function norm_(s) { return clean_(s).toLowerCase().replace(/[.,;:!?«»"']+$/g, ''); }
function level_(l) { const u = String(l || '').toUpperCase().trim(); return LEVELS.indexOf(u) >= 0 && u !== 'ALTRO' ? u : 'ALTRO'; }
function dayOf_(date) { return Utilities.formatDate(date, 'Europe/Rome', 'yyyy-MM-dd'); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// the Doc is found by its id (kept in the script properties); if it is gone, a new one is created
function getDoc_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('DOC_ID');
  if (id) { try { return DocumentApp.openById(id); } catch (e) { /* deleted: make a new one */ } }
  const doc = DocumentApp.create(DOC_NAME);
  props.setProperty('DOC_ID', doc.getId());
  const folders = DriveApp.getFoldersByName(FOLDER_NAME);
  if (folders.hasNext()) DriveApp.getFileById(doc.getId()).moveTo(folders.next());
  return doc;
}
