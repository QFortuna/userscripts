/**
 * Quiz di italiano, backend on Cloudflare Workers + D1.
 * Secrets (set by the deploy workflow): TOKEN, ELEVEN_KEY, GEMINI_KEY_FREE1, GEMINI_KEY_FREE2, GEMINI_KEY_PAID, GROQ_KEY.
 * Var GEMINI_ACTIVE (wrangler.toml): which Gemini key goes first.
 * The night preparation is done by a Claude scheduled task over HTTP (actions datiNotte, nuovi, cancellaTesti);
 * the morning session moves "nuovi" into "regole"/"domande". Gemini is used only for the Lampo voice verdict.
 */

import LESSICO_TXT from './lessico-b1.txt';
import PROG from '../../quiz/programma.json';   // the A0-B2 grammar programme shown as the map (one square per structure); also deployed with the quiz page

// Built at startup (global scope), so the per-request CPU budget is not spent on it.
const LESSICO_SET = new Set(LESSICO_TXT.split('\n').filter(Boolean));
// words of the idioms used as examples in the questions (apps#117) that the basic list lacks
'farcela mettercela avercela staffe vanvera tosta braccino lunario rimboccarsi rimboccarmi rimboccarti rimbocco rimbocchi rimbocca rimbocchiamo rimboccate rimboccano rimboccato rimboccata rimboccati fiacca incudine martello brace balzo franca asso spugna scarpetta brodo ciliegina rospo catinelle bizzeffe sgoccioli zappa'.split(' ').forEach(w => LESSICO_SET.add(w));
const TZ = 'Europe/Rome';
const W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925,
           1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
const RETENTION = 0.9, MAX_DAYS = 365, MASTER_DAYS = 30, MAX_REVIEWS = 100;   // 100 reviews/day; new cards: see newCredit() (they do not add up from day to day)
const LAMPO_PER_RULE = 6, LAMPO_DEEP = 20, LAMPO_RETIRE = 3, LAMPO_MAX = 60;
const KINDS_BY_BOX = [['scelta', 'spazio'], ['spazio', 'scelta'], ['spazio', 'correggi'], ['correggi', 'traduci', 'spazio'], ['correggi', 'traduci']];
const LANG_KEY = 'lingua_madre';
const PROG_BY_ID = Object.fromEntries(PROG.map(p => [p.i, p]));
const DIAG_PER_NIGHT = 4, DIAG_PENDING_MAX = 12;   // programme squares given a first-check rule per night, and how many unanswered ones may wait
const DEFAULT_USER = 'u1';
const VOICE_MAX_B64 = 3000000;
const RITMO_MAX_B64 = 9000000;   // about 3.5 minutes of 16 kHz mono WAV

// The reference speakers' rhythm, as in Claude Lab (IDEAL). Saved rows are marked again from their raw measures,
// so a change of reference never shows up in the statistics as progress or decline. Same rules as rhythmMarks in the userscript.
const RITMO_IDEALE = { rate: 5.84, phrase: 3.75, pause: 0.54, jumps: 0.28 };
function ritmoVoti(r) {
  if (r.sillabe === null || r.frase === null) return r;
  const I = RITMO_IDEALE, near = (x, ideal, free, cost) => Math.max(0, 100 - Math.max(0, Math.abs(Math.log(x / ideal)) - free) * cost);
  const long = near(r.frase, I.phrase, 0.2, 100);
  const velocita = near(r.sillabe, I.rate, 0.1, 200);
  const pause = r.pausa !== null ? (long + near(r.pausa, I.pause, 0.2, 100)) / 2 : r.frase > I.phrase ? long : null;
  const regolarita = r.salti !== null ? Math.max(0, 100 - Math.max(0, r.salti / I.jumps - 1.15) * 100) : null;
  const marks = [velocita, pause, regolarita].filter(v => v !== null);
  const round = v => (v === null ? null : Math.round(v));
  return { ...r, velocita: round(velocita), pause: round(pause), regolarita: round(regolarita), totale: Math.round(marks.reduce((a, b) => a + b, 0) / marks.length) };
}
const VERDICT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const RULE_COLS = ['id', 'regola', 'spiegazione', 'livello', 'tipo', 'stato', 'casella', 'prossima', 'giuste', 'sbagliate', 'errori_in_chat',
                   'ultimo_errore', 'padroneggiata_il', 'tornata', 'esempio', 'stabilita', 'difficolta', 'ultimo_ripasso'];
const Q_COLS = ['id', 'regola_id', 'tipo', 'testo', 'opzioni', 'risposte', 'suggerimento', 'spiegazione', 'usata', 'ultima'];
const NUOVI_COLS = ['data', 'regola_id', 'regola', 'spiegazione', 'livello', 'tipo', 'sbagliato', 'giusto', 'frase', 'volte', 'domande', 'lampo'];
// tab name in the old sheet -> [table, columns (without the autoincrement id)]
const TABLES = {
  Testi: ['testi', ['data', 'testo']],
  Nuovi: ['nuovi', NUOVI_COLS],
  Regole: ['regole', RULE_COLS],
  Domande: ['domande', Q_COLS],
  Storico: ['storico', ['data', 'regola_id', 'voto', 'giorni_trascorsi', 'stabilita_prima', 'stabilita_dopo', 'difficolta_dopo', 'fonte']],
  Impostazioni: ['impostazioni', ['chiave', 'valore']],
  Lampo: ['lampo', ['regola_id', 'nativo', 'italiano', 'sbagliata', 'giuste']],
  Catalogo: ['catalogo', ['id', 'unita', 'argomento', 'livello']],
};

export default {
  async fetch(req, env, ctx) {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS' };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const out = o => new Response(JSON.stringify(o), { headers: { ...cors, 'content-type': 'application/json;charset=utf-8' } });
    if (req.method !== 'POST') return out({ ok: true, service: 'quiz' });
    try {
      const d = JSON.parse(await req.text());
      if (d.azione === 'config') return out({ ok: true, data: { googleClientId: env.GOOGLE_CLIENT_ID || '' } });
      if (d.azione === 'login') return out({ ok: true, data: await login(env, d.idToken) });
      const userId = await authenticate(env, d);   // the single place where a request is tied to a user
      if (!userId) return out({ ok: false, error: 'bad secret' });
      const app = new App(env, ctx, userId);
      if (d.azione) return out({ ok: true, data: await app.api(d) });
      const text = String(d.text || '').trim().slice(0, 20000);
      if (!text) return out({ ok: true, added: 0 });
      const when = d.when ? new Date(d.when) : new Date();
      await env.DB.prepare('INSERT INTO testi (user_id, data, testo) VALUES (?, ?, ?)').bind(app.u, fmtDateTime(when), text).run();
      return out({ ok: true, added: 1 });
    } catch (err) {
      return out({ ok: false, error: String(err && err.message || err) });
    }
  },
};

// Auth. A request carries d.token, which is either
//  - the old shared secret (TOKEN) = the first user 'u1' (kept so the userscript and old setups keep working), or
//  - a personal token "v1.<userId>.<hmac>" printed by the quiz page after Google sign-in (login()).
// Returns the user id, or null. This is the only place where a request is tied to a user.
async function authenticate(env, d) {
  const t = String(d.token || '');
  if (!env.TOKEN || !t) return null;
  if (safeEq(t, env.TOKEN)) return DEFAULT_USER;
  const m = /^v1\.([A-Za-z0-9_-]{1,40})\.([A-Za-z0-9_-]{20,})$/.exec(t);
  if (m && safeEq(t, await personalToken(env, m[1]))) return m[1];
  return null;
}

async function personalToken(env, userId) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.TOKEN), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('quiz-personal-token:' + userId));
  return 'v1.' + userId + '.' + b64url(new Uint8Array(sig));
}

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - s.length % 4) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

// Google sign-in: the page sends the Google ID token (a JWT). We check its signature against Google's public keys,
// the audience (our OAuth Client ID) and expiry, then only emails in ALLOWED_EMAILS get in. The first email of the list is
// user 'u1' (the existing data); every other one gets its own id derived from the Google account id. No client secret is needed.
let jwksCache = null;
async function googleKeys() {
  if (jwksCache && jwksCache.until > Date.now()) return jwksCache.keys;
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  const j = await r.json();
  jwksCache = { keys: j.keys || [], until: Date.now() + 3600e3 };
  return jwksCache.keys;
}

async function login(env, idToken) {
  if (!env.GOOGLE_CLIENT_ID) throw new Error('Google login is not configured (GOOGLE_CLIENT_ID missing)');
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('Token Google non valido');
  const header = JSON.parse(new TextDecoder().decode(unb64url(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(unb64url(parts[1])));
  if (header.alg !== 'RS256') throw new Error('Token Google non valido');
  const jwk = (await googleKeys()).find(k => k.kid === header.kid);
  if (!jwk) throw new Error('Token Google non valido (chiave)');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const okSig = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64url(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  const now = Date.now() / 1000;
  if (!okSig || claims.aud !== env.GOOGLE_CLIENT_ID || !/^(https:\/\/)?accounts\.google\.com$/.test(claims.iss || '') || !(claims.exp > now) || !claims.sub)
    throw new Error('Token Google non valido');
  const email = String(claims.email || '').toLowerCase();
  const allowed = String(env.ALLOWED_EMAILS || '').toLowerCase().split(/[\s,;]+/).filter(Boolean);
  const idx = allowed.indexOf(email);
  if (!claims.email_verified || idx < 0) throw new Error('Questo account Google (' + email + ') non è autorizzato');
  let userId = DEFAULT_USER;
  if (idx > 0) {
    const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('quiz-user:' + claims.sub));
    userId = 'g' + Array.from(new Uint8Array(h).slice(0, 8), b => ('0' + b.toString(16)).slice(-2)).join('');
  }
  return { token: await personalToken(env, userId), email, user: userId };
}

function safeEq(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// ---------------------------------------------------------------- small helpers
const num = v => parseInt(v, 10) || 0;
const pad = n => ('000' + n).slice(-4);
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const parse = (s, d) => { try { const v = JSON.parse(s); return v === null || v === undefined ? d : v; } catch (e) { return d; } };
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function fmtDate(d) { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
function fmtDateTime(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(d).map(x => [x.type, x.value]));
  return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute;
}
const today = () => fmtDate(new Date());
function addDays(day, n) { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function daysBetween(a, b) { return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000); }
const maxId = (rows, prefix) => rows.reduce((m, r) => { const n = parseInt(String(r.id).replace(prefix, ''), 10); return n > m ? n : m; }, 0);
const str = v => (v === null || v === undefined) ? '' : String(v);

class App {
  // Multi-user ready: every user-owned table has a user_id. For now there is a single user.
  constructor(env, ctx, userId) { this.env = env; this.ctx = ctx; this.db = env.DB; this.u = userId || DEFAULT_USER; }

  async all(sql, ...b) { return (await this.db.prepare(sql).bind(...b).all()).results; }
  async batch(stmts) { for (let i = 0; i < stmts.length; i += 50) await this.db.batch(stmts.slice(i, i + 50)); }
  putRule(r) {
    return this.db.prepare('INSERT OR REPLACE INTO regole (user_id,' + RULE_COLS.join(',') + ') VALUES (?,' + RULE_COLS.map(() => '?').join(',') + ')').bind(this.u, ...RULE_COLS.map(c => str(r[c])));
  }
  putQuestion(q) {
    return this.db.prepare('INSERT OR REPLACE INTO domande (user_id,' + Q_COLS.join(',') + ') VALUES (?,' + Q_COLS.map(() => '?').join(',') + ')').bind(this.u, ...Q_COLS.map(c => str(q[c])));
  }
  async setting(key) { const r = await this.all('SELECT valore FROM impostazioni WHERE user_id = ? AND chiave = ?', this.u, key); return r.length ? str(r[0].valore) : ''; }
  // new cards available: every «nuove_ogni» night runs the count goes back to «nuove_quante» (both chosen in the settings, default 1 and 1).
  // As in Anki, the ones not studied do not add up. A call within 30 minutes is a retry of the same run.
  async newCredit() { const v = await this.setting('nuove_credito'), max = (await this.newPlan()).quante; return Math.min(v === '' ? 1 : num(v), max); }
  async nightCredit() {
    if (Date.now() - (Number(await this.setting('notte_ts')) || 0) < 30 * 60000) return;
    await this.setSetting('notte_ts', Date.now());
    const p = await this.newPlan(), n = num(await this.setting('nuove_notti')) + 1;
    await this.setSetting('nuove_notti', n >= p.ogni ? 0 : n);
    if (n >= p.ogni) await this.setSetting('nuove_credito', p.quante);
  }

  async newPlan() {
    const q = await this.setting('nuove_quante'), o = await this.setting('nuove_ogni');
    return { quante: q === '' ? 1 : num(q), ogni: Math.max(1, num(o) || 1) };
  }

  async setSetting(key, value) {
    const v = String(value).replace(/[\r\n]+/g, ' ').trim().slice(0, 60);
    await this.db.prepare('INSERT OR REPLACE INTO impostazioni (user_id, chiave, valore) VALUES (?, ?, ?)').bind(this.u, key, v).run();
  }

  async api(d) {
    switch (d.azione) {
      case 'sessione': await this.importa(); return this.sessione();
      case 'rispondi': return this.rispondi(d.r || {});
      case 'regole': return this.regole();
      case 'stato': return this.stato(String(d.id || ''), String(d.stato || ''));
      case 'scartaDomanda': await this.db.prepare('DELETE FROM domande WHERE user_id = ? AND id = ?').bind(this.u, String(d.id || '')).run(); return true;
      case 'lampo': return this.lampo(Array.isArray(d.regole) ? d.regole.map(String) : []);
      case 'lampoVoto': return this.lampoVoto(Number(d.riga), String(d.n || ''), d.ok === true);
      case 'quizVoce': {   // the word said for the blank of a quiz question: transcript only, the page compares it with the answers
        const audio = String(d.audio || '');
        if (!audio || audio.length > VOICE_MAX_B64) throw new Error('Audio mancante o troppo lungo.');
        return { trascrizione: String(await this.transcribe(audio, String(d.mime || 'audio/wav')) || '').trim() };
      }
      case 'lampoVoce': return this.lampoVoce(Number(d.riga), String(d.n || ''), String(d.audio || ''), String(d.mime || 'audio/wav'));
      case 'lampoSalva': {   // the day's Lampo run, so another browser can resume it
        const v = JSON.stringify(d.corsa || null).slice(0, 200000);
        await this.db.prepare('INSERT OR REPLACE INTO impostazioni (user_id, chiave, valore) VALUES (?, ?, ?)').bind(this.u, 'lampo_corsa', v).run();
        return true;
      }
      case 'quizSalva': {   // the day's Quiz run (position in the session), so another device can resume it
        const v = JSON.stringify(d.corsa || null).slice(0, 400000);
        await this.db.prepare('INSERT OR REPLACE INTO impostazioni (user_id, chiave, valore) VALUES (?, ?, ?)').bind(this.u, 'quiz_corsa', v).run();
        return true;
      }
      case 'quizLeggi': {   // «notte» = last night run: a run saved before it is stale, the page takes a fresh one with the new card
        let c = null; try { c = JSON.parse((await this.setting('quiz_corsa')) || 'null'); } catch (e) {}
        return Object.assign(c || { ts: 0 }, { notte: Number(await this.setting('notte_ts')) || 0 });
      }
      case 'lampoLeggi': { const v = await this.setting('lampo_corsa'); try { return JSON.parse(v || 'null'); } catch (e) { return null; } }
      case 'impostazioni':
        if (d.lingua !== undefined && d.lingua !== null) await this.setSetting(LANG_KEY, d.lingua);
        for (const [k, max] of [['quante', 10], ['ogni', 30]]) if (d[k] !== undefined && d[k] !== null) await this.setSetting('nuove_' + k, Math.min(max, Math.max(0, parseInt(d[k], 10) || 0)));
        return { lingua: await this.setting(LANG_KEY), ...(await this.newPlan()), disponibili: await this.newCredit() };
      case 'labLog': {   // diagnostics from the userscript (call watcher): kept as one setting, newest at the end, last ~12000 chars
        const cur = await this.setting('lab_log');
        const add = (Array.isArray(d.lines) ? d.lines : []).map(x => String(x).slice(0, 300)).join('\n');
        const v = (cur + '\n' + add).slice(-12000);
        await this.db.prepare('INSERT OR REPLACE INTO impostazioni (user_id, chiave, valore) VALUES (?, ?, ?)').bind(this.u, 'lab_log', v).run();
        return true;
      }
      case 'ritmo': return this.ritmo(str(d.audio));   // Claude Lab: what was said and when, to score the rhythm
      case 'ritmoSalva': return this.ritmoSalva(d.r || {});
      case 'ritmoStat': return (await this.all('SELECT data, totale, velocita, pause, regolarita, sillabe, frase, pausa, salti, secondi FROM ritmo WHERE user_id = ? AND data >= ? ORDER BY data', this.u, addDays(today(), -62))).map(ritmoVoti);
      case 'leggiLabLog': return (await this.setting('lab_log')).split('\n');   // read-only
      // --- admin ---
      case 'datiNotte': await this.nightCredit(); return this.nightData();
      case 'testi': return this.all('SELECT * FROM testi WHERE user_id = ? ORDER BY id', this.u);
      case 'nuovi': return this.addNuovi(Array.isArray(d.righe) ? d.righe : []);
      case 'diagnosi': return this.diagnosi(Array.isArray(d.righe) ? d.righe : []);
      case 'programmaStato': return this.programmaDaFare();   // read-only: how many squares are still white, what the next night would take
      case 'schemi': return this.schemi();   // schemes written by the night task: {normalised rule name: spec}
      case 'cancellaTesti': await this.db.prepare('DELETE FROM testi WHERE user_id = ? AND id <= ?').bind(this.u, Number(d.fino) || 0).run(); return true;
      case 'controllaLessico': return this.vocabReport();
      case 'leggiNuovi': return this.all('SELECT * FROM nuovi WHERE user_id = ? ORDER BY id', this.u);   // read-only, for checking the night output
      case 'elenca': return this.all('SELECT id, regola, livello, tipo, stato, giuste, sbagliate, errori_in_chat, esempio, spiegazione FROM regole WHERE user_id = ? ORDER BY errori_in_chat DESC, sbagliate DESC', this.u);   // read-only list of the rules
      case 'posLog': {   // position of the right option as shown (pos), as stored (orig), and whether it is the longest one
        const n = Number(d.n) | 0, pos = Number(d.pos) | 0, orig = Number(d.orig) | 0;
        if (n < 2 || n > 8 || pos < 0 || pos >= n || orig < 0 || orig >= n) return false;
        await this.db.prepare('INSERT INTO pos_log (user_id, data, domanda_id, n, pos, orig, lunga) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(this.u, new Date().toISOString().slice(0, 10), String(d.id || ''), n, pos, orig, d.lunga ? 1 : 0).run();
        return true;
      }
      case 'posStat': {   // read-only: how often the right option lands in each position
        const by = (col) => this.all('SELECT n, ' + col + ' AS p, COUNT(*) c FROM pos_log WHERE user_id = ? GROUP BY n, ' + col + ' ORDER BY n, ' + col, this.u);
        const tot = (await this.all('SELECT n, COUNT(*) c, SUM(lunga) lunga FROM pos_log WHERE user_id = ? GROUP BY n', this.u));
        return { mostrate: await by('pos'), salvate: await by('orig'), totali: tot };
      }
      case 'oggi': {   // read-only: today's reviews by source + the saved Quiz/Lampo runs
        const day = today();
        const st = await this.all('SELECT fonte, voto, COUNT(*) n FROM storico WHERE user_id = ? AND data = ? GROUP BY fonte, voto', this.u, day);
        const ult = await this.all('SELECT data, fonte, COUNT(*) n FROM storico WHERE user_id = ? GROUP BY data, fonte ORDER BY data DESC LIMIT 8', this.u);
        const cut = o => { try { const j = JSON.parse(o || 'null'); return j && { day: j.day, done: j.done, i: j.i, tot: j.items ? j.items.length : (j.list ? j.list.length : undefined), ts: j.ts }; } catch (e) { return 'unreadable'; } };
        return { day, storicoOggi: st, ultimiGiorni: ult, quiz_corsa: cut(await this.setting('quiz_corsa')), lampo_corsa: cut(await this.setting('lampo_corsa')) };
      }
      case 'cercaDomande': { const t = str(d.testo).toLowerCase(); return (await this.all('SELECT id, regola_id, tipo, testo, opzioni, risposte, usata, ultima FROM domande WHERE user_id = ?', this.u)).filter(q => str(q.testo).toLowerCase().includes(t)); }   // read-only: find questions by text
      case 'verificaRisposta': return this.verificaRisposta(str(d.domanda), str(d.risposta));
      case 'togliRisposta': {   // remove one accepted answer from a question (undo of a wrong "Ho ragione io")
        const q = (await this.all('SELECT * FROM domande WHERE user_id = ? AND id = ?', this.u, str(d.domanda)))[0];
        if (!q) throw new Error('domanda non trovata');
        const add = str(d.risposta).trim();
        if (q.tipo === 'scelta') { const o = parse(q.opzioni, []); o.forEach(x => { if (x.t === add) x.ok = false; }); q.opzioni = JSON.stringify(o); }
        else q.risposte = JSON.stringify(parse(q.risposte, []).filter(x => x !== add));
        await this.putQuestion(q).run();
        return { opzioni: q.opzioni, risposte: q.risposte };
      }
      case 'conta': {
        const o = {};
        for (const [tab, [t]] of Object.entries(TABLES)) o[tab] = (await this.all('SELECT COUNT(*) n FROM ' + t + (t === 'catalogo' ? '' : ' WHERE user_id = ?'), ...(t === 'catalogo' ? [] : [this.u])))[0].n;
        return o;
      }
      default: throw new Error('unknown action: ' + d.azione);
    }
  }

  // Words allowed in the Italian of questions and Lampo sentences: De Mauro, Nuovo vocabolario di base 2016 (github.com/pettarin/nvdb) + inflected forms (simplemma), worker/src/lessico-b1.txt.
  // Skipped: capitalised words (names), wrong options (they may hold wrong forms), and the question built on the learner's own sentence.
  vocabCheck(righe) {
    const ok = LESSICO_SET, bad = [];
    const scan = (txt, where) => {
      for (const m of String(txt || '').matchAll(/[A-Za-zÀ-ÿ]+/g)) {
        const w = m[0];
        const t = String(txt), nx = t[m.index + w.length] || '', pv = t[m.index - 1] || '';
        if (/['’_]/.test(nx) || pv === '_') continue;   // elision (dell', l') or glued to a gap (ne___)   // elision: dell', l', un', c'...
        if (w.length < 4 || w[0] !== w[0].toLowerCase() || ok.has(w.toLowerCase())) continue;   // 1-3 letters: function words or gap fragments (ne___ -> llo)
        bad.push(where + ': ' + w);
      }
    };
    const parse = v => { if (Array.isArray(v)) return v; try { return JSON.parse(v || '[]'); } catch (e) { return []; } };
    righe.forEach((r, i) => {
      const frase = str(r.frase).trim().toLowerCase();
      parse(r.domande).forEach((q, j) => {
        if (frase && str(q.testo).toLowerCase().includes(frase)) return;
        const where = 'riga ' + i + ' domanda ' + j;
        scan(q.testo, where);
        (q.opzioni || []).filter(o => o && o.ok).forEach(o => scan(o.t, where));
        (q.risposte || []).forEach(a => scan(a, where));
      });
      parse(r.lampo).forEach((l, j) => (l.it || []).forEach(a => scan(a, 'riga ' + i + ' lampo ' + j)));
    });
    return bad;
  }

  // Read-only: runs the vocabulary check over the questions and Lampo sentences already stored.
  async vocabReport() {
    const qs = await this.all('SELECT id, testo, opzioni, risposte FROM domande WHERE user_id = ?', this.u);
    const lp = await this.all('SELECT id, italiano FROM lampo WHERE user_id = ?', this.u);
    const pj = v => { try { const x = JSON.parse(v || '[]'); return Array.isArray(x) ? x : [x]; } catch (e) { return v ? [String(v)] : []; } };
    const dom = qs.map(q => ({ testo: q.testo, opzioni: pj(q.opzioni), risposte: pj(q.risposte) }));
    const lam = lp.map(l => ({ it: pj(l.italiano).map(String) }));
    const per = (arr, key) => arr.map((x, i) => ({ i, bad: this.vocabCheck([key === 'd' ? { domande: [x] } : { lampo: [x] }]) })).filter(r => r.bad.length);
    const bd = per(dom, 'd'), bl = per(lam, 'l');
    const count = {};
    [...bd, ...bl].forEach(r => r.bad.forEach(b => { const w = b.split(': ')[1].toLowerCase(); count[w] = (count[w] || 0) + 1; }));
    const top = Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, 80).map(([w, n]) => w + ' ' + n);
    return { domande: dom.length, domande_fuori: bd.length, lampo: lam.length, lampo_fuori: bl.length, parole_fuori_distinte: Object.keys(count).length, top,
             esempi: bd.slice(0, 6).map(r => qs[r.i].testo + '  <- ' + r.bad.join(',').replace(/riga 0 domanda 0: /g, '')) };
  }

  async addNuovi(righe) {
    const bad = this.vocabCheck(righe);
    if (bad.length) throw new Error('Parole fuori dalla lista B1, niente è stato salvato. Riscrivi le frasi con parole della lista e rimanda tutto: ' + bad.slice(0, 40).join('; '));
    const sql = 'INSERT INTO nuovi (user_id,' + NUOVI_COLS.join(',') + ') VALUES (?,' + NUOVI_COLS.map(() => '?').join(',') + ')';
    const specs = [];
    for (const r of righe) {
      if (r.schema === undefined || r.schema === null || r.schema === '') continue;
      const sp = this.checkSchema(typeof r.schema === 'string' ? parse(r.schema, null) : r.schema);
      if (!sp.ok) throw new Error('Schema non valido per «' + str(r.regola) + '», niente è stato salvato: ' + sp.error);
      specs.push(this.db.prepare('INSERT OR REPLACE INTO impostazioni (user_id, chiave, valore) VALUES (?, ?, ?)').bind(this.u, 'schema:' + norm(r.regola), JSON.stringify(sp.spec)));
    }
    await this.batch(righe.map(r => this.db.prepare(sql).bind(this.u, ...NUOVI_COLS.map(c => str(typeof r[c] === 'object' && r[c] !== null ? JSON.stringify(r[c]) : r[c])))).concat(specs));
    return righe.length;
  }

  // Scheme of a rule, drawn by the quiz page: {t: title, r: the rule in one sentence, g: 1-3 right examples, s: 1-3 wrong ones, x: optional note}.
  checkSchema(sp) {
    if (!sp || typeof sp !== 'object' || Array.isArray(sp)) return { ok: false, error: 'deve essere un oggetto {t, g, s, ...}' };
    const clean = v => str(v).replace(/[ \t\r]+/g, ' ').trim();
    const one = (v, max) => { const x = clean(v); return x && x.length <= max ? x : null; };
    const many = k => Array.isArray(sp[k]) && sp[k].length >= 1 && sp[k].length <= 3 ? sp[k].map(x => clean(x)).filter(x => x && x.length <= 45) : null;
    const branch = (k, label) => {   // {h: heading, t: up to 2 lines of text}
      const v = sp[k];
      if (!v || typeof v !== 'object') return label + ' (' + k + ') manca: deve essere {h, t}';
      const h = one(v.h, 30), t = str(v.t).split('\n').map(clean).filter(Boolean).slice(0, 3).join('\n');
      if (!h) return k + '.h manca o supera 30 caratteri';
      if (!t || t.length > 90) return k + '.t manca o supera 90 caratteri';
      return { h, t };
    };
    const kind = sp.k === undefined || sp.k === '' || sp.k === 'std' ? 'std' : sp.k;
    if (['std', 'scelta', 'due'].indexOf(kind) < 0) return { ok: false, error: 'k deve essere std, scelta o due' };
    const t = one(sp.t, 40), g = many('g'), s = many('s'), x = sp.x ? one(sp.x, 160) : '';
    if (!t) return { ok: false, error: 't (titolo) manca o supera 40 caratteri' };
    if (!g || g.length !== sp.g.length) return { ok: false, error: 'g: da 1 a 3 esempi giusti, ognuno al massimo 45 caratteri' };
    if (!s || s.length !== sp.s.length) return { ok: false, error: 's: da 1 a 3 esempi sbagliati, ognuno al massimo 45 caratteri' };
    if (x === null) return { ok: false, error: 'x supera 160 caratteri' };
    const out = { t };
    if (kind === 'std') {
      const r = one(sp.r, 200);
      if (!r) return { ok: false, error: 'r (la regola in una frase) manca o supera 200 caratteri' };
      out.r = r;
    } else {
      out.k = kind;
      if (kind === 'scelta') {
        const q = one(sp.q, 90);
        if (!q) return { ok: false, error: 'q (la domanda del rombo) manca o supera 90 caratteri' };
        out.q = q;
      }
      const a = branch('a', 'primo ramo'), b = branch('b', 'secondo ramo');
      if (typeof a === 'string') return { ok: false, error: a };
      if (typeof b === 'string') return { ok: false, error: b };
      out.a = a; out.b = b;
      if (kind === 'scelta') { out.la = one(sp.la, 8) || 'Sì'; out.lb = one(sp.lb, 8) || 'No'; }
    }
    if (kind !== 'scelta' && sp.q) {   // optional purple question above a plain or two-box scheme
      const q = one(sp.q, 90);
      if (q) { out.q = q; if (kind === 'due') { out.la = one(sp.la, 8) || 'Sì'; out.lb = one(sp.lb, 8) || 'No'; } }
    }
    out.g = g; out.s = s;
    if (x) out.x = x;
    return { ok: true, spec: out };
  }
  async schemi() {
    const o = {};
    for (const row of await this.all("SELECT chiave, valore FROM impostazioni WHERE user_id = ? AND chiave LIKE 'schema:%'", this.u)) { const v = parse(row.valore, null); if (v) o[row.chiave.slice(7)] = v; }
    return o;
  }

  // ---------------------------------------------------------------- import: "nuovi" -> "regole" + "domande" + "lampo"
  async importa() {
    const items = await this.all('SELECT * FROM nuovi WHERE user_id = ? ORDER BY id', this.u);
    if (!items.length) return;
    const rules = await this.all('SELECT * FROM regole WHERE user_id = ?', this.u), questions = await this.all('SELECT id FROM domande WHERE user_id = ?', this.u);
    const day0 = today();
    let nextR = maxId(rules, 'R'), nextQ = maxId(questions, 'D');
    const touched = new Set(), stmts = [];
    const reviewLog = [];

    for (const it of items) {
      if (!str(it.regola).trim() && !str(it.regola_id).trim()) continue;
      const extraOnly = str(it.volte).trim() === '0';
      const times = Math.max(1, parseInt(it.volte, 10) || 1);
      const day = str(it.data).slice(0, 10) || day0;
      const example = it.sbagliato ? '«' + it.sbagliato + '» → «' + it.giusto + '»' + (it.frase ? ' (' + it.frase + ')' : '') : '';
      let rule = rules.find(x => x.id && x.id === str(it.regola_id).trim()) || rules.find(x => norm(x.regola) === norm(it.regola));
      const tm = /^(.*?)\s*@\s*(P\d{3})$/.exec(str(it.tipo).trim());   // "grammatica@P015": the night task files the rule under a square of the programme map
      const tipoRule = tm ? tm[1] : str(it.tipo).trim(), progId = tm && PROG_BY_ID[tm[2]] ? tm[2] : '';
      if (rule && extraOnly) {
        // nothing to change in the rule
      } else if (rule) {
        rule.errori_in_chat = num(rule.errori_in_chat) + times;
        rule.ultimo_errore = day;
        if (example) rule.esempio = example;
        if (rule.stato !== 'scartata') {
          if (rule.stato === 'padroneggiata' || rule.stato === 'la so già') rule.tornata = num(rule.tornata) + 1;
          if (parseFloat(rule.stabilita)) reviewLog.push(this.review(rule, 1, day, 'chat'));
          if (rule.stato !== 'nuova') rule.stato = 'in corso';
          rule.casella = 0;
          rule.prossima = day0;
        }
        touched.add(rule.id);
      } else {
        rule = { id: 'R' + pad(++nextR), regola: str(it.regola).trim(), spiegazione: str(it.spiegazione).trim(), livello: str(it.livello).trim().toUpperCase(),
                 tipo: tipoRule, stato: 'nuova', casella: 0, prossima: day0, giuste: 0, sbagliate: 0, tornata: 0, errori_in_chat: times,
                 ultimo_errore: day, esempio: example, padroneggiata_il: '', stabilita: '', difficolta: '', ultimo_ripasso: '' };
        rules.push(rule);
        touched.add(rule.id);
      }
      if (progId && rule.id) stmts.push(this.db.prepare("INSERT OR IGNORE INTO programma_link (user_id, regola_id, programma_id, diagnosi) VALUES (?,?,?,'')").bind(this.u, rule.id, progId));
      for (const dq of (Array.isArray(parse(it.domande, [])) ? parse(it.domande, []) : [])) {
        const q = cleanQuestion(dq);
        if (!q) continue;
        stmts.push(this.putQuestion({ id: 'D' + pad(++nextQ), regola_id: rule.id, tipo: q.tipo, testo: q.testo, opzioni: JSON.stringify(q.opzioni || []),
          risposte: JSON.stringify(q.risposte || []), suggerimento: q.suggerimento || '', spiegazione: q.spiegazione || '', usata: 0, ultima: '' }));
      }
      for (const f of (Array.isArray(parse(it.lampo, [])) ? parse(it.lampo, []) : [])) {
        if (!f || typeof f !== 'object') continue;
        const nativo = str(f.n || f.nativo).trim();
        const ita = (Array.isArray(f.it) ? f.it : [f.it]).map(x => str(x).trim()).filter(Boolean);
        if (nativo && ita.length) stmts.push(this.db.prepare('INSERT INTO lampo (user_id, regola_id, nativo, italiano, sbagliata, giuste) VALUES (?,?,?,?,?,?)').bind(this.u, rule.id, nativo, JSON.stringify(ita), '', ''));
      }
    }
    for (const r of rules) if (touched.has(r.id)) stmts.push(this.putRule(r));
    stmts.push(...reviewLog.filter(Boolean));
    const maxNuovi = Math.max(...items.map(i => i.id));
    stmts.push(this.db.prepare('DELETE FROM nuovi WHERE user_id = ? AND id <= ?').bind(this.u, maxNuovi));   // only the rows read
    await this.batch(stmts);
  }

  // ---------------------------------------------------------------- state changes
  async stato(id, stato) {
    if (['la so già', 'scartata', 'in corso'].indexOf(stato) < 0) throw new Error('bad state');
    const row = (await this.all('SELECT * FROM regole WHERE user_id = ? AND id = ?', this.u, id))[0];
    if (!row) return false;
    if (stato !== 'in corso') row.stato = stato;
    if (stato === 'in corso') {
      if (row.stato !== 'padroneggiata') { row.stato = 'in corso'; row.casella = 0; }
      row.prossima = today();
    } else row.prossima = '';
    await this.putRule(row).run();
    return true;
  }

  // ---------------------------------------------------------------- today's session
  async sessione() {
    const rules = await this.all('SELECT * FROM regole WHERE user_id = ?', this.u), questions = await this.all('SELECT * FROM domande WHERE user_id = ?', this.u);
    const day = today();
    const byRule = {};
    questions.forEach(q => { (byRule[q.regola_id] = byRule[q.regola_id] || []).push(q); });
    const active = r => ['in corso', 'nuova', 'padroneggiata'].includes(r.stato);
    const due = rules.filter(r => active(r) && r.prossima && r.prossima <= day && (byRule[r.id] || []).length);
    const rank = r => { const i = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].indexOf(str(r.livello).trim().toUpperCase()); return i < 0 ? 6 : i; };
    const isNew = r => r.stato === 'nuova';
    const ordered = due.slice().sort((a, b) => (rank(a) - rank(b)) || ((isNew(a) ? 1 : 0) - (isNew(b) ? 1 : 0))
      || (isNew(a) ? num(b.errori_in_chat) - num(a.errori_in_chat) : (a.prossima < b.prossima ? -1 : 1)));
    // the daily limits count what was already answered today (first reviews = new cards), not just this session
    const done = await this.all("SELECT stabilita_prima sp, COUNT(*) n FROM storico WHERE user_id = ? AND data = ? AND fonte = 'quiz' GROUP BY (stabilita_prima = '')", this.u, day);
    let newCount = 0, revCount = 0;
    done.forEach(x => { if (str(x.sp) === '') newCount += x.n; else revCount += x.n; });
    const newDone = newCount, revDone = revCount;
    let credit = await this.newCredit();
    const chosen = ordered.filter(r => isNew(r) ? credit-- > 0 : revCount++ < MAX_REVIEWS);
    const items = chosen.map(r => {
      const box = Math.min(num(r.casella), KINDS_BY_BOX.length - 1);
      const all = byRule[r.id];
      const pick = (list, not) => {
        const c = list.filter(q => q !== not);
        if (!c.length) return null;
        c.sort((a, b) => (num(a.usata) - num(b.usata)) || (str(a.ultima) < str(b.ultima) ? -1 : str(a.ultima) > str(b.ultima) ? 1 : Math.random() - 0.5));
        return c[0];
      };
      let main = null;
      KINDS_BY_BOX[box].some(kind => (main = pick(all.filter(q => q.tipo === kind))));
      main = main || pick(all);
      const alt = pick(all, main);
      return { regola: ruleOut(r), domanda: questionOut(main), riserva: alt ? questionOut(alt) : null };
    });
    shuffle(items);
    const later = rules.filter(r => active(r) && r.prossima > day).map(r => r.prossima).sort();
    return { items, prossima: later[0] || '', quante: later.filter(d => d === later[0]).length, inAttesa: due.length - chosen.length, nuoveFatte: newDone, ripassiFatti: revDone };
  }

  async rispondi(r) {
    const rule = (await this.all('SELECT * FROM regole WHERE user_id = ? AND id = ?', this.u, str(r.regola)))[0];
    if (!rule) return null;
    const q = (await this.all('SELECT * FROM domande WHERE user_id = ? AND id = ?', this.u, str(r.domanda)))[0];
    const day = today();
    if (r.soloAggiungi) { if (q) { addAnswer(q, r.aggiungi); await this.putQuestion(q).run(); } return ruleOut(rule); }
    if (!rule.prossima || rule.prossima > day) return ruleOut(rule);   // already answered today
    const grade = [1, 2, 3, 4].indexOf(r.voto) >= 0 ? r.voto : (r.giusta ? 3 : 1);
    // first check of a programme square: a right first answer means he already knows it (mastered at once, next look in MASTER_DAYS days); a wrong one starts the normal learning
    const lk = (await this.all('SELECT diagnosi FROM programma_link WHERE user_id = ? AND regola_id = ?', this.u, rule.id))[0];
    const firstCheck = !!lk && str(lk.diagnosi) === '1' && !num(rule.giuste) && !num(rule.sbagliate);
    if (grade > 1) { rule.giuste = num(rule.giuste) + 1; rule.casella = num(rule.casella) + 1; }
    else { rule.sbagliate = num(rule.sbagliate) + 1; rule.casella = 0; }
    const stmts = [];
    if (!str(rule.stabilita)) await this.setSetting('nuove_credito', Math.max(0, (await this.newCredit()) - 1));   // first answer to a new card uses one
    const log = this.review(rule, grade, day, 'quiz');
    if (firstCheck && grade >= 3) { rule.stabilita = String(Math.max(parseFloat(rule.stabilita) || 0, MASTER_DAYS)); rule._days = MASTER_DAYS; }
    if (firstCheck) stmts.push(this.db.prepare("UPDATE programma_link SET diagnosi = '' WHERE user_id = ? AND regola_id = ?").bind(this.u, rule.id));
    const days = rule._days; delete rule._days;
    rule.prossima = addDays(day, days);
    if (parseFloat(rule.stabilita) >= MASTER_DAYS) {
      if (rule.stato !== 'padroneggiata') { rule.stato = 'padroneggiata'; rule.padroneggiata_il = day; }
    } else {
      if (rule.stato === 'padroneggiata') rule.tornata = num(rule.tornata) + 1;
      rule.stato = 'in corso';
    }
    stmts.push(this.putRule(rule), log);
    if (q) { q.usata = num(q.usata) + 1; q.ultima = day; addAnswer(q, r.aggiungi); stmts.push(this.putQuestion(q)); }
    await this.batch(stmts);
    return ruleOut(rule);
  }

  // FSRS-5: one review of a rule on `day` with grade g (1-4). Updates the rule in place, returns the statement that logs it;
  // the days to the next review go in rule._days.
  review(rule, g, day, source) {
    const DECAY = -0.5, FACTOR = 19 / 81;
    const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
    const d0f = gr => clamp(W[4] - Math.exp(W[5] * (gr - 1)) + 1, 1, 10);
    const s0 = parseFloat(rule.stabilita), d0 = parseFloat(rule.difficolta);
    let s, d, t = 0;
    if (!(s0 > 0) || !(d0 > 0)) { s = W[g - 1]; d = d0f(g); }
    else {
      t = Math.max(0, daysBetween(rule.ultimo_ripasso || day, day));
      const r = Math.pow(1 + FACTOR * t / s0, DECAY);
      if (g === 1) s = Math.min(s0, W[11] * Math.pow(d0, -W[12]) * (Math.pow(s0 + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r)));
      else if (t === 0) s = s0 * Math.exp(W[17] * (g - 3 + W[18]));
      else s = s0 * (1 + Math.exp(W[8]) * (11 - d0) * Math.pow(s0, -W[9]) * (Math.exp(W[10] * (1 - r)) - 1) * (g === 2 ? W[15] : 1) * (g === 4 ? W[16] : 1));
      const dd = d0 - W[6] * (g - 3) * (10 - d0) / 9;
      d = clamp(W[7] * d0f(4) + (1 - W[7]) * dd, 1, 10);
    }
    s = Math.max(0.1, s);
    rule.stabilita = s.toFixed(2);
    rule.difficolta = d.toFixed(2);
    rule.ultimo_ripasso = day;
    rule._days = clamp(Math.round(s / FACTOR * (Math.pow(RETENTION, 1 / DECAY) - 1)), 1, MAX_DAYS);
    return this.db.prepare('INSERT INTO storico (user_id, data, regola_id, voto, giorni_trascorsi, stabilita_prima, stabilita_dopo, difficolta_dopo, fonte) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(this.u, day, rule.id, String(g), String(t), s0 > 0 ? String(s0) : '', rule.stabilita, rule.difficolta, source);
  }

  async regole() {
    const rules = (await this.all('SELECT * FROM regole WHERE user_id = ?', this.u)).filter(r => r.stato !== 'scartata');
    const lampo = {};
    (await this.all('SELECT regola_id, giuste FROM lampo WHERE user_id = ?', this.u)).forEach(l => { if (num(l.giuste) < LAMPO_RETIRE) lampo[l.regola_id] = (lampo[l.regola_id] || 0) + 1; });
    const link = {};
    (await this.links()).forEach(l => { link[l.regola_id] = l.programma_id; });
    return rules.map(r => { const o = ruleOut(r); o.lampo = lampo[r.id] || 0; o.programma = link[r.id] || ''; return o; });
  }

  // ---------------------------------------------------------------- Lampo
  async lampo(ids) {
    const rules = await this.all('SELECT * FROM regole WHERE user_id = ?', this.u);
    const byId = {};
    rules.forEach(r => { byId[r.id] = r; });
    const live = id => ['scartata', 'la so già'].indexOf(str(byId[id].stato)) < 0;
    const groups = {};
    (await this.all('SELECT * FROM lampo WHERE user_id = ? ORDER BY id', this.u)).forEach(l => {
      const id = str(l.regola_id);
      let it = parse(l.italiano, null);
      if (!Array.isArray(it)) it = [str(l.italiano)];
      if (!byId[id] || !str(l.nativo).trim() || !it.length || num(l.giuste) >= LAMPO_RETIRE) return;
      (groups[id] = groups[id] || []).push({ riga: l.id, n: str(l.nativo), it, sbagliata: !!str(l.sbagliata).trim() });
    });
    let pick = ids.filter(id => groups[id]);
    if (!pick.length) pick = Object.keys(groups).filter(id => ['nuova', 'in corso'].indexOf(byId[id].stato) >= 0);
    const rank = id => { const i = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].indexOf(str(byId[id].livello).trim().toUpperCase()); return i < 0 ? 6 : i; };
    const deep = ids.length === 1 && pick.length === 1;
    const item = (id, f) => ({ regola: { id, nome: byId[id].regola }, riga: f.riga, n: f.n, it: f.it });
    const out = [], asked = {};
    pick.forEach(id => { asked[id] = 1; });
    if (!deep) pick = pick.concat(Object.keys(groups).filter(id => !asked[id] && live(id) && groups[id].some(f => f.sbagliata)));
    pick.sort((a, b) => rank(a) - rank(b));
    pick.forEach(id => {
      const g = groups[id];
      shuffle(g);
      g.sort((a, b) => b.sbagliata - a.sbagliata);
      const missed = g.filter(f => f.sbagliata).length;
      const list = deep ? g.slice(0, Math.max(LAMPO_DEEP, missed)) : asked[id] ? g.slice(0, Math.max(LAMPO_PER_RULE, missed)) : g.slice(0, missed);
      list.forEach(f => { if (deep || out.length < LAMPO_MAX) out.push(item(id, f)); });
    });
    return { items: out };
  }

  async lampoVoto(riga, n, ok) {
    const row = (await this.all('SELECT * FROM lampo WHERE user_id = ? AND id = ?', this.u, riga))[0];
    if (!row || str(row.nativo) !== n) return { ok: false };
    const giuste = num(row.giuste);
    await this.db.prepare('UPDATE lampo SET sbagliata = ?, giuste = ? WHERE user_id = ? AND id = ?').bind(ok ? '' : '1', String(ok ? giuste + 1 : 0), this.u, riga).run();
    return { ok: true };
  }

  // ---------------------------------------------------------------- Lampo voice check
  geminiKeys() {
    const e = this.env, active = String(e.GEMINI_ACTIVE || 'FREE1').toUpperCase();
    const order = [active].concat(['FREE1', 'FREE2'].filter(x => x !== active));
    return order.map(n => ({ name: n, key: e['GEMINI_KEY_' + n] })).filter(k => k.key);
  }

  // models: tried in order; for each model every key (active first). Moves on for 404/429/5xx.
  async gemini(parts, schema, models, extra, timeoutMs) {
    const keys = this.geminiKeys();
    if (!keys.length) throw new Error('Nessuna chiave Gemini impostata.');
    let last = '';
    for (const model of models) {
      for (const k of keys) {
        let res, txt;
        try {
          res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': k.key }, signal: AbortSignal.timeout(timeoutMs || 60000),
            body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: Object.assign({ temperature: 0, responseMimeType: 'application/json', responseSchema: schema }, extra || {}) }),
          });
          txt = await res.text();
        } catch (e) { last = model + '/' + k.name + ' timeout'; break; }   // too slow: next model, not the other key
        if (res.status === 200) {
          const j = JSON.parse(txt);
          const t = j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts;
          if (!t || !t.length) { last = 'risposta vuota'; continue; }
          return { data: JSON.parse(t.map(p => p.text || '').join('')), model, key: k.name };
        }
        last = model + '/' + k.name + ' ' + res.status + ' ' + txt.slice(0, 120);
        if ([404, 429, 500, 503, 504, 524].indexOf(res.status) < 0) throw new Error('Gemini ' + last);
      }
    }
    throw new Error('Gemini: ' + last);
  }

  // Whisper on Groq: every word with its time. It invents phrases on silence; the userscript drops whatever has no voice under it.
  async ritmo(audio) {
    const key = this.env.GROQ_KEY;
    if (!key) throw new Error('GROQ_KEY non impostata');
    if (!audio || audio.length > RITMO_MAX_B64) throw new Error('Audio mancante o troppo lungo.');
    const bin = atob(audio), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    let last = '';
    for (const model of ['whisper-large-v3', 'whisper-large-v3-turbo']) {
      const fd = new FormData();
      fd.append('file', new Blob([bytes], { type: 'audio/wav' }), 'voce.wav');
      fd.append('model', model); fd.append('response_format', 'verbose_json'); fd.append('temperature', '0');
      fd.append('timestamp_granularities[]', 'word'); fd.append('timestamp_granularities[]', 'segment');
      const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: fd, signal: AbortSignal.timeout(25000) });
      if (res.status === 200) {
        const j = await res.json();
        // Italian only for now (the reference speakers are Italian): for another language nothing is returned, so no score and nothing saved
        if (!/^(it|italian)$/i.test(str(j.language))) return { words: [], segments: [], language: str(j.language) };
        return { language: str(j.language), words: (j.words || []).map(w => [w.start, str(w.word)]), segments: (j.segments || []).map(s => ({ start: s.start, end: s.end, text: str(s.text), noSpeech: s.no_speech_prob, logprob: s.avg_logprob, repeat: s.compression_ratio })) };
      }
      last = res.status + ' ' + (await res.text()).slice(0, 150);
    }
    throw new Error('Groq ' + last);
  }

  // Only numbers are kept: a missing mark (too little to judge) stays NULL.
  async ritmoSalva(r) {
    const n = (v, max) => (typeof v === 'number' && isFinite(v) && v >= 0 ? Math.min(v, max) : null);
    const totale = n(r.totale, 100);
    if (totale === null) throw new Error('Voto mancante.');
    await this.db.prepare('INSERT INTO ritmo (user_id, data, totale, velocita, pause, regolarita, sillabe, frase, pausa, salti, secondi) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(this.u, fmtDateTime(new Date()), totale, n(r.velocita, 100), n(r.pause, 100), n(r.regolarita, 100), n(r.sillabe, 30), n(r.frase, 600), n(r.pausa, 600), n(r.salti, 10), n(r.secondi, 600)).run();
    return true;
  }

  // Order chosen by the owner: Scribe v3, then Scribe v2, then Gemini 3.1 Flash-Lite.
  async transcribe(audio, mime) {
    const ek = this.env.ELEVEN_KEY;
    if (ek) {
      const bin = atob(audio), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      for (const model of ['scribe_v3', 'scribe_v2']) {
        try {
          const fd = new FormData();
          fd.append('file', new Blob([bytes], { type: mime }), 'voce.wav');
          fd.append('model_id', model); fd.append('language_code', 'ita'); fd.append('tag_audio_events', 'false'); fd.append('diarize', 'false');
          const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': ek }, body: fd, signal: AbortSignal.timeout(20000) });
          if (res.status !== 200) throw new Error(res.status + ': ' + (await res.text()).slice(0, 200));
          return (await res.json()).text || '';
        } catch (e) { console.error('ElevenLabs ' + model, e && e.message || e); }
      }
    }
    const r = await this.gemini([
      { text: 'Transcribe this audio word for word, in the language spoken (it should be Italian, but the speaker may be a learner). Do NOT correct anything: keep every grammar mistake, wrong word, wrong ending, hesitation word and repetition exactly as said. Do not translate, do not add punctuation to fix meaning. If there is no speech, return an empty string.' },
      { inline_data: { mime_type: mime, data: audio } }],
      { type: 'OBJECT', properties: { trascrizione: { type: 'STRING' } }, required: ['trascrizione'] }, ['gemini-3.1-flash-lite']);
    return r.data.trascrizione;
  }

  async lampoVoce(riga, n, audio, mime) {
    if (!audio || audio.length > VOICE_MAX_B64) throw new Error('Audio mancante o troppo lungo.');
    const row = (await this.all('SELECT * FROM lampo WHERE user_id = ? AND id = ?', this.u, riga))[0];
    if (!row || str(row.nativo) !== n) throw new Error('Frase non trovata: ricarica il Lampo.');
    let it = parse(row.italiano, null);
    if (!Array.isArray(it)) it = [str(row.italiano)];
    const said = String(await this.transcribe(audio, mime) || '').trim();
    if (!said) return { trascrizione: '', ok: false, spiegazione: 'Non ho sentito niente.' };
    const v = (await this.gemini([{ text: await this.judgePrompt(n, it, said) }], JUDGE_SCHEMA, VERDICT_MODELS)).data;
    return { trascrizione: said, ok: v.ok === true, spiegazione: String(v.spiegazione || '') };
  }

  // «Ho ragione io»: Gemini checks the learner's answer before it is added to the accepted ones
  async verificaRisposta(id, risposta) {
    const q = (await this.all('SELECT * FROM domande WHERE user_id = ? AND id = ?', this.u, id))[0];
    if (!q) throw new Error('domanda non trovata');
    risposta = risposta.trim();
    if (!risposta) return { ok: false, spiegazione: 'Risposta vuota.' };
    const good = q.tipo === 'scelta' ? parse(q.opzioni, []).filter(o => o.ok).map(o => o.t) : parse(q.risposte, []);
    const prompt =
      'A learner of Italian answered a quiz question. They claim their answer is also correct.\n' +
      'Question' + (q.tipo === 'scelta' ? ' (fill the blank ___ with the answer)' : '') + ': ' + str(q.testo) + '\n' +
      'Accepted answers:\n- ' + good.join('\n- ') + '\n' +
      'Learner\'s answer: ' + risposta + '\n\n' +
      'Decide if the learner\'s answer is truly correct: natural, grammatically correct Italian that fits the question and keeps the meaning the question asks for. ' +
      'A different wording is fine if it is fully correct. A different meaning (e.g. "è molto caldo" instead of "ho caldo"), a real grammar mistake (agreement, article, preposition, tense, mood, word order, wrong word) or a missing required word makes it wrong. Ignore capitalisation, punctuation and missing accents. ' +
      'Write "spiegazione" in Italian (simple, clear): if wrong, one short sentence naming the exact mistake and the right form; if right, an empty string.';
    const v = (await this.gemini([{ text: prompt }], JUDGE_SCHEMA, VERDICT_MODELS)).data;
    return { ok: v.ok === true, spiegazione: String(v.spiegazione || '') };
  }

  async judgePrompt(n, it, said) {
    const lingua = (await this.setting(LANG_KEY)) || 'italiano';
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

  // Everything the Claude night task needs in one call (replaces reading the tabs of the Sheet)
  // ---------------------------------------------------------------- programme map (quiz/programma.json)
  async links() { return this.all('SELECT regola_id, programma_id, diagnosi FROM programma_link WHERE user_id = ?', this.u); }
  // squares with no rule at all (a square that ever got a rule, even a dropped one, is not offered again)
  whiteItems(rules, links) {
    const live = new Set(rules.filter(r => r.stato !== 'scartata').map(r => r.id));
    const covered = new Set(links.map(l => l.programma_id));
    PROG.forEach(p => { if ((p.r || []).some(id => live.has(id))) covered.add(p.i); });
    return PROG.filter(p => p.l !== '—' && !covered.has(p.i));
  }
  async programmaDaFare() {
    const rules = await this.all('SELECT id, stato FROM regole WHERE user_id = ?', this.u), links = await this.links();
    const white = this.whiteItems(rules, links);
    const st = {}; rules.forEach(r => { st[r.id] = r.stato; });
    const pending = links.filter(l => str(l.diagnosi) === '1' && st[l.regola_id] === 'nuova').length;
    const n = Math.max(0, Math.min(DIAG_PER_NIGHT, DIAG_PENDING_MAX - pending));
    return { da_fare: white.slice(0, n).map(p => ({ id: p.i, livello: p.l, categoria: p.c, struttura: p.n, esempio: p.e || '' })), bianchi: white.length, in_attesa: pending, totale: PROG.length, elenco: PROG.map(p => p.i + '|' + p.l + '|' + p.n) };   // elenco: every square, to file a rule under the best one
  }
  // Night task: one first-check rule per white square: {programma: "P012", regola, spiegazione, domande: [...]}. Rule + questions + link in one batch.
  async diagnosi(righe) {
    await this.importa();
    const bad = this.vocabCheck(righe);
    if (bad.length) throw new Error('Parole fuori dalla lista B1, niente è stato salvato. Riscrivi le frasi con parole della lista e rimanda tutto: ' + bad.slice(0, 40).join('; '));
    const rules = await this.all('SELECT * FROM regole WHERE user_id = ?', this.u), questions = await this.all('SELECT id FROM domande WHERE user_id = ?', this.u);
    const white = new Set(this.whiteItems(rules, await this.links()).map(p => p.i));
    let nextR = maxId(rules, 'R'), nextQ = maxId(questions, 'D');
    const day = today(), stmts = [], made = [], skipped = [];
    for (const r of righe) {
      const p = PROG_BY_ID[str(r.programma).trim()];
      if (!p || !white.has(p.i)) { skipped.push(str(r.programma) + ': non è un quadrato bianco'); continue; }
      const qs = (Array.isArray(r.domande) ? r.domande : parse(r.domande, [])).map(cleanQuestion).filter(Boolean);
      if (!qs.length) { skipped.push(p.i + ': nessuna domanda valida'); continue; }
      let spec = null;
      if (r.schema !== undefined && r.schema !== null && r.schema !== '') {
        const sp = this.checkSchema(typeof r.schema === 'string' ? parse(r.schema, null) : r.schema);
        if (!sp.ok) throw new Error('Schema non valido per «' + (str(r.regola).trim() || p.n) + '», niente è stato salvato: ' + sp.error);
        spec = sp.spec;
      }
      const id = 'R' + pad(++nextR);
      white.delete(p.i);
      if (spec) stmts.push(this.db.prepare('INSERT OR REPLACE INTO impostazioni (user_id, chiave, valore) VALUES (?, ?, ?)').bind(this.u, 'schema:' + norm(str(r.regola).trim() || p.n), JSON.stringify(spec)));
      stmts.push(this.putRule({ id, regola: str(r.regola).trim() || p.n, spiegazione: str(r.spiegazione).trim(), livello: p.l === 'A0' ? 'A1' : p.l, tipo: 'grammatica', stato: 'nuova', casella: 0, prossima: day,
        giuste: 0, sbagliate: 0, tornata: 0, errori_in_chat: 0, ultimo_errore: '', esempio: '', padroneggiata_il: '', stabilita: '', difficolta: '', ultimo_ripasso: '' }));
      for (const q of qs) stmts.push(this.putQuestion({ id: 'D' + pad(++nextQ), regola_id: id, tipo: q.tipo, testo: q.testo, opzioni: JSON.stringify(q.opzioni || []),
        risposte: JSON.stringify(q.risposte || []), suggerimento: q.suggerimento || '', spiegazione: q.spiegazione || '', usata: 0, ultima: '' }));
      stmts.push(this.db.prepare("INSERT OR REPLACE INTO programma_link (user_id, regola_id, programma_id, diagnosi) VALUES (?,?,?,'1')").bind(this.u, id, p.i));
      made.push(p.i + ' → ' + id);
    }
    await this.batch(stmts);
    return { create: made, saltate: skipped };
  }

  async nightData() {
    const lampo = {};
    (await this.all('SELECT regola_id, nativo, giuste FROM lampo WHERE user_id = ?', this.u)).forEach(l => {
      const o = lampo[l.regola_id] = lampo[l.regola_id] || { attive: 0, frasi: [] };
      if (num(l.giuste) < LAMPO_RETIRE) o.attive++;
      o.frasi.push(l.nativo);
    });
    const qn = {};
    (await this.all('SELECT regola_id, COUNT(*) n FROM domande WHERE user_id = ? GROUP BY regola_id', this.u)).forEach(r => { qn[r.regola_id] = r.n; });
    return {
      oggi: today(),
      lingua_madre: await this.setting(LANG_KEY),
      testi: await this.all('SELECT id, data, testo FROM testi WHERE user_id = ? ORDER BY id', this.u),
      regole: (await this.all('SELECT id, regola, spiegazione, livello, stato FROM regole WHERE user_id = ?', this.u))
        .map(r => ({ ...r, domande: qn[r.id] || 0, lampo_attive: (lampo[r.id] || {}).attive || 0, lampo_frasi: (lampo[r.id] || {}).frasi || [] })),
      catalogo: await this.all('SELECT id, unita, argomento, livello FROM catalogo'),
      programma: await this.programmaDaFare(),
    };
  }
}

const JUDGE_SCHEMA = { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' }, spiegazione: { type: 'STRING' } }, required: ['ok', 'spiegazione'] };

function cleanQuestion(d) {
  if (!d || typeof d !== 'object') return null;
  const tipo = String(d.tipo || '').trim().toLowerCase();
  const testo = String(d.testo || '').trim();
  if (!testo) return null;
  if (tipo === 'scelta') {
    const opz = (d.opzioni || []).map(o => o && ({ t: String(o.t || o.testo || o.text || '').trim(), ok: o.ok === true || o.ok === 'true', perche: String(o.perche || o['perché'] || '').trim() })).filter(o => o && o.t);
    if (opz.length < 2 || opz.filter(o => o.ok).length !== 1) return null;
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

function addAnswer(q, add) {
  add = String(add || '').trim();
  if (!add) return;
  if (q.tipo === 'scelta') {
    const opz = parse(q.opzioni, []);
    if (opz.some(o => o.t === add)) {
      opz.forEach(o => { if (o.t === add) o.ok = true; });
      q.opzioni = JSON.stringify(opz);
      return;
    }
  }
  {   // open questions, and a word typed in a choice question that is none of its options
    const ans = parse(q.risposte, []);
    if (ans.indexOf(add) < 0) ans.push(add);
    q.risposte = JSON.stringify(ans);
  }
}

function ruleOut(r) {
  return { id: r.id, nome: str(r.regola), spiegazione: str(r.spiegazione), livello: str(r.livello), stato: str(r.stato), casella: num(r.casella), prossima: str(r.prossima),
           giuste: num(r.giuste), sbagliate: num(r.sbagliate), errori: num(r.errori_in_chat), padroneggiata: str(r.padroneggiata_il), tornata: num(r.tornata),
           esempio: str(r.esempio), stabilita: parseFloat(r.stabilita) || 0 };
}
function questionOut(q) {
  return { id: q.id, tipo: q.tipo, testo: str(q.testo), opzioni: parse(q.opzioni, []), risposte: parse(q.risposte, []), suggerimento: str(q.suggerimento), spiegazione: str(q.spiegazione) };
}
