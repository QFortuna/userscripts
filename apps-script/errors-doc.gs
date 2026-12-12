/**
 * Errors Doc — receives the errors found by Claude Lab and appends them to a Google Doc.
 *
 * Install (once, about 5 minutes):
 * 1. Go to script.google.com → New project. Delete the sample code and paste this whole file.
 * 2. Pick the function `setup` in the toolbar and press Run. Google asks for permission (Docs and Drive):
 *    allow it. Then open View → Logs (or Executions): it prints the SECRET and the link of the Doc.
 *    The Doc "NotebookLM · Errori di italiano" is created in your Drive folder "Claude" (the folder must already exist;
 *    if it does not, the Doc is created in My Drive).
 * 3. Deploy → New deployment → type "Web app". Run as: Me. Who has access: Anyone. Deploy, copy the URL (ends with /exec).
 * 4. In claude.ai, in the Tampermonkey menu of Claude Lab: "Doc URL" = that URL, "Doc secret" = the SECRET,
 *    then turn "Collect errors" on (it also needs the Gemini key).
 *
 * If you change this code later: Deploy → Manage deployments → edit → New version. The URL stays the same.
 */

const FOLDER_NAME = 'Claude';
// the name says at a glance that the Doc is a NotebookLM source; run `setup` again after changing it: the Doc is renamed
const DOC_NAME = 'NotebookLM · Errori di italiano';

function setup() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('TOKEN');
  if (!token) { token = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('TOKEN', token); }
  const doc = getDoc_();
  if (doc.getName() !== DOC_NAME) doc.setName(DOC_NAME);
  Logger.log('SECRET (paste it in the Tampermonkey menu, "Doc secret"): ' + token);
  Logger.log('Doc: ' + doc.getUrl());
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
    const body = getDoc_().getBody();
    const day = Utilities.formatDate(d.when ? new Date(d.when) : new Date(), 'Europe/Rome', 'yyyy-MM-dd');
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty('LAST_DAY') !== day) {          // one heading per day
      const h = body.appendParagraph(day);
      try { h.setHeading(DocumentApp.ParagraphHeading.HEADING_2); }
      catch (e) { h.editAsText().setBold(true); }   // setHeading sometimes fails in Apps Script: bold is enough
      props.setProperty('LAST_DAY', day);
    }
    const KIND = { grammar: 'grammatica', lexicon: 'lessico', style: 'stile' };
    errors.forEach(x => {
      const tags = [x.level, KIND[x.kind] || x.kind, x.l1 ? 'L1 slavo' : ''].filter(Boolean).join(' · ');
      const para = body.appendParagraph(
        '[' + tags + '] Frase: «' + clean_(x.sentence) + '» — Sbagliato: «' + clean_(x.wrong) +
        '» → Giusto: «' + clean_(x.right) + '». Regola: ' + clean_(x.rule));
      para.editAsText().setBold(false);   // a new paragraph copies the bold of the day line above it
    });
    return out_({ ok: true, added: errors.length });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

function clean_(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// the Doc is found by its id (kept in the script properties); if it is gone, a new one is created
function getDoc_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('DOC_ID');
  if (id) { try { return DocumentApp.openById(id); } catch (e) { /* deleted: make a new one */ } }
  const doc = DocumentApp.create(DOC_NAME);
  doc.getBody().appendParagraph(
    'Errori di italiano raccolti da Claude Lab, uno per riga, con la frase intorno, la correzione e la regola. ' +
    'Il documento si aggiorna da solo. Usalo come fonte in NotebookLM per fare un quiz.');
  props.setProperty('DOC_ID', doc.getId());
  const folders = DriveApp.getFoldersByName(FOLDER_NAME);
  if (folders.hasNext()) DriveApp.getFileById(doc.getId()).moveTo(folders.next());
  return doc;
}
