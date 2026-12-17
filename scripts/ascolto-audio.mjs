// Makes the mp3 of every joke in quiz/ascolto/battute.json that has none (or whose text changed).
// Engines, in order: ElevenLabs (flash v2.5, Italian voices of the account, else premade), then Gemini TTS (the newest "tts" model the key sees).
// Env: ELEVEN_KEY, GEMINI_KEY_FREE1, GEMINI_KEY_FREE2, PROVIDER (auto|eleven|gemini), FORCE (1 = redo all). Needs ffmpeg for the Gemini path.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const DIR = 'quiz/ascolto', OUT = DIR + '/audio', IDX = OUT + '/index.json';
const data = JSON.parse(fs.readFileSync(DIR + '/battute.json', 'utf8'));
fs.mkdirSync(OUT, { recursive: true });
const idx = fs.existsSync(IDX) ? JSON.parse(fs.readFileSync(IDX, 'utf8')) : {};
const PROVIDER = process.env.PROVIDER || 'auto', FORCE = process.env.FORCE === '1';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hash = b => crypto.createHash('sha1').update(JSON.stringify(b.righe)).digest('hex').slice(0, 12);
const todo = data.battute.filter(b => FORCE || idx[b.id] !== hash(b) || !fs.existsSync(`${OUT}/${b.id}.mp3`));
console.log('to make:', todo.map(b => b.id).join(', ') || 'nothing');
if (!todo.length) process.exit(0);

// ---- ElevenLabs
const EK = process.env.ELEVEN_KEY;
const PREMADE = { N: 'JBFqnCBsd6RMkjVDRZzb', U: 'onwK4e9ZLuTAKqWW03F9', D: 'EXAVITQu4vr4xnSDxMaL' };   // George, Daniel, Sarah (multilingual, work on every plan)
let elVoices = null, elLeft = null;
async function elInit() {
  if (elVoices) return true;
  if (!EK) return false;
  try {
    const sub = await (await fetch('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': EK } })).json();
    elLeft = (sub.character_limit || 0) - (sub.character_count || 0);
    console.log('ElevenLabs tier:', sub.tier, 'characters left:', elLeft);
    const vs = (await (await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': EK } })).json()).voices || [];
    const it = vs.filter(v => /^it/.test((v.labels && (v.labels.language || '')) || '') || (v.verified_languages || []).some(l => l.language === 'it'));
    const pick = g => (it.find(v => v.labels && v.labels.gender === g) || {}).voice_id;
    elVoices = { N: pick('male') || PREMADE.N, U: pick('male') || PREMADE.U, D: pick('female') || PREMADE.D };
    const male = it.filter(v => v.labels && v.labels.gender === 'male');
    if (male.length > 1) elVoices.U = male[1].voice_id;
    console.log('voices', JSON.stringify(elVoices), 'italian voices in the account:', it.length);
    return elLeft > 0;
  } catch (e) { console.log('ElevenLabs init failed', e.message); return false; }
}
async function elLine(voice, text) {
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_64`, {
    method: 'POST', headers: { 'xi-api-key': EK, 'content-type': 'application/json' },
    body: JSON.stringify({ text, model_id: 'eleven_flash_v2_5', language_code: 'it', voice_settings: { stability: 0.4, similarity_boost: 0.75, style: 0.3, use_speaker_boost: true } }) });
  if (!r.ok) throw new Error('eleven ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return Buffer.from(await r.arrayBuffer());
}
async function elJoke(b) {
  const chars = b.righe.reduce((n, r) => n + r[1].length, 0);
  if (elLeft < chars) throw new Error('not enough ElevenLabs characters left (' + elLeft + ' < ' + chars + ')');
  const bufs = [];
  for (const [who, text] of b.righe) {
    try { bufs.push(await elLine(elVoices[who], text)); }
    catch (e) { if (elVoices[who] !== PREMADE[who]) { console.log('voice refused, premade instead:', e.message); elVoices[who] = PREMADE[who]; bufs.push(await elLine(elVoices[who], text)); } else throw e; }
  }
  elLeft -= chars * 0.5;   // flash costs half a credit per character (conservative)
  return Buffer.concat(bufs);
}

// ---- Gemini TTS
const GKEYS = [process.env.GEMINI_KEY_FREE1, process.env.GEMINI_KEY_FREE2].filter(Boolean);
let gModel = null, gk = 0;
const GV = { N: 'Charon', U: 'Puck', D: 'Kore' };
async function gInit() {
  if (gModel) return true;
  for (const k of GKEYS) {
    try {
      const j = await (await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=' + k)).json();
      const names = (j.models || []).map(m => m.name.replace('models/', '')).filter(n => /tts/i.test(n) && !/pro/i.test(n));
      const all = (j.models || []).map(m => m.name.replace('models/', '')).filter(n => /tts/i.test(n));
      console.log('Gemini TTS models seen:', all.join(', '));
      names.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      gModel = names[0] || all[0]; if (gModel) { console.log('Gemini model:', gModel); return true; }
    } catch (e) { console.log('Gemini list failed', e.message); }
  }
  return false;
}
async function gLine(who, text) {
  const prompt = `Leggi in italiano, con voce naturale e viva, come chi racconta una barzelletta a tavola. Pause brevi, tono giusto per il personaggio. Testo: ${text}`;
  for (let attempt = 0; attempt < 6; attempt++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${gModel}:generateContent?key=${GKEYS[gk % GKEYS.length]}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: GV[who] } } } } }) });
    if (r.status === 429 || r.status >= 500) { gk++; console.log('gemini', r.status, 'retry'); await sleep(15000); continue; }
    const j = await r.json();
    const part = j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts.find(p => p.inlineData);
    if (!part) throw new Error('gemini: no audio ' + JSON.stringify(j).slice(0, 200));
    await sleep(4000);
    return Buffer.from(part.inlineData.data, 'base64');   // PCM s16le 24 kHz mono
  }
  throw new Error('gemini: out of retries');
}
async function gJoke(b) {
  const pcm = [];
  for (const [who, text] of b.righe) { pcm.push(await gLine(who, text)); pcm.push(Buffer.alloc(24000 * 2 * 0.25)); }
  fs.writeFileSync('/tmp/a.pcm', Buffer.concat(pcm));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', '/tmp/a.pcm', '-b:a', '64k', '/tmp/a.mp3']);
  return fs.readFileSync('/tmp/a.mp3');
}

let failed = 0;
for (const b of todo) {
  let buf = null, how = '';
  if (PROVIDER !== 'gemini' && (await elInit())) { try { buf = await elJoke(b); how = 'elevenlabs'; } catch (e) { console.log(b.id, 'ElevenLabs failed:', e.message); } }
  if (!buf && PROVIDER !== 'eleven' && (await gInit())) { try { buf = await gJoke(b); how = 'gemini ' + gModel; } catch (e) { console.log(b.id, 'Gemini failed:', e.message); } }
  if (!buf) { failed++; continue; }
  fs.writeFileSync(`${OUT}/${b.id}.mp3`, buf); idx[b.id] = hash(b);
  fs.writeFileSync(IDX, JSON.stringify(idx, null, 1));
  console.log('OK', b.id, how, buf.length, 'bytes');
}
console.log(failed ? failed + ' jokes without audio (the page reads them with the browser voice)' : 'all done');
