// Latency test of the Lampo verdict call: gemini-3.5-flash-lite vs gemini-3.1-flash-lite, same cases, interleaved.
// Appends one JSON line per run to bench-data/latency.jsonl (committed to the bench-data branch by the workflow).
import fs from 'fs';
const E = process.env, C = JSON.parse(fs.readFileSync(new URL('./cases.json', import.meta.url)));
const EXP = [0,1,0,0,0,0,0,null,0,1,1,1,1,0,0,0,0,0,0,0,1,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1].map(x => x === null ? null : !!x);
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const prompt = (n, it, said) => 'A learner of Italian had to say this sentence aloud in Italian.\n' +
  'Prompt (ucraino): ' + n + '\nAccepted Italian versions:\n- ' + it.join('\n- ') + '\n' +
  'What the learner actually said (verbatim transcript, mistakes kept on purpose): ' + said + '\n\n' +
  'Decide if it is correct: the same meaning as the prompt, and grammatically correct natural Italian. ' +
  'The accepted versions are only examples: a different wording is fine, and so is an optional extra word (e.g. a demonstrative or pronoun) when the sentence stays fully correct and keeps the same meaning. But a word the grammar requires must be there (article, preposition, clitic such as si or ne, auxiliary, negation), and a word that does not belong must not be there (e.g. an extra preposition: "ho visto a Maria"): each of those is a mistake. Never mark wrong only because it differs from the accepted versions. Ignore capitalisation, punctuation, missing accents and tiny transcription noise. ' +
  'Any real grammar mistake (agreement, article, preposition, tense, mood, word order, wrong word) makes it wrong. ' +
  'Write "spiegazione" in Italian (simple, clear): if wrong, one short sentence naming the exact mistake and the right form, with the standard grammar terms (e.g. congiuntivo imperfetto, condizionale, articolo determinativo); if right, an empty string.';
const schema = { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' }, spiegazione: { type: 'STRING' } }, required: ['ok', 'spiegazione'] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(model, c) {
  const s = Date.now();
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': E.GEMINI_KEY_PAID }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt(...c) }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: schema } }) });
    const t = await r.text(), ms = Date.now() - s;
    if (r.status !== 200) return { ms, err: String(r.status) };
    const v = JSON.parse(JSON.parse(t).candidates[0].content.parts.map(p => p.text || '').join(''));
    return { ms, ok: v.ok === true };
  } catch (e) { return { ms: Date.now() - s, err: e.name === 'TimeoutError' ? 'timeout' : 'exc' }; }
}
const now = new Date();
// stop after 20:00 Rome (19:00 UTC in December)
if (now.getUTCHours() * 60 + now.getUTCMinutes() > 19 * 60 + 10) { console.log('after 20:00 Rome: skipping'); process.exit(0); }
const swap = Math.floor(now.getTime() / 1800000) % 2;      // alternate which model goes first
const order = swap ? [...MODELS].reverse() : MODELS;
const res = { t: now.toISOString(), first: order[0], runs: {} };
MODELS.forEach(m => res.runs[m] = []);
for (let i = 0; i < C.length; i++) {
  for (const m of order) { const r = await call(m, C[i]); r.i = i; if (!r.err && EXP[i] !== null) r.right = r.ok === EXP[i]; res.runs[m].push(r); await sleep(300); }
}
const med = a => { a = a.slice().sort((x, y) => x - y); return a.length ? a[Math.floor((a.length - 1) / 2)] : null; };
for (const m of MODELS) { const r = res.runs[m], ok = r.filter(x => !x.err).map(x => x.ms); console.log(m, 'median', med(ok), 'errors', r.filter(x => x.err).length, 'right', r.filter(x => x.right).length); }
fs.mkdirSync('bench-data', { recursive: true });
fs.appendFileSync('bench-data/latency.jsonl', JSON.stringify(res) + '\n');
