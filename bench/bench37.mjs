// Runs the 38 verdict test cases (the old "Prova verdetto") on several models; compares with the expected verdict.
import fs from 'fs';
const E = process.env, C = JSON.parse(fs.readFileSync(new URL('./cases.json', import.meta.url)));
// expected ok per case (null = debatable, not scored)
const EXP = [0,1,0,0,0,0,0,null,0,1,1,1,1,0,0,0,0,0,0,0,1,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1].map(x => x === null ? null : !!x);
const prompt = (n, it, said) => 'A learner of Italian had to say this sentence aloud in Italian.\n' +
  'Prompt (ucraino): ' + n + '\nAccepted Italian versions:\n- ' + it.join('\n- ') + '\n' +
  'What the learner actually said (verbatim transcript, mistakes kept on purpose): ' + said + '\n\n' +
  'Decide if it is correct: the same meaning as the prompt, and grammatically correct natural Italian. ' +
  'The accepted versions are only examples: a different wording is fine, and so is an optional extra word (e.g. a demonstrative or pronoun) when the sentence stays fully correct and keeps the same meaning. But a word the grammar requires must be there (article, preposition, clitic such as si or ne, auxiliary, negation), and a word that does not belong must not be there (e.g. an extra preposition: "ho visto a Maria"): each of those is a mistake. Never mark wrong only because it differs from the accepted versions. Ignore capitalisation, punctuation, missing accents and tiny transcription noise. ' +
  'Any real grammar mistake (agreement, article, preposition, tense, mood, word order, wrong word) makes it wrong. ' +
  'Write "spiegazione" in Italian (simple, clear): if wrong, one short sentence naming the exact mistake and the right form, with the standard grammar terms (e.g. congiuntivo imperfetto, condizionale, articolo determinativo); if right, an empty string.';
const HINT = '\nReply ONLY with JSON: {"ok": boolean, "spiegazione": string}';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const gem = (keyEnv, model) => ({ name: `gemini ${model} [${keyEnv.replace('GEMINI_KEY_', '')}]`, key: E[keyEnv], run: async c => {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': E[keyEnv] }, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt(...c) }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' }, spiegazione: { type: 'STRING' } }, required: ['ok', 'spiegazione'] } } }) });
  const t = await r.text(); if (r.status !== 200) throw new Error(r.status + ' ' + t.slice(0, 100));
  return JSON.parse(JSON.parse(t).candidates[0].content.parts.map(p => p.text || '').join(''));
} });
const groq = model => ({ name: 'groq ' + model, key: E.GROQ_KEY, run: async c => {
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + E.GROQ_KEY }, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ model, temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt(...c) + HINT }] }) });
  const t = await r.text(); if (r.status !== 200) throw new Error(r.status + ' ' + t.slice(0, 100));
  return JSON.parse(JSON.parse(t).choices[0].message.content);
} });
const cf = model => ({ name: 'cloudflare ' + model, key: (E.CLOUDFLARE_AI_TOKEN) && E.CLOUDFLARE_ACCOUNT_ID, run: async c => {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${E.CLOUDFLARE_ACCOUNT_ID}/ai/run/${model}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + E.CLOUDFLARE_AI_TOKEN }, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ messages: [{ role: 'user', content: prompt(...c) + HINT }], max_tokens: 300 }) });
  const t = await r.text(); if (r.status !== 200) throw new Error(r.status + ' ' + t.slice(0, 100));
  const s = JSON.parse(t).result.response; return typeof s === 'object' ? s : JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
} });
const models = [groq('openai/gpt-oss-120b'), groq('openai/gpt-oss-20b'), gem('GEMINI_KEY_PAID', 'gemini-3.5-flash-lite'), gem('GEMINI_KEY_PAID', 'gemini-3.1-flash-lite'), cf('@cf/meta/llama-3.3-70b-instruct-fp8-fast')].filter(m => m.key);
const out = {};
for (const m of models) {
  const res = [], ms = [];
  for (let i = 0; i < C.length; i++) {
    const s = Date.now();
    try { const v = await m.run(C[i]); res.push({ ok: v.ok === true, ex: String(v.spiegazione || '') }); } catch (e) { res.push({ err: String(e.message).slice(0, 100) }); }
    ms.push(Date.now() - s); await sleep(400);
  }
  out[m.name] = { res, ms }; console.log('done', m.name);
}
const q = (a, p) => { a = [...a].sort((x, y) => x - y); return a[Math.floor(p * (a.length - 1))]; };
let md = `Cases: ${C.length} (${EXP.filter(x => x !== null).length} scored)\n\n| model | correct | errors | median ms | p90 ms |\n|---|---|---|---|---|\n`;
for (const [k, v] of Object.entries(out)) {
  let right = 0, err = 0; v.res.forEach((r, i) => { if (r.err) err++; else if (EXP[i] !== null && r.ok === EXP[i]) right++; });
  md += `| ${k} | ${right}/${EXP.filter(x => x !== null).length} | ${err} | ${q(v.ms, .5)} | ${q(v.ms, .9)} |\n`;
}
md += '\nWrong verdicts:\n';
for (const [k, v] of Object.entries(out)) v.res.forEach((r, i) => { if (!r.err && EXP[i] !== null && r.ok !== EXP[i]) md += `- ${k}: "${C[i][2]}" (${C[i][1][0]}) -> said ${r.ok ? 'OK' : 'WRONG'}, expected ${EXP[i] ? 'OK' : 'WRONG'}. ${r.ex}\n`; });
for (const [k, v] of Object.entries(out)) v.res.forEach((r, i) => { if (r.err) md += `- ${k}: case ${i} error ${r.err}\n`; });
console.log(md); if (E.GITHUB_STEP_SUMMARY) fs.appendFileSync(E.GITHUB_STEP_SUMMARY, md);
