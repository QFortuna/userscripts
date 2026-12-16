// Gemini 3.5 vs 3.1 flash-lite on the PAID key: one request each every INTERVAL s for DURATION_MIN min, same case at the same moment.
import fs from 'fs';
const E = process.env, C = JSON.parse(fs.readFileSync(new URL('./cases.json', import.meta.url)));
const INT = +(E.INTERVAL_S || 30), N = Math.round(+(E.DURATION_MIN || 5) * 60 / INT);
const prompt = ([n, it, said]) => 'A learner of Italian had to say this sentence aloud in Italian.\nPrompt (ucraino): ' + n + '\nAccepted Italian versions:\n- ' + it.join('\n- ') + '\nWhat the learner actually said (verbatim transcript, mistakes kept on purpose): ' + said + '\n\nDecide if it is correct: the same meaning as the prompt, and grammatically correct natural Italian. The accepted versions are only examples: a different wording is fine, and so is an optional extra word (e.g. a demonstrative or pronoun) when the sentence stays fully correct and keeps the same meaning. But a word the grammar requires must be there (article, preposition, clitic such as si or ne, auxiliary, negation), and a word that does not belong must not be there (e.g. an extra preposition: "ho visto a Maria"): each of those is a mistake. Never mark wrong only because it differs from the accepted versions. Ignore capitalisation, punctuation, missing accents and tiny transcription noise. Any real grammar mistake (agreement, article, preposition, tense, mood, word order, wrong word) makes it wrong. Write "spiegazione" in Italian (simple, clear): if wrong, one short sentence naming the exact mistake and the right form, with the standard grammar terms (e.g. congiuntivo imperfetto, condizionale, articolo determinativo); if right, an empty string.';
const call = async (model, c) => {
  const s = Date.now();
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': E.GEMINI_KEY_PAID }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt(c) }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' }, spiegazione: { type: 'STRING' } }, required: ['ok', 'spiegazione'] } } }) });
    const t = await r.text(); if (r.status !== 200) return { ms: Date.now() - s, err: r.status };
    return { ms: Date.now() - s, ok: JSON.parse(JSON.parse(t).candidates[0].content.parts.map(p => p.text || '').join('')).ok };
  } catch (e) { return { ms: Date.now() - s, err: 'timeout' }; }
};
const M = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'], R = { [M[0]]: [], [M[1]]: [] };
for (let i = 0; i < N; i++) {
  const t0 = Date.now(), c = C[i % C.length];
  const [a, b] = await Promise.all(M.map(m => call(m, c)));
  R[M[0]].push(a); R[M[1]].push(b); console.log(i + 1, c[2], '| 3.5:', a.ms, a.err || a.ok, '| 3.1:', b.ms, b.err || b.ok);
  if (i < N - 1) await new Promise(r => setTimeout(r, Math.max(0, INT * 1000 - (Date.now() - t0))));
}
const q = (a, p) => { a = a.map(x => x.ms).sort((x, y) => x - y); return a[Math.floor(p * (a.length - 1))]; };
let md = `${N} requests each, every ${INT}s, paid key\n\n| model | median ms | p90 | min | max | errors |\n|---|---|---|---|---|---|\n`;
for (const m of M) { const a = R[m]; md += `| ${m} | ${q(a, .5)} | ${q(a, .9)} | ${q(a, 0)} | ${q(a, 1)} | ${a.filter(x => x.err).length} |\n`; }
const wins = R[M[0]].filter((x, i) => x.ms < R[M[1]][i].ms).length; md += `\n3.5 faster in ${wins} of ${N} pairs.\n`;
console.log(md); if (E.GITHUB_STEP_SUMMARY) fs.appendFileSync(E.GITHUB_STEP_SUMMARY, md);
