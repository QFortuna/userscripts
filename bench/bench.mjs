// Speed benchmark of the Lampo verdict (same prompt/schema as worker/src/index.js judgePrompt).
// Every minute for DURATION minutes, each contender gets the same test case. Prints median/p90/min/max and errors.
const E = process.env, DUR = +(E.DURATION_MIN || 5);
const CASES = [
  { n: 'Ho visto Maria ieri.', it: ['Ho visto Maria ieri.'], said: 'Ho visto a Maria ieri.' },
  { n: 'Se avessi tempo, verrei con te.', it: ['Se avessi tempo, verrei con te.'], said: 'Se avessi tempo, verrei con te.' },
  { n: 'Ne ho mangiati tre.', it: ['Ne ho mangiati tre.'], said: 'Ho mangiato tre.' },
  { n: 'Non mi piace il caffè.', it: ['Non mi piace il caffè.'], said: 'Non mi piace il caffè.' },
  { n: 'Penso che lui sia stanco.', it: ['Penso che lui sia stanco.'], said: 'Penso che lui è stanco.' },
];
const prompt = c => 'A learner of Italian had to say this sentence aloud in Italian.\n' +
  'Prompt (russo): ' + c.n + '\nAccepted Italian versions:\n- ' + c.it.join('\n- ') + '\n' +
  'What the learner actually said (verbatim transcript, mistakes kept on purpose): ' + c.said + '\n\n' +
  'Decide if it is correct: the same meaning as the prompt, and grammatically correct natural Italian. ' +
  'The accepted versions are only examples: a different wording is fine, and so is an optional extra word (e.g. a demonstrative or pronoun) when the sentence stays fully correct and keeps the same meaning. But a word the grammar requires must be there (article, preposition, clitic such as si or ne, auxiliary, negation), and a word that does not belong must not be there (e.g. an extra preposition: "ho visto a Maria"): each of those is a mistake. Never mark wrong only because it differs from the accepted versions. Ignore capitalisation, punctuation, missing accents and tiny transcription noise. ' +
  'Any real grammar mistake (agreement, article, preposition, tense, mood, word order, wrong word) makes it wrong. ' +
  'Write "spiegazione" in Italian (simple, clear): if wrong, one short sentence naming the exact mistake and the right form, with the standard grammar terms; if right, an empty string.';
const expectOk = [false, true, false, true, false];
const JSONHINT = '\nReply ONLY with JSON: {"ok": boolean, "spiegazione": string}';

const gem = (keyEnv, model) => ({ name: `gemini ${model} [${keyEnv.replace('GEMINI_KEY_', '')}]`, key: E[keyEnv], run: async c => {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': E[keyEnv] }, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt(c) }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' }, spiegazione: { type: 'STRING' } }, required: ['ok', 'spiegazione'] } } }) });
  const t = await r.text(); if (r.status !== 200) throw new Error(r.status + ' ' + t.slice(0, 100));
  return JSON.parse(JSON.parse(t).candidates[0].content.parts.map(p => p.text || '').join('')).ok;
} });
const oai = (label, url, keyEnv, model) => ({ name: `${label} ${model}`, key: E[keyEnv], run: async c => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + E[keyEnv] }, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ model, temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt(c) + JSONHINT }] }) });
  const t = await r.text(); if (r.status !== 200) throw new Error(r.status + ' ' + t.slice(0, 100));
  return JSON.parse(JSON.parse(t).choices[0].message.content).ok;
} });
const anth = model => ({ name: 'anthropic ' + model, key: E.ANTHROPIC_API_KEY, run: async c => {
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': E.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ model, max_tokens: 300, temperature: 0, messages: [{ role: 'user', content: prompt(c) + JSONHINT }] }) });
  const t = await r.text(); if (r.status !== 200) throw new Error(r.status + ' ' + t.slice(0, 100));
  const s = JSON.parse(t).content[0].text; return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)).ok;
} });
const cf = model => ({ name: 'cloudflare-ai ' + model, key: (E.CLOUDFLARE_AI_TOKEN || E.CLOUDFLARE_API_TOKEN) && E.CLOUDFLARE_ACCOUNT_ID, run: async c => {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${E.CLOUDFLARE_ACCOUNT_ID}/ai/run/${model}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (E.CLOUDFLARE_AI_TOKEN || E.CLOUDFLARE_API_TOKEN) }, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ messages: [{ role: 'user', content: prompt(c) + JSONHINT }], max_tokens: 300 }) });
  const t = await r.text(); if (r.status !== 200) throw new Error(r.status + ' ' + t.slice(0, 100));
  const s = JSON.parse(t).result.response; return typeof s === 'object' ? s.ok : JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)).ok;
} });

const all = [];
for (const k of ['GEMINI_KEY_FREE1', 'GEMINI_KEY_FREE2', 'GEMINI_KEY_PAID']) for (const m of ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']) all.push(gem(k, m));
let groqModels = ['openai/gpt-oss-20b'];
if (E.GROQ_KEY) { try { const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { authorization: 'Bearer ' + E.GROQ_KEY } }); const ids = (await r.json()).data.map(m => m.id); console.log('Groq models:', ids.join(', ')); groqModels = ids.filter(i => /gpt-oss|llama|qwen|kimi/i.test(i) && !/guard|whisper|tts|safeguard/i.test(i)).slice(0, 6); } catch (e) { console.log('Groq list failed', e.message); } }
if (E.CLOUDFLARE_AI_TOKEN) { try { const r = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers: { authorization: 'Bearer ' + E.CLOUDFLARE_AI_TOKEN } }); console.log('CF AI token verify:', r.status, (await r.text()).slice(0, 150)); } catch (e) { console.log('CF verify failed', e.message); } } else console.log('CLOUDFLARE_AI_TOKEN: not set');
for (const m of groqModels) all.push(oai('groq', 'https://api.groq.com/openai/v1/chat/completions', 'GROQ_KEY', m));
all.push(
  anth('claude-haiku-5-5'), cf('@cf/meta/llama-3.3-70b-instruct-fp8-fast'));
const live = all.filter(x => x.key), skipped = all.filter(x => !x.key).map(x => x.name);
console.log('Contenders:', live.map(x => x.name).join(' | ')); console.log('Skipped (no key):', skipped.join(' | ') || '-');
const res = Object.fromEntries(live.map(x => [x.name, { ms: [], err: [], right: 0, n: 0 }]));
for (let i = 0; i < DUR; i++) {
  const t0 = Date.now(), c = CASES[i % CASES.length];
  await Promise.all(live.map(async x => { const s = Date.now(), r = res[x.name]; try { const ok = await x.run(c); r.ms.push(Date.now() - s); r.n++; if (ok === expectOk[i % CASES.length]) r.right++; } catch (e) { r.err.push(String(e.message).slice(0, 120)); r.ms.push(Date.now() - s); } }));
  console.log('round', i + 1, 'done'); if (i < DUR - 1) await new Promise(r => setTimeout(r, Math.max(0, 60000 - (Date.now() - t0))));
}
const q = (a, p) => { a = [...a].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(p * a.length))]; };
const rows = Object.entries(res).map(([k, v]) => ({ k, med: q(v.ms, .5), max: Math.max(...v.ms), min: Math.min(...v.ms), v })).sort((a, b) => a.med - b.med);
let md = '| contender | median ms | min | max | correct | errors |\n|---|---|---|---|---|---|\n';
for (const r of rows) md += `| ${r.k} | ${r.med} | ${r.min} | ${r.max} | ${r.v.right}/${DUR} | ${r.v.err.length ? r.v.err.length + ': ' + r.v.err[0] : 0} |\n`;
md += '\nSkipped (no key): ' + skipped.join(', ') + '\n';
console.log(md); if (E.GITHUB_STEP_SUMMARY) (await import('fs')).appendFileSync(E.GITHUB_STEP_SUMMARY, md);
