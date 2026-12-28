// Ping test: la stessa richiesta del giudice di Make n Break con le due chiavi gratuite e con quella a pagamento.
const SITO = 'https://qfortuna.github.io/apps/makebreak/';
const testo = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u + ' ' + r.status); return r.text(); };
const apostrofo = t => t.trim().replace(/'/g, '\u2019');
const worker = await testo('https://raw.githubusercontent.com/QFortuna/apps/claude/dreamy-wozniak-2cv40f/makebreak/worker/worker.js');
const ISTRUZIONI = new Function('return ' + worker.match(/const ISTRUZIONI = ([\s\S]*?);\n\nfunction/)[1])();
const voci = async f => (await testo(SITO + f)).split('`')[1].trim().split(/[;\n]/).map(apostrofo);
const modi = await voci('modi.js'), significati = await voci('significati.js');
const lunghe = new Map((await testo(SITO + 'spiegazioni.js')).split('`')[1].trim().split('\n').map(x => x.split('|').map(apostrofo)).map(c => [c[0], c[1]]));

// [modo di dire, risposta dello studente, esito atteso]
const CASI = [
  ['essere al verde', 'vuol dire che non ho più soldi', 'giusta'],
  ['in bocca al lupo', 'si dice per augurare buona fortuna a qualcuno', 'giusta'],
  ['costare un occhio della testa', 'vuol dire che mi fa male un occhio', 'sbagliata'],
  ['toccare ferro', 'toccare un pezzo di metallo', 'sbagliata'],
  ['avere le carte in regola', 'giocare secondo le regole', 'sbagliata'],
  ['essere al verde', 'essere invidioso di qualcuno', 'sbagliata'],
  ['in bocca al lupo', 'eh, auguri, buona fortuna per l esame', 'giusta'],
  ['costare un occhio della testa', 'è molto molto caro', 'giusta'],
  ['essere al verde', 'non lo so', 'sbagliata'],
  ['toccare ferro', 'fare un gesto per non avere sfortuna', 'giusta'],
];
const corpo = ([modo, risposta]) => {
  const m = apostrofo(modo), s = significati[modi.indexOf(m)];
  if (!s) throw new Error('modo di dire non in elenco: ' + modo);
  const significato = s + (lunghe.has(m) ? '\nSpiegazione: ' + lunghe.get(m) : '');
  return { systemInstruction: { parts: [{ text: ISTRUZIONI }] },
    contents: [{ role: 'user', parts: [{ text: `Modo di dire: ${m}\nSignificato: ${significato}\nRisposta dello studente: «${risposta}»` }] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: { type: 'OBJECT',
      properties: { giusto: { type: 'BOOLEAN' }, vicino: { type: 'BOOLEAN' }, motivo: { type: 'STRING' } }, required: ['giusto', 'vicino', 'motivo'] } } };
};
const CHIAVI = [['pagata', process.env.GEMINI_KEY_PAID]].filter(k => k[1]);
const MODELLI = [['gemini-3.5-flash-lite', 2], ['gemini-3.1-flash-lite', 2]]; // [modello, giri sui casi]
const pausa = ms => new Promise(r => setTimeout(r, ms));
const righe = [];
for (const [modello, giri] of MODELLI) for (let g = 0; g < giri; g++) for (const [i, caso] of CASI.entries()) {
  // si ruota l'ordine delle chiavi, così nessuna parte sempre per prima
  for (let j = 0; j < CHIAVI.length; j++) {
    const [nome, chiave] = CHIAVI[(i + j) % CHIAVI.length];
    const dati = corpo(caso);
    if (nome === 'pagata') dati.generationConfig.maxOutputTokens = 600; // come fa il Worker
    const riga = { modello, chiave: nome, caso: i + 1, atteso: caso[2] };
    const t0 = performance.now();
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modello}:generateContent`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': chiave }, signal: AbortSignal.timeout(30000), body: JSON.stringify(dati) });
      const j2 = await r.json();
      riga.ms = Math.round(performance.now() - t0); riga.http = r.status;
      if (!r.ok) riga.errore = String(j2.error?.status || '');
      else {
        const c = j2.candidates?.[0], u = j2.usageMetadata || {};
        riga.tok = [u.promptTokenCount, u.thoughtsTokenCount || 0, u.candidatesTokenCount];
        const t = (c?.content?.parts || []).map(p => p.text || '').join('');
        try { const v = JSON.parse(t); riga.esito = v.giusto ? 'giusta' : v.vicino ? 'vicina' : 'sbagliata'; riga.motivo = v.motivo; }
        catch { riga.errore = 'JSON ' + c?.finishReason; }
      }
    } catch (e) { riga.ms = Math.round(performance.now() - t0); riga.errore = e.name; }
    righe.push(riga);
    console.log(JSON.stringify(riga));
    await pausa(3000);
  }
}
// le annotazioni si leggono dall'API anche senza scaricare il registro
for (const [modello] of MODELLI) for (const [nome] of CHIAVI) {
  const r = righe.filter(x => x.modello === modello && x.chiave === nome).map(({ modello, chiave, ...x }) => x);
  console.log(`::notice title=${modello} ${nome}::` + r.map(x => JSON.stringify(x).replace(/%/g, '%25')).join('%0A'));
}
