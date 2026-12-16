/**
 * Quiz di italiano, backend on Cloudflare Workers + D1. Port of apps-script/quiz.gs: same JSON API, same logic.
 * Secrets (set by the deploy workflow): TOKEN, ELEVEN_KEY, GEMINI_KEY_FREE1, GEMINI_KEY_FREE2, GEMINI_KEY_PAID.
 * Var GEMINI_ACTIVE (wrangler.toml): which Gemini key goes first.
 * Night job: Cron Trigger (scheduled()). It reads "testi", finds the errors with Gemini and writes "nuovi";
 * the morning session moves "nuovi" into "regole"/"domande" exactly as before.
 */

const TZ = 'Europe/Rome';
const W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925,
           1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
const RETENTION = 0.9, MAX_DAYS = 365, MASTER_DAYS = 30, MAX_NEW = 10, MAX_TOTAL = 10;
const LAMPO_PER_RULE = 6, LAMPO_DEEP = 20, LAMPO_RETIRE = 3, LAMPO_MAX = 60;
const KINDS_BY_BOX = [['scelta', 'spazio'], ['spazio', 'scelta'], ['spazio', 'correggi'], ['correggi', 'traduci', 'spazio'], ['correggi', 'traduci']];
const LANG_KEY = 'lingua_madre';
const DEFAULT_USER = 'u1';
const VOICE_MAX_B64 = 3000000;
const VERDICT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const NIGHT_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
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
  async scheduled(event, env, ctx) {
    const app = new App(env, ctx);
    ctx.waitUntil(app.night().then(r => console.log('night', JSON.stringify(r)), e => console.log('night failed', String(e && e.stack || e))));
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
      case 'lampoVoce': return this.lampoVoce(Number(d.riga), String(d.n || ''), String(d.audio || ''), String(d.mime || 'audio/wav'));
      case 'impostazioni':
        if (d.lingua !== undefined && d.lingua !== null) await this.setSetting(LANG_KEY, d.lingua);
        return { lingua: await this.setting(LANG_KEY) };
      // --- admin ---
      case 'importa': return this.importFromAppsScript(String(d.url || ''));
      case 'notte': return this.night();
      case 'provaChiavi': return this.keyTest();
      case 'datiNotte': return this.nightData();
      case 'testi': return this.all('SELECT * FROM testi WHERE user_id = ? ORDER BY id', this.u);
      case 'nuovi': return this.addNuovi(Array.isArray(d.righe) ? d.righe : []);
      case 'cancellaTesti': await this.db.prepare('DELETE FROM testi WHERE user_id = ? AND id <= ?').bind(this.u, Number(d.fino) || 0).run(); return true;
      case 'conta': {
        const o = {};
        for (const [tab, [t]] of Object.entries(TABLES)) o[tab] = (await this.all('SELECT COUNT(*) n FROM ' + t + (t === 'catalogo' ? '' : ' WHERE user_id = ?'), ...(t === 'catalogo' ? [] : [this.u])))[0].n;
        return o;
      }
      default: throw new Error('unknown action: ' + d.azione);
    }
  }

  // ---------------------------------------------------------------- one-time import from the Apps Script backend
  async importFromAppsScript(url) {
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(url)) throw new Error('bad Apps Script url');
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, redirect: 'follow',
      body: JSON.stringify({ token: this.env.TOKEN, azione: 'esporta' }) });
    const j = JSON.parse(await res.text());
    if (!j.ok) throw new Error('Apps Script: ' + j.error);
    const data = j.data, report = {};
    for (const [tab, [table, cols]] of Object.entries(TABLES)) {
      const rows = (data[tab] || []);
      const shared = table === 'catalogo';   // the topic list is the same for everybody
      await this.db.prepare('DELETE FROM ' + table + (shared ? '' : ' WHERE user_id = ?')).bind(...(shared ? [] : [this.u])).run();
      const sql = 'INSERT INTO ' + table + ' (' + (shared ? '' : 'user_id,') + cols.join(',') + ') VALUES (' + (shared ? '' : '?,') + cols.map(() => '?').join(',') + ')';
      const stmts = rows.filter(r => r.some(v => String(v).trim() !== '')).map(r => this.db.prepare(sql).bind(...(shared ? [] : [this.u]), ...cols.map((c, i) => str(r[i]))));
      await this.batch(stmts);
      report[tab] = stmts.length;
    }
    return report;
  }

  async addNuovi(righe) {
    const sql = 'INSERT INTO nuovi (user_id,' + NUOVI_COLS.join(',') + ') VALUES (?,' + NUOVI_COLS.map(() => '?').join(',') + ')';
    await this.batch(righe.map(r => this.db.prepare(sql).bind(this.u, ...NUOVI_COLS.map(c => str(typeof r[c] === 'object' && r[c] !== null ? JSON.stringify(r[c]) : r[c])))));
    return righe.length;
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
                 tipo: str(it.tipo).trim(), stato: 'nuova', casella: 0, prossima: day0, giuste: 0, sbagliate: 0, tornata: 0, errori_in_chat: times,
                 ultimo_errore: day, esempio: example, padroneggiata_il: '', stabilita: '', difficolta: '', ultimo_ripasso: '' };
        rules.push(rule);
        touched.add(rule.id);
      }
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
    let newCount = 0;
    const chosen = ordered.filter(r => !isNew(r) || newCount++ < MAX_NEW).slice(0, MAX_TOTAL);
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
    return { items, prossima: later[0] || '', quante: later.filter(d => d === later[0]).length, inAttesa: due.length - chosen.length };
  }

  async rispondi(r) {
    const rule = (await this.all('SELECT * FROM regole WHERE user_id = ? AND id = ?', this.u, str(r.regola)))[0];
    if (!rule) return null;
    const q = (await this.all('SELECT * FROM domande WHERE user_id = ? AND id = ?', this.u, str(r.domanda)))[0];
    const day = today();
    if (r.soloAggiungi) { if (q) { addAnswer(q, r.aggiungi); await this.putQuestion(q).run(); } return ruleOut(rule); }
    if (!rule.prossima || rule.prossima > day) return ruleOut(rule);   // already answered today
    const grade = [1, 2, 3, 4].indexOf(r.voto) >= 0 ? r.voto : (r.giusta ? 3 : 1);
    if (grade > 1) { rule.giuste = num(rule.giuste) + 1; rule.casella = num(rule.casella) + 1; }
    else { rule.sbagliate = num(rule.sbagliate) + 1; rule.casella = 0; }
    const stmts = [];
    const log = this.review(rule, grade, day, 'quiz');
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
    return rules.map(r => { const o = ruleOut(r); o.lampo = lampo[r.id] || 0; return o; });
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

  async transcribe(audio, mime) {
    const ek = this.env.ELEVEN_KEY;
    if (ek) {
      const bin = atob(audio), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const fd = new FormData();
      fd.append('file', new Blob([bytes], { type: mime }), 'voce.wav');
      fd.append('model_id', 'scribe_v1'); fd.append('language_code', 'ita'); fd.append('tag_audio_events', 'false'); fd.append('diarize', 'false');
      const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': ek }, body: fd });
      if (res.status !== 200) throw new Error('ElevenLabs ' + res.status + ': ' + (await res.text()).slice(0, 200));
      return (await res.json()).text || '';
    }
    const r = await this.gemini([
      { text: 'Transcribe this audio word for word, in the language spoken (it should be Italian, but the speaker may be a learner). Do NOT correct anything: keep every grammar mistake, wrong word, wrong ending, hesitation word and repetition exactly as said. Do not translate, do not add punctuation to fix meaning. If there is no speech, return an empty string.' },
      { inline_data: { mime_type: mime, data: audio } }],
      { type: 'OBJECT', properties: { trascrizione: { type: 'STRING' } }, required: ['trascrizione'] }, VERDICT_MODELS);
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

  // Test of the Gemini keys: the same verdict requests on each key (one model only, no fallback), times and correctness.
  async keyTest() {
    const cases = [
      ['Вчора я пішов у кіно.', ['Ieri sono andato al cinema.'], 'Ieri ho andato al cinema.', false],
      ['Сподіваюся, ти прийдеш.', ['Spero che tu venga.'], 'Spero che tu veni.', false],
      ['Я дуже голодний.', ['Ho molta fame.', 'Ho tanta fame.'], 'Ho tanta fame.', true],
      ['Якби в мене був час, я б прийшов.', ['Se avessi tempo, verrei.'], 'Se avessi tempo, verrei.', true],
      ['Я бачив Марію.', ['Ho visto Maria.'], 'Ho visto a Maria.', false],
      ['Я купив нову машину.', ['Ho comprato una macchina nuova.'], 'Ho comprato una macchina nuova.', true],
    ];
    const names = ['FREE1', 'FREE2', 'PAID'].filter(n => n !== 'PAID' && this.env['GEMINI_KEY_' + n]);
    const out = [];
    for (const model of VERDICT_MODELS) {
      for (const name of names) {
        const key = this.env['GEMINI_KEY_' + name];
        const times = [], errors = []; let right = 0;
        // the two keys are tested one after the other, 2 rounds, to keep the load comparable
        for (let round = 0; round < 2; round++) for (const c of cases) {
          const t0 = Date.now();
          try {
            const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
              method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
              body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: await this.judgePrompt(c[0], c[1], c[2]) }] }],
                generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: JUDGE_SCHEMA } }) });
            if (res.status !== 200) { errors.push(res.status); continue; }
            times.push(Date.now() - t0);
            const ok = JSON.parse((await res.json()).candidates[0].content.parts[0].text).ok === true;
            if (ok === c[3]) right++;
          } catch (e) { errors.push(String(e.message || e).slice(0, 40)); }
        }
        times.sort((a, b) => a - b);
        out.push({ modello: model, chiave: name, richieste: cases.length * 2, errori: errors.length, esempiErrori: errors.slice(0, 3), giuste: right,
          mediana: times.length ? times[Math.floor(times.length / 2)] : null, media: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null,
          max: times.length ? times[times.length - 1] : null });
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- the night job (Gemini instead of the old Claude task)
  // Everything the Claude night task needs in one call (replaces reading the tabs of the Sheet)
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
    };
  }

  // Lampo sentences in chunks of 10 (a long answer made the big models time out)
  async lampoChunks(f, known, want, nativo, existing) {
    const out = [];
    while (out.length < want) {
      const n = Math.min(10, want - out.length);
      const g = (await this.gemini([{ text: contentPrompt(f, known, 0, n, nativo, existing.concat(out.map(x => x.n))) }], CONTENT_SCHEMA, NIGHT_MODELS, { temperature: 0.4 })).data;
      const got = (g.lampo || []).filter(x => x && x.n && (x.it || []).length);
      if (!got.length) break;
      out.push(...got);
    }
    return out;
  }

  async night() {
    const nativo = await this.setting(LANG_KEY);
    const cat = await this.all('SELECT * FROM catalogo');
    const rules = await this.all('SELECT * FROM regole WHERE user_id = ?', this.u);
    const qCount = {};
    (await this.all('SELECT regola_id, COUNT(*) n FROM domande WHERE user_id = ? GROUP BY regola_id', this.u)).forEach(r => { qCount[r.regola_id] = r.n; });
    const lampoAll = await this.all('SELECT regola_id, nativo, giuste FROM lampo WHERE user_id = ?', this.u);
    const activeL = {}, allL = {};
    lampoAll.forEach(l => { (allL[l.regola_id] = allL[l.regola_id] || []).push(l.nativo); if (num(l.giuste) < LAMPO_RETIRE) activeL[l.regola_id] = (activeL[l.regola_id] || 0) + 1; });
    const report = { messaggi: 0, regole: 0, lampo: 0, errori: [] };
    const written = new Set();
    const rows = [];

    const testi = await this.all('SELECT * FROM testi WHERE user_id = ? ORDER BY id', this.u);
    report.messaggi = testi.length;
    let maxTesto = 0;
    if (testi.length) {
      let text = '', used = 0;
      for (const t of testi) { const line = '[' + t.data + '] ' + t.testo + '\n---\n'; if (text.length + line.length > 60000) break; text += line; used++; maxTesto = t.id; }
      const found = (await this.gemini([{ text: errorPrompt(text, rules, cat, nativo) }], ERRORS_SCHEMA, NIGHT_MODELS, { temperature: 0.2 })).data;
      let list = (found.regole || []).slice(0, 15);
      const work = async f => {
        const known = rules.find(r => r.id === str(f.regola_id).trim()) || rules.find(r => norm(r.regola) === norm(f.regola));
        const id = known ? known.id : '';
        const nQ = known ? qCount[known.id] || 0 : 0;
        const wantQ = known ? Math.max(0, Math.min(2, 10 - nQ)) : 5;
        const nAct = known ? activeL[known.id] || 0 : 0;
        const wantL = nativo ? Math.max(0, 20 - nAct) : 0;
        let domande = [], lampo = [];
        if (wantQ) domande = (await this.gemini([{ text: contentPrompt(f, known, wantQ, 0, nativo, []) }], CONTENT_SCHEMA, NIGHT_MODELS, { temperature: 0.4 })).data.domande || [];
        if (wantL) lampo = await this.lampoChunks(f, known, wantL, nativo, known ? allL[known.id] || [] : []);
        rows.push({ data: today(), regola_id: id, regola: known ? known.regola : f.regola, spiegazione: f.spiegazione || '', livello: f.livello || '', tipo: f.tipo || 'grammatica',
          sbagliato: f.sbagliato || '', giusto: f.giusto || '', frase: f.frase || '', volte: Math.max(1, num(f.volte)), domande: JSON.stringify(domande), lampo: JSON.stringify(lampo) });
        if (known) written.add(known.id);
      };
      const res = await pool(list, 3, work);
      res.forEach(r => { if (r instanceof Error) report.errori.push(r.message); });
      report.regole = rows.length;
      if (used < testi.length) report.rimasti = testi.length - used;
    }
    // 6b: Lampo for the rules still under 20 active sentences
    if (nativo) {
      const need = rules.filter(r => !written.has(r.id) && ['nuova', 'in corso'].includes(r.stato) && (activeL[r.id] || 0) < 20)
        .sort((a, b) => (activeL[a.id] || 0) - (activeL[b.id] || 0)).slice(0, 8);
      const res = await pool(need, 3, async r => {
        const lampo = await this.lampoChunks({ regola: r.regola, spiegazione: r.spiegazione, livello: r.livello, sbagliato: '', giusto: '', frase: '' }, r, 20 - (activeL[r.id] || 0), nativo, allL[r.id] || []);
        if (lampo.length) rows.push({ data: today(), regola_id: r.id, regola: r.regola, volte: 0, domande: '[]', lampo: JSON.stringify(lampo), spiegazione: '', livello: '', tipo: '', sbagliato: '', giusto: '', frase: '' });
        report.lampo++;
      });
      res.forEach(r => { if (r instanceof Error) report.errori.push(r.message); });
    }
    if (rows.length) await this.addNuovi(rows);
    // the texts are cleared only when the rows are safe (and only the ones read)
    if (testi.length && !report.errori.length && maxTesto) await this.db.prepare('DELETE FROM testi WHERE user_id = ? AND id <= ?').bind(this.u, maxTesto).run();
    return report;
  }
}

async function pool(items, size, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const k = i++; try { out[k] = await fn(items[k]); } catch (e) { out[k] = e instanceof Error ? e : new Error(String(e)); } }
  }));
  return out;
}

// ---------------------------------------------------------------- prompts and schemas for the night job
const JUDGE_SCHEMA = { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' }, spiegazione: { type: 'STRING' } }, required: ['ok', 'spiegazione'] };
const ERRORS_SCHEMA = { type: 'OBJECT', properties: { regole: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
  regola_id: { type: 'STRING' }, regola: { type: 'STRING' }, catalogo_id: { type: 'STRING' }, spiegazione: { type: 'STRING' }, livello: { type: 'STRING' }, tipo: { type: 'STRING' },
  sbagliato: { type: 'STRING' }, giusto: { type: 'STRING' }, frase: { type: 'STRING' }, volte: { type: 'INTEGER' } },
  required: ['regola', 'spiegazione', 'livello', 'tipo', 'sbagliato', 'giusto', 'frase', 'volte'] } } }, required: ['regole'] };
const CONTENT_SCHEMA = { type: 'OBJECT', properties: {
  domande: { type: 'ARRAY', items: { type: 'OBJECT', properties: { tipo: { type: 'STRING' }, testo: { type: 'STRING' },
    opzioni: { type: 'ARRAY', items: { type: 'OBJECT', properties: { t: { type: 'STRING' }, ok: { type: 'BOOLEAN' }, perche: { type: 'STRING' } }, required: ['t', 'ok', 'perche'] } },
    risposte: { type: 'ARRAY', items: { type: 'STRING' } }, suggerimento: { type: 'STRING' }, spiegazione: { type: 'STRING' } }, required: ['tipo', 'testo', 'suggerimento', 'spiegazione'] } },
  lampo: { type: 'ARRAY', items: { type: 'OBJECT', properties: { n: { type: 'STRING' }, it: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['n', 'it'] } } },
  required: ['domande', 'lampo'] };

function errorPrompt(text, rules, cat, nativo) {
  return (
    'You prepare an Italian grammar quiz for an adult learner aiming at B2. NATIVE language(s) of the learner: ' + (nativo || 'unknown') + '.\n\n' +
    'Below are messages the learner wrote (each starts with its date, separated by ---). Find every REAL error in the Italian sentences.\n' +
    '- Skip text that is not Italian (NATIVE, English or any other language, code, links, quotes of other people).\n' +
    '- The messages are often dictated by voice: ignore punctuation, capital letters, and words that look like a speech-recognition slip (a similar-sounding word).\n' +
    '- Do not invent errors. If you are not sure that something is wrong in standard Italian, leave it out. A false error is worse than a missed one.\n\n' +
    'Group the errors by rule. Every rule belongs to exactly one topic of the CATALOGUE (the X.* rows are for what the book does not cover; X.4 lessico, X.5 stile). One rule = one thing to learn, named in plain Italian and specific enough to practise (good: «Preposizione su con sito, giornale, foglio»; too wide: «Preposizioni»). ' +
    'If an error belongs to a rule already in KNOWN RULES, use that rule: copy its id into regola_id and its exact name into regola. For a new rule leave regola_id empty. ' +
    '"livello" = the level of the catalogue topic (A1..C2); only if the topic level is empty choose it yourself. "tipo" = grammatica, lessico or stile. "sbagliato"/"giusto" = the wrong words as written and the right words; "frase" = the learner\'s sentence with the error; "volte" = how many times the learner made this error in these messages; "spiegazione" = the rule in one short plain sentence, in Italian. At most 15 rules: keep the errors repeated most and the lowest levels. If there are no errors, return an empty list.\n\n' +
    'CATALOGUE (id | unit | topic | level):\n' + cat.map(c => [c.id, c.unita, c.argomento, c.livello].join(' | ')).join('\n') + '\n\n' +
    'KNOWN RULES (id | name):\n' + rules.filter(r => r.stato !== 'scartata').map(r => r.id + ' | ' + r.regola).join('\n') + '\n\n' +
    'MESSAGES:\n' + text);
}

function contentPrompt(f, known, wantQ, wantL, nativo, existingLampo) {
  return (
    'You write practice material for an Italian grammar rule, for an adult learner aiming at B2. NATIVE language(s) of the learner: ' + (nativo || 'unknown') + '.\n' +
    'RULE: ' + f.regola + (f.spiegazione ? ' — ' + f.spiegazione : '') + (f.livello ? ' (level ' + f.livello + ')' : '') + '\n' +
    (f.sbagliato ? 'The learner wrote «' + f.sbagliato + '» instead of «' + f.giusto + '» in: ' + f.frase + '\n' : '') + '\n' +
    (wantQ ? (
      'QUESTIONS: write exactly ' + wantQ + ' questions. ' +
      (known ? 'The rule is already known: write ' + wantQ + ' of different kinds, with sentences different from the ones it may already have. ' :
        'A new rule: 2 "scelta", 2 "spazio", 1 "correggi"' + (nativo ? '; add 1 "traduci" only if the error comes from NATIVE (a literal translation from NATIVE leads to the error)' : ', and no "traduci" at all') + '. ') +
      'At most one question uses the learner\'s own sentence; the others use new short sentences of daily life, with common everyday words (A1-B1 vocabulary), so that only the rule is hard. Each question trains only that rule and has exactly one error or one gap.\n' +
      'Kinds:\n' +
      '- "scelta": "testo" is the question, "opzioni" has 3 or 4 options {"t","ok","perche"}, exactly one with ok=true. Each wrong option must be wrong in standard Italian for one clear reason, preferably a typical error of speakers of NATIVE (if unknown, of learners in general). Never an option a native speaker could accept in some context. "perche": one short line in Italian saying why it is right or wrong.\n' +
      '- "spazio": "testo" is a sentence with ___ where the missing words go; use it only where few forms fit. "risposte" lists EVERY form that fits.\n' +
      '- "correggi": "testo" is a sentence with exactly one error; "risposte" lists every acceptable corrected sentence, whole.\n' +
      '- "traduci": "testo" is a short sentence in NATIVE (at most 8 words; the first language if several) whose literal translation leads to the error; "risposte" lists the natural Italian translations.\n' +
      'Every question has "suggerimento" (a hint that does not give the answer away) and "spiegazione" (the right sentence and why, one or two short lines, in Italian). Check every question again: one right answer only, the answers list complete, no second error, Italian that a native speaker would really say. Drop the ones that fail.\n\n') :
      'QUESTIONS: none; return "domande": [].\n\n') +
    (wantL && nativo ? (
      'LAMPO (a speed drill: the learner reads a sentence in NATIVE and says it aloud in Italian in a few seconds): write exactly ' + wantL + ' sentences in NATIVE (the first language if several), each at most 8 words, that can only be said in Italian with this rule. Different from these, already existing: ' + JSON.stringify(existingLampo.slice(-40)) + '. Keep one pattern and turn it like a verb table, covering it evenly: past, present, future; statement, question, negation; all persons (io, tu, lui/lei, noi, voi, loro). Everyday words only. With each, every natural Italian translation: {"n": "sentence in NATIVE", "it": ["translation", "another"]}.\n') :
      'LAMPO: none; return "lampo": [].\n'));
}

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
    opz.forEach(o => { if (o.t === add) o.ok = true; });
    q.opzioni = JSON.stringify(opz);
  } else {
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
