/**
 * Quiz di italiano — your own quiz with spaced repetition, made from the errors in what you write on claude.ai.
 *
 * How it works
 * 1. Day: Claude Lab sends the text of every message you send here (tab "Testi" of the spreadsheet). No Gemini, no analysis.
 * 2. Night: a scheduled Claude task (Sonnet, with the Google Sheets connector) reads "Testi", finds the errors and writes,
 *    for each rule, a few ready questions in the tab "Nuovi"; then it empties "Testi". Its prompt: quiz-nightly-prompt.md.
 * 3. Morning: open the quiz link. "Nuovi" is moved into "Regole" and "Domande", and you get only the rules due today.
 *    When a rule comes back is decided by FSRS (Free Spaced Repetition Scheduler, the one of Anki): it keeps for every rule
 *    how long you remember it (stability, in days) and how hard it is for you (difficulty), and asks it again when the
 *    chance that you still remember it falls to 90%. Wrong = "Again", right with the hint = "Hard", right = "Good",
 *    the button "Facile" = "Easy". A rule you remember for 30 days or more is "padroneggiata"; it still comes back,
 *    rarely (every few months), so it is not forgotten. If the night task finds the same error in your chat again,
 *    it counts as a "Again" and the rule is in the quiz the same morning.
 *
 * Install (once, about 5 minutes)
 * 1. script.google.com → New project. Delete the sample code, paste this whole file.
 * 2. Pick the function `setup` in the toolbar and press Run. Allow the permissions (Sheets, Drive).
 *    The Execution log prints the SECRET and the link of the spreadsheet (created in your Drive folder "Claude", if it exists).
 * 3. Deploy → New deployment → type "Web app". Run as: Me. Who has access: Anyone. Deploy, copy the URL (ends with /exec).
 *    Never the URL that ends with /dev: that is a test link.
 * 4. Open the quiz page: https://qfortuna.github.io/userscripts/quiz/ . The first time it asks for the /exec URL and the SECRET
 *    (and your native language, free text, optional: it is used by the night task). They stay in the browser of that device
 *    (localStorage), never in the link. On the phone: browser menu → "Add to Home screen": it opens full screen.
 *    Alternative without GitHub Pages: the page served by this script itself, at the /exec URL + ?k=SECRET
 *    (the function `link` prints it). That link contains the secret: do not share it.
 * 5. claude.ai, Tampermonkey menu of Claude Lab: "Quiz URL" = the /exec URL, "Quiz secret" = the SECRET,
 *    "Send text to quiz" = on.
 * 6. Create the night task in Claude (scheduled tasks, Google Sheets connector) with the prompt of quiz-nightly-prompt.md.
 *
 * If you change this code later: paste it, then Deploy → Manage deployments → edit → New version. The URL stays the same.
 *
 * JSON API (what the static page uses): POST to the /exec URL, Content-Type text/plain (so there is no CORS preflight),
 * body {"token": SECRET, "azione": "sessione" | "rispondi" | "regole" | "stato" | "scartaDomanda" | "impostazioni", ...}.
 * Answer: {"ok": true, "data": ...} or {"ok": false, "error": "..."}. Without "azione" the body is {token, when, text}
 * from Claude Lab: the text goes to the tab "Testi".
 *
 * Whoever has the secret can see your rules and answer for you. Do not share it.
 */

const SHEET_NAME = 'Quiz di italiano · Claude Lab';
const FOLDER_NAME = 'Claude';
const TZ = 'Europe/Rome';
// FSRS-5 with its default parameters (the averages of millions of Anki reviews). The tab "Storico" keeps every answer,
// so the parameters can be fitted to you later (with the FSRS optimizer), once there are a few hundred answers.
const W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925,
           1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
const RETENTION = 0.9;            // asked again when the chance of remembering falls to 90%
const MAX_DAYS = 365;             // never more than a year between two reviews
const MASTER_DAYS = 30;           // stability of 30 days or more = padroneggiata
const MAX_NEW = 10;               // new rules a day at most (with MAX_TOTAL = 10: no extra limit)
const MAX_TOTAL = 10;             // questions a day at most: the rest stays due for the next days (FSRS counts the real delay)

// tabs and their columns (row 1 = headers)
const TABS = {
  Testi: ['data', 'testo'],
  Nuovi: ['data', 'regola_id', 'regola', 'spiegazione', 'livello', 'tipo', 'sbagliato', 'giusto', 'frase', 'volte', 'domande', 'lampo'],
  Regole: ['id', 'regola', 'spiegazione', 'livello', 'tipo', 'stato', 'casella', 'prossima', 'giuste', 'sbagliate',
           'errori_in_chat', 'ultimo_errore', 'padroneggiata_il', 'tornata', 'esempio', 'stabilita', 'difficolta', 'ultimo_ripasso'],
  Domande: ['id', 'regola_id', 'tipo', 'testo', 'opzioni', 'risposte', 'suggerimento', 'spiegazione', 'usata', 'ultima'],
  Storico: ['data', 'regola_id', 'voto', 'giorni_trascorsi', 'stabilita_prima', 'stabilita_dopo', 'difficolta_dopo', 'fonte'],
  Impostazioni: ['chiave', 'valore'],   // key/value; "lingua_madre" is read by the night task
  Lampo: ['regola_id', 'nativo', 'italiano', 'sbagliata', 'giuste'],   // speed drill: a sentence in the native language, its Italian translations (JSON)
};
const LANG_KEY = 'lingua_madre';
const R = { id: 0, regola: 1, spiegazione: 2, livello: 3, tipo: 4, stato: 5, casella: 6, prossima: 7, giuste: 8, sbagliate: 9,
            errori: 10, ultimo: 11, padroneggiata: 12, tornata: 13, esempio: 14, stab: 15, diff: 16, ripasso: 17 };
const Q = { id: 0, regola: 1, tipo: 2, testo: 3, opzioni: 4, risposte: 5, suggerimento: 6, spiegazione: 7, usata: 8, ultima: 9 };
const N = { data: 0, regolaId: 1, regola: 2, spiegazione: 3, livello: 4, tipo: 5, sbagliato: 6, giusto: 7, frase: 8, volte: 9, domande: 10, lampo: 11 };
const LAMPO_PER_RULE = 6;          // Lampo, mixed run: sentences of each rule, picked at random among its own
const LAMPO_DEEP = 20;             // Lampo, one rule only: all its sentences, as in Petrov's drills
const LAMPO_RETIRE = 3;            // Lampo: said right at the first try this many times in a row, a sentence retires (the night writes a new one)
const LAMPO_MAX = 60;              // Lampo, mixed run: sentences in one run at most
// rule states: nuova, in corso, padroneggiata, la so già, scartata (not a real error)
// casella = right answers in a row: it only chooses the kind of question (from recognising to writing)

// ---------------------------------------------------------------- setup

function setup() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('TOKEN');
  if (!token) { token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); props.setProperty('TOKEN', token); }
  const ss = book_();
  Logger.log('SECRET (Tampermonkey menu, "Quiz secret"): ' + token);
  Logger.log('Spreadsheet (give this link to Claude for the night task): ' + ss.getUrl());
  Logger.log('Now: Deploy → New deployment → Web app, then run `link`.');
}

// prints the quiz link: the web app URL with the secret
function link() {
  const url = ScriptApp.getService().getUrl();
  if (!url) { Logger.log('Deploy the web app first (Deploy → New deployment → Web app).'); return; }
  if (/\/dev$/.test(url)) {
    // run from the editor, Apps Script may give the test URL (/dev): it works only for you, logged in, and Claude Lab cannot use it
    Logger.log('This is the test URL (/dev). Take the URL that ends with /exec from Deploy → Manage deployments, and add: ?k=' + token_());
    return;
  }
  Logger.log('Quiz: ' + url + '?k=' + token_());
}

// ---------------------------------------------------------------- web app

// Two kinds of body (JSON in a text/plain POST):
// - {token, azione, ...}: the JSON API of the static page (see the header)
// - {token, when, text}: Claude Lab sends the text of a message
function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (!token_() || d.token !== token_()) return json_({ ok: false, error: 'bad secret' });
    if (d.azione) return json_({ ok: true, data: api_(d) });
    const text = String(d.text || '').trim().slice(0, 20000);
    if (!text) return json_({ ok: true, added: 0 });
    const when = d.when ? new Date(d.when) : new Date();
    const sh = book_().getSheetByName('Testi');
    // plain text, not appendRow: a message that starts with = + - would become a formula
    sh.getRange(sh.getLastRow() + 1, 1, 1, 2).setNumberFormat('@').setValues([[Utilities.formatDate(when, TZ, 'yyyy-MM-dd HH:mm'), text]]);
    return json_({ ok: true, added: 1 });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

// the actions of the JSON API; they call the same functions as the google.script.run ones below
function api_(d) {
  switch (d.azione) {
    case 'sessione': importa(); return sessione_();
    case 'rispondi': return withLock_(() => rispondi_(d.r || {}));
    case 'regole': return regole_();
    case 'stato': return stato_(String(d.id || ''), String(d.stato || ''));
    case 'scartaDomanda': return scarta_(String(d.id || ''));
    case 'lampo': return lampo_(Array.isArray(d.regole) ? d.regole.map(String) : []);
    case 'lampoVoto': return withLock_(() => lampoVoto_(Number(d.riga), String(d.n || ''), d.ok === true));
    case 'benchReport': return benchReport_();
    case 'esporta': return esporta_();   // all tabs, for the one-time import into the Cloudflare backend (worker/)
    case 'lampoVoce': return lampoVoce_(Number(d.riga), String(d.n || ''), String(d.audio || ''), String(d.mime || 'audio/wav'));
    case 'impostazioni':
      if (d.lingua !== undefined && d.lingua !== null) withLock_(() => setSetting_(LANG_KEY, d.lingua));
      return { lingua: setting_(LANG_KEY) };
    default: throw new Error('unknown action: ' + d.azione);
  }
}

// every tab as rows of text (headers left out), for worker/ to import into D1
function esporta_() {
  const out = {};
  book_().getSheets().forEach(sh => {
    if (['Testi', 'Nuovi', 'Regole', 'Domande', 'Storico', 'Impostazioni', 'Lampo', 'Catalogo'].indexOf(sh.getName()) >= 0) out[sh.getName()] = rows_(sh);
  });
  return out;
}

function doGet(e) {
  if (!token_() || !e || !e.parameter || e.parameter.k !== token_()) {
    return HtmlService.createHtmlOutput('<p style="font:18px sans-serif">Link senza chiave: usa il link stampato da <code>link</code>.</p>');
  }
  importa();
  return HtmlService.createHtmlOutput(PAGE.replace('__KEY__', JSON.stringify(token_())))
    .setTitle('Quiz di italiano')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// --- called from the page (google.script.run); every call carries the secret ---

function apiSessione(k) {
  check_(k);
  return sessione_();
}

// r = {regola, domanda, voto (1 Again, 2 Hard, 3 Good, 4 Easy), aggiungi}: the final result of the first try of a rule today
function apiRispondi(k, r) {
  check_(k);
  return withLock_(() => rispondi_(r));
}

function apiRegole(k) {
  check_(k);
  return regole_();
}

function apiStato(k, id, stato) {
  check_(k);
  return stato_(id, stato);
}

// a broken question (two right answers, wrong solution…): removed for good
function apiScartaDomanda(k, id) {
  check_(k);
  return scarta_(id);
}

// stato: 'la so già', 'scartata', or 'in corso' (asked today; a padroneggiata rule keeps its state)
function stato_(id, stato) {
  if (['la so già', 'scartata', 'in corso'].indexOf(stato) < 0) throw new Error('bad state');
  return withLock_(() => {
    const sh = book_().getSheetByName('Regole');
    const rows = rows_(sh);
    const i = rows.findIndex(x => x[R.id] === id);
    if (i < 0) return false;
    const row = rows[i];
    if (stato !== 'in corso') row[R.stato] = stato;
    if (stato === 'in corso') {             // FSRS memory kept: the rule is only asked today
      if (row[R.stato] !== 'padroneggiata') { row[R.stato] = 'in corso'; row[R.casella] = 0; }
      row[R.prossima] = today_();
      put_(sh, i, row);
      return true;
    }
    row[R.prossima] = '';
    put_(sh, i, row);
    return true;
  });
}

function scarta_(id) {
  return withLock_(() => {
    const sh = book_().getSheetByName('Domande');
    const rows = rows_(sh);
    const i = rows.findIndex(x => x[Q.id] === id);
    if (i >= 0) sh.deleteRow(i + 2);
    return i >= 0;
  });
}

// ---------------------------------------------------------------- import: "Nuovi" → "Regole" + "Domande"

function importa() {
  withLock_(() => {
    const ss = book_();
    const inbox = ss.getSheetByName('Nuovi');
    const items = rows_(inbox);
    if (!items.length) return;
    const rs = ss.getSheetByName('Regole'), qs = ss.getSheetByName('Domande');
    const rules = rows_(rs), questions = rows_(qs);
    const today = today_();
    let nextR = maxId_(rules, R.id, 'R'), nextQ = maxId_(questions, Q.id, 'D');
    const newQ = [], newL = [];

    items.forEach(it => {
      if (!String(it[N.regola]).trim() && !String(it[N.regolaId]).trim()) return;
      // volte = 0: no new error, the row only brings questions or Lampo sentences to a known rule
      const extraOnly = String(it[N.volte]).trim() === '0';
      const times = Math.max(1, parseInt(it[N.volte], 10) || 1);
      const day = date_(it[N.data]).slice(0, 10) || today;
      const example = it[N.sbagliato] ? '«' + it[N.sbagliato] + '» → «' + it[N.giusto] + '»' + (it[N.frase] ? ' (' + it[N.frase] + ')' : '') : '';
      let rule = rules.find(x => x[R.id] && x[R.id] === String(it[N.regolaId]).trim())
              || rules.find(x => norm_(x[R.regola]) === norm_(it[N.regola]));
      if (rule && extraOnly) {
        // nothing to change in the rule
      } else if (rule) {
        rule[R.errori] = num_(rule[R.errori]) + times;
        rule[R.ultimo] = day;
        if (example) rule[R.esempio] = example;
        if (rule[R.stato] === 'scartata') {
          // you said it was not an error: keep it out
        } else {
          if (rule[R.stato] === 'padroneggiata' || rule[R.stato] === 'la so già') rule[R.tornata] = num_(rule[R.tornata]) + 1;
          // the error is back in real writing: an "Again" for FSRS, and the rule is in today's quiz
          if (rule[R.stab]) { review_(rule, 1, day, 'chat'); }
          if (rule[R.stato] !== 'nuova') rule[R.stato] = 'in corso';
          rule[R.casella] = 0;
          rule[R.prossima] = today;
        }
      } else {
        rule = new Array(TABS.Regole.length).fill('');
        rule[R.id] = 'R' + pad_(++nextR);
        rule[R.regola] = String(it[N.regola]).trim();
        rule[R.spiegazione] = String(it[N.spiegazione]).trim();
        rule[R.livello] = String(it[N.livello]).trim().toUpperCase();
        rule[R.tipo] = String(it[N.tipo]).trim();
        rule[R.stato] = 'nuova';
        rule[R.casella] = 0;
        rule[R.prossima] = today;
        rule[R.giuste] = 0; rule[R.sbagliate] = 0; rule[R.tornata] = 0;
        rule[R.errori] = times;
        rule[R.ultimo] = day;
        rule[R.esempio] = example;
        rules.push(rule);
      }
      let list = [];
      try { list = JSON.parse(it[N.domande] || '[]'); } catch (e) { list = []; }
      (Array.isArray(list) ? list : []).forEach(d => {
        const q = cleanQuestion_(d);
        if (!q) return;
        newQ.push(['D' + pad_(++nextQ), rule[R.id], q.tipo, q.testo, JSON.stringify(q.opzioni || []),
                   JSON.stringify(q.risposte || []), q.suggerimento || '', q.spiegazione || '', 0, '']);
      });
      let lampo = [];
      try { lampo = JSON.parse(it[N.lampo] || '[]'); } catch (e) { lampo = []; }
      (Array.isArray(lampo) ? lampo : []).forEach(f => {
        if (!f || typeof f !== 'object') return;
        const nativo = String(f.n || f.nativo || '').trim();
        const ita = (Array.isArray(f.it) ? f.it : [f.it]).map(x => String(x || '').trim()).filter(Boolean);
        if (nativo && ita.length) newL.push([rule[R.id], nativo, JSON.stringify(ita), '', '']);
      });
    });

    writeAll_(rs, rules);
    if (newQ.length) qs.getRange(qs.getLastRow() + 1, 1, newQ.length, TABS.Domande.length).setNumberFormat('@').setValues(newQ);
    if (newL.length) {
      const ls = ss.getSheetByName('Lampo');
      if (ls.getMaxColumns() < TABS.Lampo.length) ls.insertColumnsAfter(ls.getMaxColumns(), TABS.Lampo.length - ls.getMaxColumns());
      ls.getRange(ls.getLastRow() + 1, 1, newL.length, TABS.Lampo.length).setNumberFormat('@').setValues(newL);
    }
    inbox.deleteRows(2, items.length);   // only the rows read: a row added meanwhile stays for the next time
  });
}

// Lampo, the speed drill (after Petrov): for the rules given (today's), or else for every rule still being learnt,
// a few sentences in the native language to say aloud in Italian, fast. The rules come one after the other,
// lowest level first, each with its sentences in a row. Nothing is scheduled: it is practice, not a test.
function lampo_(ids) {
  const ss = book_();
  const rules = rows_(ss.getSheetByName('Regole'));
  const byId = {};
  rules.forEach(r => { byId[r[R.id]] = r; });
  const live = id => ['scartata', 'la so già'].indexOf(String(byId[id][R.stato])) < 0;
  const groups = {};
  rows_(ss.getSheetByName('Lampo')).forEach((l, i) => {
    const id = String(l[0]);
    let it = [];
    try { it = JSON.parse(l[2]); } catch (e) { it = [String(l[2])]; }
    if (!byId[id] || !String(l[1]).trim() || !it.length || (Number(l[4]) || 0) >= LAMPO_RETIRE) return;
    (groups[id] = groups[id] || []).push({ riga: i + 2, n: String(l[1]), it: it, sbagliata: !!String(l[3] || '').trim() });
  });
  let pick = ids.filter(id => groups[id]);
  if (!pick.length) pick = Object.keys(groups).filter(id => ['nuova', 'in corso'].indexOf(byId[id][R.stato]) >= 0);
  const rank = id => { const i = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].indexOf(String(byId[id][R.livello]).trim().toUpperCase()); return i < 0 ? 6 : i; };
  const deep = ids.length === 1 && pick.length === 1;   // one rule asked for: drill it deep
  const item = (id, f) => ({ regola: { id: id, nome: byId[id][R.regola] }, riga: f.riga, n: f.n, it: f.it });
  const out = [], asked = {};
  pick.forEach(id => { asked[id] = 1; });
  // the sentences missed last time come too, from any rule still being learnt, until said right
  if (!deep) pick = pick.concat(Object.keys(groups).filter(id => !asked[id] && live(id) && groups[id].some(f => f.sbagliata)));
  pick.sort((a, b) => rank(a) - rank(b));
  pick.forEach(id => {
    const g = groups[id];
    shuffle_(g);
    g.sort((a, b) => b.sbagliata - a.sbagliata);   // stable: missed first, the rest stays shuffled
    const missed = g.filter(f => f.sbagliata).length;
    const list = deep ? g.slice(0, Math.max(LAMPO_DEEP, missed))
      : asked[id] ? g.slice(0, Math.max(LAMPO_PER_RULE, missed))
      : g.slice(0, missed);
    list.forEach(f => { if (deep || out.length < LAMPO_MAX) out.push(item(id, f)); });
  });
  return { items: out };
}

// Lampo: remembers a sentence said wrong at the first try, and counts the right ones in a row (at LAMPO_RETIRE it retires)
function lampoVoto_(riga, n, ok) {
  const sh = book_().getSheetByName('Lampo');
  if (!(riga >= 2 && riga <= sh.getLastRow())) return { ok: false };
  if (String(sh.getRange(riga, 2).getValue()) !== n) return { ok: false };   // the sheet moved: do nothing
  const w = TABS.Lampo.length;
  if (sh.getMaxColumns() < w) sh.insertColumnsAfter(sh.getMaxColumns(), w - sh.getMaxColumns());
  if (!String(sh.getRange(1, w).getValue())) sh.getRange(1, 4, 1, 2).setValues([['sbagliata', 'giuste']]);
  const giuste = Number(sh.getRange(riga, 5).getValue()) || 0;
  sh.getRange(riga, 4, 1, 2).setValues([ok ? ['', giuste + 1] : [1, 0]]);   // a miss starts the count again
  return { ok: true };
}

// ---- Lampo, voice check. The page records you, sends the audio here; the Gemini key stays in Script Properties
// (GEMINI_KEY, never on the public page). Two calls: 1) a verbatim transcript of the audio alone (the model does not know
// the target, so it cannot "fix" your grammar), 2) a text-only comparison with the accepted Italian sentences.
const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];   // the second one only if the first is unavailable or out of quota
const VOICE_MAX_B64 = 3000000;   // about 2 MB of audio: far more than a sentence

function gemini_(parts, schema) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_KEY');
  if (!key) throw new Error('Manca GEMINI_KEY nelle Script Properties.');
  const models = props.getProperty('GEMINI_MODEL') ? [props.getProperty('GEMINI_MODEL')] : GEMINI_MODELS;
  let res, code;
  for (let i = 0; i < models.length; i++) {
    res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + models[i] + ':generateContent', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'x-goog-api-key': key },
      payload: JSON.stringify({
        contents: [{ role: 'user', parts: parts }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: schema }
      })
    });
    code = res.getResponseCode();
    if (code === 200 || [404, 429, 500, 503].indexOf(code) < 0) break;
  }
  if (code !== 200) throw new Error('Gemini ' + code + ': ' + res.getContentText().slice(0, 200));
  const j = JSON.parse(res.getContentText());
  const t = j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts;
  if (!t || !t.length) throw new Error('Gemini: risposta vuota');
  return JSON.parse(t.map(p => p.text || '').join(''));
}

// Verbatim transcript. With ELEVEN_KEY: ElevenLabs Scribe. Otherwise Gemini. Groq is not used for transcription (Whisper hallucinated "Grazie a tutti"); GROQ_KEY may stay in Script Properties for other uses.
// Whisper on Groq (an acoustic model, no instructions, language fixed to Italian: it has
// no reason to "fix" you). Without it: Gemini with a strict verbatim prompt.
function transcribe_(audio, mime) {
  const props = PropertiesService.getScriptProperties();
  const ek = props.getProperty('ELEVEN_KEY');
  if (ek) {
    const res = UrlFetchApp.fetch('https://api.elevenlabs.io/v1/speech-to-text', {
      method: 'post', muteHttpExceptions: true, headers: { 'xi-api-key': ek },
      payload: { file: Utilities.newBlob(Utilities.base64Decode(audio), mime, 'voce.wav'),
                 model_id: props.getProperty('ELEVEN_MODEL') || 'scribe_v1', language_code: 'ita', tag_audio_events: 'false', diarize: 'false' }
    });
    if (res.getResponseCode() !== 200) throw new Error('ElevenLabs ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
    return JSON.parse(res.getContentText()).text || '';
  }
  return gemini_([
    { text: 'Transcribe this audio word for word, in the language spoken (it should be Italian, but the speaker may be a learner). ' +
            'Do NOT correct anything: keep every grammar mistake, wrong word, wrong ending, hesitation word and repetition exactly as said. ' +
            'Do not translate, do not add punctuation to fix meaning. If there is no speech, return an empty string.' },
    { inline_data: { mime_type: mime, data: audio } }
  ], { type: 'OBJECT', properties: { trascrizione: { type: 'STRING' } }, required: ['trascrizione'] }).trascrizione;
}

function lampoVoce_(riga, n, audio, mime) {
  if (!audio || audio.length > VOICE_MAX_B64) throw new Error('Audio mancante o troppo lungo.');
  const sh = book_().getSheetByName('Lampo');
  if (!(riga >= 2 && riga <= sh.getLastRow()) || String(sh.getRange(riga, 2).getValue()) !== n) throw new Error('Frase non trovata: ricarica il Lampo.');
  let it = [];
  try { it = JSON.parse(sh.getRange(riga, 3).getValue()); } catch (e) { it = [String(sh.getRange(riga, 3).getValue())]; }
  const tr = transcribe_(audio, mime);
  const said = String(tr || '').trim();
  if (!said) return { trascrizione: '', ok: false, spiegazione: 'Non ho sentito niente.' };
  const v = judge_(n, it, said);
  return { trascrizione: said, ok: v.ok === true, spiegazione: String(v.spiegazione || '') };
}

const JUDGE_SCHEMA = { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' }, spiegazione: { type: 'STRING' } }, required: ['ok', 'spiegazione'] };
function judgePrompt_(n, it, said) {
  const lingua = setting_(LANG_KEY) || 'italiano';
  return (
    'A learner of Italian had to say this sentence aloud in Italian.\n' +
    'Prompt (' + lingua + '): ' + n + '\n' +
    'Accepted Italian versions:\n- ' + it.join('\n- ') + '\n' +
    'What the learner actually said (verbatim transcript, mistakes kept on purpose): ' + said + '\n\n' +
    'Decide if it is correct: the same meaning as the prompt, and grammatically correct natural Italian. ' +
    'The accepted versions are only examples: a different wording is fine, and so is an optional extra word (e.g. a demonstrative or pronoun) when the sentence stays fully correct and keeps the same meaning. But a word the grammar requires must be there (article, preposition, clitic such as si or ne, auxiliary, negation), and a word that does not belong must not be there (e.g. an extra preposition: "ho visto a Maria"): each of those is a mistake. Never mark wrong only because it differs from the accepted versions. Ignore capitalisation, punctuation, missing accents and tiny transcription noise. ' +
    'Any real grammar mistake (agreement, article, preposition, tense, mood, word order, wrong word) makes it wrong. ' +
    'Write "spiegazione" in Italian (simple, clear): if wrong, one short sentence naming the exact mistake and the right form, with the standard grammar terms (e.g. congiuntivo imperfetto, condizionale, articolo determinativo); if right, an empty string.');
}
function judge_(n, it, said) {
  return gemini_([{ text: judgePrompt_(n, it, said) }], JUDGE_SCHEMA);
}

// ---------------------------------------------------------------- Gemini speed benchmark
// Compares the response time of the two models used for the verdict, over 1.5 hours: every 10 minutes a tick asks each model
// 3 real verdict requests (order shuffled), times them and writes a row in the sheet tab "Bench".
// Start from the Apps Script editor: run `benchStart` (the first time it asks for the permission to manage triggers).
// Read the result: Settings page → "Benchmark Gemini", or run `benchReport` and open the log.
const BENCH_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'];
const BENCH_MIN = 90, BENCH_STEP = 10, BENCH_PER_TICK = 3;
const BENCH_CASES = [   // same job as the real verdict: same prompt, same schema, same size
  ['Вчора я пішов у кіно.', ['Ieri sono andato al cinema.'], 'Ieri ho andato al cinema.'],
  ['Сподіваюся, ти прийдеш.', ['Spero che tu venga.'], 'Spero che tu veni.'],
  ['Я дуже голодний.', ['Ho molta fame.', 'Ho tanta fame.'], 'Ho una gran fame.'],
  ['Якби в мене був час, я б прийшов.', ['Se avessi tempo, verrei.'], 'Se avrei tempo, verrei.'],
  ['Я купив нову машину.', ['Ho comprato una macchina nuova.'], 'Ho comprato una nuova macchina.'],
  ['Я бачив Марію.', ['Ho visto Maria.'], 'Ho visto a Maria.']
];

function benchStart() {
  benchStop();
  const props = PropertiesService.getScriptProperties();
  props.setProperty('BENCH_START', String(Date.now()));
  const sh = benchSheet_(); sh.clear(); sh.appendRow(['ora', 'minuto', 'modello', 'ms', 'http', 'ok']);
  ScriptApp.newTrigger('benchTick').timeBased().everyMinutes(BENCH_STEP).create();
  benchTick();
  Logger.log('Benchmark started: every ' + BENCH_STEP + ' min for ' + BENCH_MIN + ' min. Report: benchReport');
}
function benchStop() {
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'benchTick') ScriptApp.deleteTrigger(t); });
}
function benchSheet_() {
  const ss = book_();
  return ss.getSheetByName('Bench') || ss.insertSheet('Bench');
}
function benchTick() {
  const props = PropertiesService.getScriptProperties();
  const start = Number(props.getProperty('BENCH_START')) || 0;
  const min = (Date.now() - start) / 60000;
  if (!start || min > BENCH_MIN) { benchStop(); return; }
  const key = props.getProperty('GEMINI_KEY');
  const rows = [];
  for (let i = 0; i < BENCH_PER_TICK; i++) {
    const c = BENCH_CASES[i % BENCH_CASES.length];
    const order = BENCH_MODELS.slice(); if (Math.random() < 0.5) order.reverse();
    order.forEach(model => {
      const t0 = Date.now();
      let code = 0, ok = '';
      try {
        const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
          method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { 'x-goog-api-key': key },
          payload: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: judgePrompt_(c[0], c[1], c[2]) }] }],
            generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: JUDGE_SCHEMA } })
        });
        code = res.getResponseCode();
        if (code === 200) { try { ok = JSON.parse(JSON.parse(res.getContentText()).candidates[0].content.parts[0].text).ok === true ? 1 : 0; } catch (e) { ok = ''; } }
      } catch (e) { code = -1; }
      rows.push([Utilities.formatDate(new Date(), TZ, 'HH:mm:ss'), Math.round(min), model, Date.now() - t0, code, ok]);
    });
  }
  const sh = benchSheet_();
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 6).setValues(rows);
}
function benchReport_() {
  const sh = benchSheet_();
  const v = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues() : [];
  const win = [['0-30 min', 0, 30], ['30-60 min', 30, 60], ['60-90 min', 60, 91], ['tutto', 0, 9999]];
  const q = (a, p) => { a = a.slice().sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : null; };
  const out = [];
  win.forEach(w => BENCH_MODELS.forEach(m => {
    const r = v.filter(x => x[2] === m && x[1] >= w[1] && x[1] < w[2]);
    const good = r.filter(x => x[4] === 200).map(x => Number(x[3]));
    out.push({ finestra: w[0], modello: m, n: r.length, errori: r.length - good.length,
      media: good.length ? Math.round(good.reduce((a, b) => a + b, 0) / good.length) : null, mediana: q(good, 0.5), p90: q(good, 0.9), min: good.length ? Math.min.apply(null, good) : null, max: good.length ? Math.max.apply(null, good) : null });
  }));
  return { righe: v.length, finito: (Date.now() - (Number(PropertiesService.getScriptProperties().getProperty('BENCH_START')) || 0)) / 60000 > BENCH_MIN, risultati: out };   // no ScriptApp here: the web app may lack the trigger permission
}
function benchReport() { Logger.log(JSON.stringify(benchReport_(), null, 1)); }

// run once from the editor after adding GEMINI_KEY: it asks for the "connect to an external service" permission
function testGemini() {
  Logger.log(JSON.stringify(gemini_([{ text: 'Reply with ok=true and spiegazione="ciao".' }],
    { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' }, spiegazione: { type: 'STRING' } } })));
}

// keeps only well formed questions
function cleanQuestion_(d) {
  if (!d || typeof d !== 'object') return null;
  const tipo = String(d.tipo || '').trim().toLowerCase();
  const testo = String(d.testo || '').trim();
  if (!testo) return null;
  if (tipo === 'scelta') {
    // the option text may come as t, testo or text: all are accepted
    const opz = (d.opzioni || []).map(o => o && ({ t: String(o.t || o.testo || o.text || '').trim(),
                                                   ok: o.ok === true || o.ok === 'true', perche: String(o.perche || o['perché'] || '').trim() }))
      .filter(o => o && o.t);
    if (opz.length < 2 || opz.filter(o => o.ok).length !== 1) return null;   // exactly one right option
    return { tipo, testo, opzioni: opz, suggerimento: d.suggerimento, spiegazione: d.spiegazione };
  }
  if (['spazio', 'correggi', 'traduci'].indexOf(tipo) >= 0) {
    const ans = (d.risposte || []).map(s => String(s || '').trim()).filter(Boolean);
    if (!ans.length) return null;
    if (tipo === 'spazio' && !/_{2,}/.test(testo)) return null;
    return { tipo, testo, risposte: ans, suggerimento: d.suggerimento, spiegazione: d.spiegazione };
  }
  return null;
}

// ---------------------------------------------------------------- today's session

// which kinds of question fit a box: from recognising (scelta) to writing (correggi, traduci)
const KINDS_BY_BOX = [['scelta', 'spazio'], ['spazio', 'scelta'], ['spazio', 'correggi'], ['correggi', 'traduci', 'spazio'], ['correggi', 'traduci']];

function sessione_() {
  const ss = book_();
  const rules = rows_(ss.getSheetByName('Regole'));
  const questions = rows_(ss.getSheetByName('Domande'));
  const today = today_();
  const byRule = {};
  questions.forEach(q => { (byRule[q[Q.regola]] = byRule[q[Q.regola]] || []).push(q); });

  const active = r => r[R.stato] === 'in corso' || r[R.stato] === 'nuova' || r[R.stato] === 'padroneggiata';
  const due = rules.filter(r => active(r)
    && date_(r[R.prossima]) && date_(r[R.prossima]) <= today && (byRule[r[R.id]] || []).length);
  // the basics first: by level (A1, A2 … C2, unknown last); in the same level the reviews before the new rules,
  // the oldest review first, the new rule repeated most in chat first
  const rank = r => { const i = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].indexOf(String(r[R.livello]).trim().toUpperCase()); return i < 0 ? 6 : i; };
  const isNew = r => r[R.stato] === 'nuova';
  const ordered = due.slice().sort((a, b) => (rank(a) - rank(b))
    || ((isNew(a) ? 1 : 0) - (isNew(b) ? 1 : 0))
    || (isNew(a) ? num_(b[R.errori]) - num_(a[R.errori]) : (date_(a[R.prossima]) < date_(b[R.prossima]) ? -1 : 1)));
  let newCount = 0;
  const chosen = ordered.filter(r => !isNew(r) || newCount++ < MAX_NEW).slice(0, MAX_TOTAL);

  const items = chosen.map(r => {
    const box = Math.min(num_(r[R.casella]), KINDS_BY_BOX.length - 1);
    const all = byRule[r[R.id]];
    const pick = (list, not) => {
      const c = list.filter(q => q !== not);
      if (!c.length) return null;
      c.sort((a, b) => (num_(a[Q.usata]) - num_(b[Q.usata])) || (date_(a[Q.ultima]) < date_(b[Q.ultima]) ? -1 : 1) || (Math.random() - 0.5));
      return c[0];
    };
    let main = null;
    KINDS_BY_BOX[box].some(kind => (main = pick(all.filter(q => q[Q.tipo] === kind))));
    main = main || pick(all);
    const alt = pick(all, main);   // for the second try today, if the first was wrong
    return { regola: ruleOut_(r), domanda: questionOut_(main), riserva: alt ? questionOut_(alt) : null };
  });
  shuffle_(items);

  // when the next review is, for the "nothing today" screen
  const later = rules.filter(r => active(r) && date_(r[R.prossima]) > today)
    .map(r => date_(r[R.prossima])).sort();
  return { items: items, prossima: later[0] || '', quante: later.filter(d => d === later[0]).length,
           inAttesa: due.length - chosen.length };
}

function rispondi_(r) {
  const ss = book_();
  const rs = ss.getSheetByName('Regole'), qs = ss.getSheetByName('Domande');
  const rules = rows_(rs), questions = rows_(qs);
  const today = today_();
  const i = rules.findIndex(x => x[R.id] === r.regola);
  if (i < 0) return null;
  const rule = rules[i];
  const j = questions.findIndex(x => x[Q.id] === r.domanda);
  if (r.soloAggiungi) { if (j >= 0) { addAnswer_(questions[j], r.aggiungi); put_(qs, j, questions[j]); } return ruleOut_(rule); }
  if (date_(rule[R.prossima]) > today || !date_(rule[R.prossima])) return ruleOut_(rule);   // already answered today
  // the grade: 1 Again (wrong), 2 Hard (right with the hint), 3 Good (right), 4 Easy (right, "Facile")
  const grade = [1, 2, 3, 4].indexOf(r.voto) >= 0 ? r.voto : (r.giusta ? 3 : 1);
  if (grade > 1) { rule[R.giuste] = num_(rule[R.giuste]) + 1; rule[R.casella] = num_(rule[R.casella]) + 1; }
  else { rule[R.sbagliate] = num_(rule[R.sbagliate]) + 1; rule[R.casella] = 0; }
  const days = review_(rule, grade, today, 'quiz');
  rule[R.prossima] = addDays_(today, days);
  if (parseFloat(rule[R.stab]) >= MASTER_DAYS) {
    if (rule[R.stato] !== 'padroneggiata') { rule[R.stato] = 'padroneggiata'; rule[R.padroneggiata] = today; }
  } else {
    if (rule[R.stato] === 'padroneggiata') rule[R.tornata] = num_(rule[R.tornata]) + 1;
    rule[R.stato] = 'in corso';
  }
  put_(rs, i, rule);

  if (j >= 0) {
    const q = questions[j];
    q[Q.usata] = num_(q[Q.usata]) + 1;
    q[Q.ultima] = today;
    addAnswer_(q, r.aggiungi);
    put_(qs, j, q);
  }
  return ruleOut_(rule);
}

// "ho ragione io": your answer becomes a right answer of this question from now on
function addAnswer_(q, add) {
  add = String(add || '').trim();
  if (!add) return;
  if (q[Q.tipo] === 'scelta') {
    const opz = parse_(q[Q.opzioni], []);
    opz.forEach(o => { if (o.t === add) o.ok = true; });
    q[Q.opzioni] = JSON.stringify(opz);
  } else {
    const ans = parse_(q[Q.risposte], []);
    if (ans.indexOf(add) < 0) ans.push(add);
    q[Q.risposte] = JSON.stringify(ans);
  }
}

// ---------------------------------------------------------------- FSRS-5

const DECAY = -0.5, FACTOR = 19 / 81;   // forgetting curve: R(t) = (1 + FACTOR·t/S)^DECAY, so R(S) = 90%
const clamp_ = (x, a, b) => Math.min(b, Math.max(a, x));
const d0_ = g => clamp_(W[4] - Math.exp(W[5] * (g - 1)) + 1, 1, 10);
function interval_(s) { return clamp_(Math.round(s / FACTOR * (Math.pow(RETENTION, 1 / DECAY) - 1)), 1, MAX_DAYS); }

// one review of a rule on `day` with grade g (1–4): updates stability and difficulty, logs it, returns the days to the next review
function review_(rule, g, day, source) {
  const s0 = parseFloat(rule[R.stab]), d0 = parseFloat(rule[R.diff]);
  let s, d, t = 0;
  if (!(s0 > 0) || !(d0 > 0)) {          // first review
    s = W[g - 1];
    d = d0_(g);
  } else {
    t = Math.max(0, daysBetween_(date_(rule[R.ripasso]) || day, day));
    const r = Math.pow(1 + FACTOR * t / s0, DECAY);
    if (g === 1) {
      s = Math.min(s0, W[11] * Math.pow(d0, -W[12]) * (Math.pow(s0 + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r)));
    } else if (t === 0) {                 // second review the same day
      s = s0 * Math.exp(W[17] * (g - 3 + W[18]));
    } else {
      s = s0 * (1 + Math.exp(W[8]) * (11 - d0) * Math.pow(s0, -W[9]) * (Math.exp(W[10] * (1 - r)) - 1)
            * (g === 2 ? W[15] : 1) * (g === 4 ? W[16] : 1));
    }
    const dd = d0 - W[6] * (g - 3) * (10 - d0) / 9;
    d = clamp_(W[7] * d0_(4) + (1 - W[7]) * dd, 1, 10);
  }
  s = Math.max(0.1, s);
  rule[R.stab] = s.toFixed(2);
  rule[R.diff] = d.toFixed(2);
  rule[R.ripasso] = day;
  book_().getSheetByName('Storico').appendRow([day, rule[R.id], g, t, s0 > 0 ? s0 : '', s.toFixed(2), d.toFixed(2), source]);
  return interval_(s);
}

function daysBetween_(a, b) { return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000); }

function regole_() {
  const ss = book_();
  const rules = rows_(ss.getSheetByName('Regole')).filter(r => r[R.stato] !== 'scartata');
  const lampo = {};
  rows_(ss.getSheetByName('Lampo')).forEach(l => { const id = String(l[0]); if ((Number(l[4]) || 0) < LAMPO_RETIRE) lampo[id] = (lampo[id] || 0) + 1; });
  return rules.map(r => { const o = ruleOut_(r); o.lampo = lampo[String(r[R.id])] || 0; return o; });
}

function ruleOut_(r) {
  return { id: r[R.id], nome: String(r[R.regola]), spiegazione: String(r[R.spiegazione]), livello: String(r[R.livello]),
           stato: String(r[R.stato]), casella: num_(r[R.casella]), prossima: date_(r[R.prossima]),
           giuste: num_(r[R.giuste]), sbagliate: num_(r[R.sbagliate]), errori: num_(r[R.errori]),
           padroneggiata: date_(r[R.padroneggiata]), tornata: num_(r[R.tornata]), esempio: String(r[R.esempio] || ''),
           stabilita: parseFloat(r[R.stab]) || 0 };
}

function questionOut_(q) {
  return { id: q[Q.id], tipo: q[Q.tipo], testo: String(q[Q.testo]), opzioni: parse_(q[Q.opzioni], []),
           risposte: parse_(q[Q.risposte], []), suggerimento: String(q[Q.suggerimento] || ''), spiegazione: String(q[Q.spiegazione] || '') };
}

// ---------------------------------------------------------------- helpers

function book_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SHEET_ID');
  let ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create(SHEET_NAME);
    props.setProperty('SHEET_ID', ss.getId());
    const folders = DriveApp.getFoldersByName(FOLDER_NAME);
    if (folders.hasNext()) DriveApp.getFileById(ss.getId()).moveTo(folders.next());
  }
  Object.keys(TABS).forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.getRange(1, 1, sh.getMaxRows(), TABS[name].length).setNumberFormat('@');   // plain text: dates stay "2026-12-12"
      sh.getRange(1, 1, 1, TABS[name].length).setValues([TABS[name]]).setFontWeight('bold');
      sh.setFrozenRows(1);
      if (name === 'Impostazioni') sh.getRange(2, 1, 1, 2).setNumberFormat('@').setValues([[LANG_KEY, '']]);
    }
  });
  const extra = ss.getSheetByName('Foglio1') || ss.getSheetByName('Sheet1');
  if (extra && ss.getSheets().length > 1) ss.deleteSheet(extra);
  return ss;
}

function rows_(sh) {
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, sh.getLastColumn()).getValues()
    .map(r => r.map(v => v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : v));
}

// settings: tab "Impostazioni", one key and one value per row
function setting_(key) {
  const row = rows_(book_().getSheetByName('Impostazioni')).find(r => r[0] === key);
  return row ? String(row[1] || '') : '';
}
function setSetting_(key, value) {
  const sh = book_().getSheetByName('Impostazioni');
  const v = String(value).replace(/[\r\n]+/g, ' ').trim().slice(0, 60);
  const i = rows_(sh).findIndex(r => r[0] === key);
  if (i >= 0) put_(sh, i, [key, v]);
  else sh.getRange(sh.getLastRow() + 1, 1, 1, 2).setNumberFormat('@').setValues([[key, v]]);
}

function put_(sh, i, row) { sh.getRange(i + 2, 1, 1, row.length).setNumberFormat('@').setValues([row.map(String)]); }

function writeAll_(sh, rows) {
  if (!rows.length) return;
  const w = TABS.Regole.length;
  sh.getRange(2, 1, rows.length, w).setNumberFormat('@').setValues(rows.map(r => {
    const out = r.slice(0, w).map(String);
    while (out.length < w) out.push('');
    return out;
  }));
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { try { lock.releaseLock(); } catch (e) {} }
}

function token_() { return PropertiesService.getScriptProperties().getProperty('TOKEN'); }
function check_(k) { if (!token_() || k !== token_()) throw new Error('bad secret'); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function addDays_(day, n) {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
}
function date_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : String(v || '').trim(); }
function num_(v) { return parseInt(v, 10) || 0; }
function pad_(n) { return ('000' + n).slice(-4); }
function maxId_(rows, col, prefix) {
  return rows.reduce((m, r) => { const n = parseInt(String(r[col]).replace(prefix, ''), 10); return n > m ? n : m; }, 0);
}
function norm_(s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); }
function parse_(s, d) { try { const v = JSON.parse(s); return v === null || v === undefined ? d : v; } catch (e) { return d; } }
function shuffle_(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } }

// ---------------------------------------------------------------- the page

const PAGE = `<!DOCTYPE html>
<html lang="it"><head><meta charset="utf-8">
<style>
  /* white and black, strong contrast: made for e-ink readers too (colours only as a plus, never the only signal) */
  :root { --bg:#fff; --card:#fff; --line:#000; --text:#000; --dim:#333; --accent:#000; --ok:#006b2e; --bad:#b00020; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:18px/1.5 system-ui, sans-serif; }
  .wrap { max-width:720px; margin:0 auto; padding:16px; }
  nav { display:flex; gap:8px; margin-bottom:16px; align-items:center; }
  nav button { background:none; border:2px solid var(--line); color:var(--text); padding:6px 14px; border-radius:999px; font-size:15px; cursor:pointer; }
  nav button.on { color:#fff; background:#000; border-color:#000; }
  nav .count { margin-left:auto; color:var(--dim); font-size:15px; }
  .card { background:var(--card); border:2px solid var(--line); border-radius:16px; padding:20px; }
  .chip { display:inline-block; font-size:13px; color:var(--dim); border:1px solid var(--line); border-radius:999px; padding:1px 10px; margin-right:6px; }
  .q { font-size:20px; font-weight:600; margin:12px 0 16px; }
  .opt { display:block; width:100%; text-align:left; background:var(--bg); color:var(--text); border:2px solid var(--line); border-radius:12px; padding:12px 14px; margin:8px 0; font-size:18px; cursor:pointer; }
  .opt small { display:block; color:var(--dim); font-size:15px; margin-top:4px; }
  .opt.ok { border:3px solid var(--ok); } .opt.bad { border:3px dashed var(--bad); }
  .opt.ok::before { content:'\\2713  '; font-weight:700; } .opt.bad::before { content:'\\2717  '; font-weight:700; }
  input[type=text], textarea { width:100%; background:var(--bg); color:var(--text); border:2px solid var(--line); border-radius:10px; padding:10px 12px; font:inherit; }
  input.blank { width:auto; min-width:6em; display:inline-block; padding:2px 8px; }
  textarea { min-height:90px; resize:vertical; }
  .row { display:flex; gap:8px; flex-wrap:wrap; margin-top:16px; align-items:center; }
  .btn { background:var(--accent); color:#fff; border:0; border-radius:999px; padding:10px 20px; font-size:16px; cursor:pointer; }
  .btn.ghost { background:none; color:var(--text); border:1px solid var(--line); }
  .link { background:none; border:0; color:var(--dim); text-decoration:underline; font-size:14px; cursor:pointer; padding:4px; }
  .fb { margin-top:16px; padding:14px; border-radius:12px; border:1px solid var(--line); }
  .fb.ok { border:3px solid var(--ok); } .fb.bad { border:3px dashed var(--bad); }
  .fb b.ok { color:var(--ok); } .fb b.bad { color:var(--bad); }
  .dim { color:var(--dim); font-size:15px; }
  .hint { margin-top:10px; color:var(--dim); font-style:italic; }
  h2 { font-size:17px; margin:24px 0 8px; color:var(--dim); font-weight:600; }
  .rule { border-top:1px solid var(--line); padding:12px 0; }
  .rule:first-of-type { border-top:0; }
</style></head>
<body><div class="wrap">
  <nav><button id="tQuiz" class="on">Quiz</button><button id="tRegole">Regole</button><span class="count" id="count"></span></nav>
  <div id="main" class="card">Carico…</div>
</div>
<script>
var K = __KEY__;
var S = { items: [], i: 0, again: [], first: 0, done: 0, wrong: [], mastered: [] };
var main = document.getElementById('main');

function el(tag, attrs, kids) {
  var e = document.createElement(tag);
  for (var a in (attrs || {})) { if (a === 'text') e.textContent = attrs[a]; else if (a === 'on') e.onclick = attrs[a]; else e.setAttribute(a, attrs[a]); }
  (kids || []).forEach(function (k) { if (k) e.appendChild(typeof k === 'string' ? document.createTextNode(k) : k); });
  return e;
}
function clear() { main.innerHTML = ''; }
function call(fn, args, ok) {
  var r = google.script.run.withSuccessHandler(ok || function () {}).withFailureHandler(function (e) { alert('Errore: ' + (e && e.message || e)); });
  r[fn].apply(r, [K].concat(args));
}
function norm(s) {
  return String(s || '').toLowerCase().replace(/[\\u2019\\u2018\\u0060\\u00b4]/g, "'").replace(/[\\u00ab\\u00bb"\\u201c\\u201d]/g, '')
    .replace(/\\s+([,.;:!?])/g, '$1').replace(/\\s+/g, ' ').trim().replace(/[.!?,;:]+$/, '').trim();
}
function shuffled(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function fmt(d) { if (!d) return ''; var p = d.split('-'); return p[2] + '/' + p[1]; }

// ---- quiz
function startQuiz() {
  tab('quiz'); clear(); main.textContent = 'Carico…';
  call('apiSessione', [], function (s) {
    S = { items: s.items, i: 0, again: [], first: 0, done: 0, wrong: [], mastered: [], info: s };
    if (!s.items.length) return nothing(s);
    show();
  });
}

function nothing(s) {
  clear(); document.getElementById('count').textContent = '';
  main.appendChild(el('div', { class: 'q', text: 'Niente da ripassare oggi.' }));
  if (s.prossima) main.appendChild(el('p', { class: 'dim', text: 'Prossimo ripasso: ' + fmt(s.prossima) + ' (' + s.quante + (s.quante === 1 ? ' regola' : ' regole') + ').' }));
  else main.appendChild(el('p', { class: 'dim', text: 'Le regole nuove arrivano di notte, dagli errori di quello che scrivi.' }));
}

function current() { return S.i < S.items.length ? S.items[S.i] : S.again[S.i - S.items.length]; }
function total() { return S.items.length + S.again.length; }

function show() {
  var it = current();
  if (!it) return finish();
  if (it.skip) { S.i++; return show(); }   // rule thrown away earlier today
  var repeat = S.i >= S.items.length;
  var q = repeat && it.riserva ? it.riserva : it.domanda;
  it.shown = q;
  clear();
  document.getElementById('count').textContent = (S.i + 1) + ' / ' + total();
  main.appendChild(el('div', {}, [el('span', { class: 'chip', text: it.regola.livello || '?' }),
    el('span', { class: 'chip', text: it.regola.stato === 'nuova' ? 'nuova' : (repeat ? 'di nuovo' : 'ripasso') })]));
  var answered = false, given = null, picked = null, hinted = false;
  var body = el('div');
  var fbBox = el('div');
  var actions = el('div', { class: 'row' });
  main.append(body, fbBox, actions);

  function verdict(ok, givenText) {
    answered = true; given = givenText;
    if (!repeat) { it.voto = ok ? (hinted ? 2 : 3) : 1; if (ok) S.first++; else S.wrong.push(it.regola.nome); }
    if (!ok && !repeat) S.again.push(it);
    var fb = el('div', { class: 'fb ' + (ok ? 'ok' : 'bad') });
    fb.appendChild(el('b', { class: ok ? 'ok' : 'bad', text: ok ? '\\u2713 Giusto' : '\\u2717 Non è giusto' }));
    if (!ok && q.tipo !== 'scelta') fb.appendChild(el('div', {}, ['Giusto: ', el('b', { text: q.risposte[0] })]));
    if (!ok && q.tipo !== 'scelta' && q.risposte.length > 1) fb.appendChild(el('div', { class: 'dim', text: 'Va bene anche: ' + q.risposte.slice(1).join(' · ') }));
    if (q.spiegazione) fb.appendChild(el('div', { style: 'margin-top:8px', text: q.spiegazione }));
    fb.appendChild(el('div', { class: 'dim', style: 'margin-top:8px', text: 'Regola: ' + it.regola.nome + (it.regola.spiegazione ? ' — ' + it.regola.spiegazione : '') }));
    fbBox.appendChild(fb);
    actions.innerHTML = '';
    var next = el('button', { class: 'btn', text: 'Avanti', on: function () { advance(false); } });
    actions.appendChild(next);
    if (ok && !repeat && !hinted) actions.appendChild(el('button', { class: 'btn ghost', text: 'Facile', title: 'La sapevo senza pensarci: torna più tardi',
      on: function () { it.voto = 4; advance(false); } }));
    if (!ok && given) actions.appendChild(el('button', { class: 'btn ghost', text: 'Ho ragione io', on: function () { advance(true); } }));
    actions.appendChild(el('button', { class: 'link', text: 'Domanda sbagliata', on: function () {
      if (!confirm('Togliere per sempre questa domanda?')) return;
      call('apiScartaDomanda', [q.id]); advance(false);
    } }));
    actions.appendChild(el('button', { class: 'link', text: 'Non era un errore', on: function () {
      if (!confirm('Togliere per sempre questa regola dal quiz?')) return;
      call('apiStato', [it.regola.id, 'scartata']); it.skip = true; advance(false);
    } }));
    next.focus();
  }

  function advance(override) {
    if (override) {
      if (!repeat) { it.voto = 3; S.first++; S.wrong.pop(); S.again.pop(); }
      it.aggiungi = given;
    }
    if (!repeat && !it.skip) {
      var wasMastered = it.regola.stato === 'padroneggiata';
      call('apiRispondi', [{ regola: it.regola.id, domanda: q.id, voto: it.voto || 1, aggiungi: it.aggiungi || '' }], function (r) {
        if (r && r.stato === 'padroneggiata' && !wasMastered) S.mastered.push(r.nome);
      });
    } else if (repeat && override) {
      call('apiRispondi', [{ regola: it.regola.id, domanda: q.id, soloAggiungi: true, aggiungi: given }]);   // only adds the answer
    }
    S.i++; show();
  }

  if (q.tipo === 'scelta') {
    body.appendChild(el('div', { class: 'q', text: q.testo }));
    shuffled(q.opzioni).forEach(function (o) {
      var b = el('button', { class: 'opt' }, [o.t]);
      b.onclick = function () {
        if (answered) return;
        picked = o;
        Array.prototype.forEach.call(body.querySelectorAll('.opt'), function (x) {
          var opt = x._o; if (opt.ok) x.classList.add('ok'); else if (opt === o) x.classList.add('bad');
          if (opt.perche) x.appendChild(el('small', { text: opt.perche }));
        });
        verdict(o.ok, o.ok ? null : o.t);
      };
      b._o = o;
      body.appendChild(b);
    });
  } else {
    var input;
    if (q.tipo === 'spazio') {
      var parts = q.testo.split(/_{2,}/);
      var line = el('div', { class: 'q' });
      line.appendChild(document.createTextNode(parts[0]));
      input = el('input', { type: 'text', class: 'blank', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
      line.appendChild(input);
      line.appendChild(document.createTextNode(parts.slice(1).join('___')));
      body.appendChild(line);
    } else {
      body.appendChild(el('div', { class: 'dim', text: q.tipo === 'traduci' ? 'Traduci in italiano:' : 'Correggi l\\'errore:' }));
      body.appendChild(el('div', { class: 'q', text: q.testo }));
      input = el('textarea', { autocomplete: 'off', spellcheck: 'false' });
      if (q.tipo === 'correggi') input.value = q.testo;
      body.appendChild(input);
    }
    var go = function () {
      if (answered) return;
      var v = input.value.trim();
      if (!v) return;
      input.disabled = true;
      var ok = q.risposte.some(function (a) { return norm(a) === norm(v); });
      verdict(ok, ok ? null : v);
    };
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(); } });
    actions.appendChild(el('button', { class: 'btn', text: 'Controlla', on: go }));
    setTimeout(function () { input.focus(); if (q.tipo === 'correggi') input.setSelectionRange(input.value.length, input.value.length); }, 0);
  }
  if (q.suggerimento) {
    var h = el('button', { class: 'link', text: 'Suggerimento' });
    h.onclick = function () { hinted = true; h.replaceWith(el('div', { class: 'hint', text: q.suggerimento })); };
    actions.appendChild(h);
  }
  actions.appendChild(el('button', { class: 'link', text: 'Non lo so', on: function () { if (!answered) verdict(false, null); } }));
}

function finish() {
  clear(); document.getElementById('count').textContent = '';
  var n = S.items.length;
  main.appendChild(el('div', { class: 'q', text: 'Fatto: ' + S.first + ' su ' + n + ' al primo colpo.' }));
  if (S.wrong.length) main.appendChild(el('p', {}, ['Da rivedere domani: ', el('b', { text: S.wrong.join(' · ') })]));
  setTimeout(function () {   // the last answers may still be on their way
    if (S.mastered.length) main.appendChild(el('p', {}, ['Padroneggiate oggi: ', el('b', { text: S.mastered.join(' · ') })]));
  }, 1500);
  if (S.info && S.info.inAttesa) main.appendChild(el('p', { class: 'dim', text: 'Altre ' + S.info.inAttesa + ' regole aspettano: arrivano nei prossimi giorni.' }));
  main.appendChild(el('div', { class: 'row' }, [el('button', { class: 'btn ghost', text: 'Le mie regole', on: showRules })]));
}

// ---- rules
function showRules() {
  tab('regole'); clear(); main.textContent = 'Carico…';
  call('apiRegole', [], function (list) {
    clear();
    var groups = [['In corso', 'in corso'], ['Nuove', 'nuova'], ['Padroneggiate', 'padroneggiata'], ['Le so già', 'la so già']];
    if (!list.length) main.appendChild(el('p', { class: 'dim', text: 'Ancora nessuna regola: arrivano di notte, dagli errori di quello che scrivi.' }));
    groups.forEach(function (g) {
      var items = list.filter(function (r) { return r.stato === g[1]; });
      if (!items.length) return;
      items.sort(function (a, b) { return g[1] === 'padroneggiata' ? (a.padroneggiata < b.padroneggiata ? 1 : -1) : (a.prossima < b.prossima ? -1 : 1); });
      main.appendChild(el('h2', { text: g[0] + ' (' + items.length + ')' }));
      items.forEach(function (r) {
        var info = [];
        if (r.stato === 'in corso' || r.stato === 'padroneggiata') info.push('prossima ' + fmt(r.prossima) + ' · memoria ' + (r.stabilita < 1.5 ? (r.stabilita < 1 ? 'meno di un giorno' : '1 giorno') : Math.round(r.stabilita) + ' giorni'));
        if (r.stato === 'padroneggiata') info.push('dal ' + fmt(r.padroneggiata));
        info.push('errori in chat: ' + r.errori);
        if (r.tornata) info.push('tornata ' + r.tornata + (r.tornata === 1 ? ' volta' : ' volte'));
        var box = el('div', { class: 'rule' }, [
          el('div', {}, [el('span', { class: 'chip', text: r.livello || '?' }), el('b', { text: r.nome })]),
          r.spiegazione ? el('div', { text: r.spiegazione }) : null,
          r.esempio ? el('div', { class: 'dim', text: r.esempio }) : null,
          el('div', { class: 'dim', text: info.join(' · ') })]);
        var row = el('div');
        if (r.stato === 'nuova' || r.stato === 'in corso' || r.stato === 'padroneggiata') {
          row.appendChild(el('button', { class: 'link', text: 'La so già', on: function () { call('apiStato', [r.id, 'la so già'], showRules); } }));
          row.appendChild(el('button', { class: 'link', text: 'Non era un errore', on: function () { if (confirm('Togliere per sempre questa regola?')) call('apiStato', [r.id, 'scartata'], showRules); } }));
        }
        if (r.stato !== 'nuova' && r.stato !== 'in corso') {
          row.appendChild(el('button', { class: 'link', text: r.stato === 'padroneggiata' ? 'Ripassa oggi' : 'Rimetti nel ripasso', on: function () { call('apiStato', [r.id, 'in corso'], showRules); } }));
        }
        box.appendChild(row);
        main.appendChild(box);
      });
    });
  });
}

function tab(which) {
  document.getElementById('tQuiz').className = which === 'quiz' ? 'on' : '';
  document.getElementById('tRegole').className = which === 'regole' ? 'on' : '';
  if (which === 'regole') document.getElementById('count').textContent = '';
}
document.getElementById('tQuiz').onclick = startQuiz;
document.getElementById('tRegole').onclick = showRules;
startQuiz();
</script></body></html>`;
