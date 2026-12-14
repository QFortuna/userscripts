// ==UserScript==
// @name         Claude Lab
// @namespace    https://github.com/QFortuna/userscripts
// @author       Myroslav
// @license      MIT
// @description  EXPERIMENTS, may break. Voice for claude.ai: auto read of replies (spoken, or word by word with RSVP); optional Italian grammar tip and error collection (to a Google Doc) with Gemini; your messages sent to your own spaced-repetition quiz (Google Apps Script); settings in the Tampermonkey menu
// @version      1.70
// @match        https://claude.ai/*
// @homepageURL  https://github.com/QFortuna/userscripts
// @supportURL   https://github.com/QFortuna/userscripts/issues
// @downloadURL  https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js
// @updateURL    https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      generativelanguage.googleapis.com
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @sandbox      raw
// @run-at       document-start
// ==/UserScript==

(function () {
  // the page's own window: needed to change its WebSocket
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  // Claude's own labels, in English and Italian
  const READ_LABEL = /read aloud|leggi ad alta voce/i;
  const SEND_LABEL = /send|submit|invia|retry|riprova|regenerate|rigenera/i;
  const SEND_BUTTON = 'button[aria-label="Send message"], button[aria-label="Invia messaggio"], button[aria-label="Submit"], button[aria-label="Send"]';
  const DICTATE_BUTTON = 'button[data-action="dictate"], button[aria-label="Detta"], button[aria-label="Dictate"]';   // the last two: Claude Code

  const SPEEDS = { slow: 0.8, normal: 1.0, fast: 1.25 };

  const load = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  let speed = parseFloat(load('claude-tts-vel', '1')) || 1;
  let autoMode = parseInt(load('claude-tts-auto', '0'), 10) || 0;   // 0 off (default), 1 voice, 2 RSVP
  let rsvpWpm = parseInt(load('claude-tts-rsvp', '300'), 10) || 300;   // RSVP words per minute
  let emojiOn = load('claude-tts-emoji', '0') === '1';   // 3 emoji when a message is sent (picked by Gemini from the text, random as fallback), off by default

  // =====================================================================
  // --- voice WebSocket: set the reading speed ---
  const OrigWS = W.WebSocket;
  W.WebSocket = function (url, p) {
    let u = String(url);
    if (!/text_to_speech/.test(u)) return p ? new OrigWS(url, p) : new OrigWS(url);
    try {
      const U = new URL(u);
      U.searchParams.set('tts_speed', speed.toFixed(2));
      u = U.toString();
    } catch (e) {}
    return p ? new OrigWS(u, p) : new OrigWS(u);
  };
  W.WebSocket.prototype = OrigWS.prototype;
  Object.assign(W.WebSocket, OrigWS);

  // =====================================================================
  // --- reading state ---
  let ctx = null, audioEnd = 0;
  let stopped = false, reading = false, readButton = null;
  const sources = new Set();

  // checks when the voice has finished; runs only while something is being read
  let endTimer = 0;
  function watchEnd() {
    if (endTimer) return;
    endTimer = setInterval(() => {
      if (reading && ctx && audioEnd && ctx.currentTime > audioEnd + 2) reading = false;
      if (!reading) { clearInterval(endTimer); endTimer = 0; }
    }, 300);
  }

  function newReading(b) {
    stopped = false; reading = true; readButton = b; audioEnd = 0;
    watchEnd();
  }

  function silence() {
    reading = false;
    if (!stopped) {
      stopped = true;
      sources.forEach(s => { try { s.stop(); } catch (e) {} });
      sources.clear();
    }
  }

  function press(b) {
    const r = b.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, view: W, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
    b.dispatchEvent(new PointerEvent('pointerdown', o));
    b.dispatchEvent(new MouseEvent('mousedown', o));
    b.dispatchEvent(new PointerEvent('pointerup', o));
    b.dispatchEvent(new MouseEvent('mouseup', o));
    b.dispatchEvent(new MouseEvent('click', o));
  }

  // =====================================================================
  // --- auto read-aloud starts only after a message you sent in this tab ---
  let waitingReply = false;
  let armWait = () => { waitingReply = true; };   // replaced below by the watcher
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    const ed = e.target.closest && e.target.closest('[contenteditable="true"], textarea');
    const text = ed ? (ed.innerText || ed.value || '').trim() : '';
    if (text) { armWait(); showEmoji(text); checkGrammar(text); }
  }, true);
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('button');
    if (b && SEND_LABEL.test(b.getAttribute('aria-label') || b.textContent || '')) armWait();
    if (b && (b.matches(SEND_BUTTON) || /^(send|submit|invia)/i.test(b.getAttribute('aria-label') || ''))) {   // any send button, also the click made by the script after dictation
      // the message box: the editable field with the most text
      const texts = [...document.querySelectorAll('[contenteditable="true"], textarea')]
        .map(ed => (ed.innerText || ed.value || ed.textContent || '').trim());
      const msg = texts.sort((x, y) => y.length - x.length)[0] || '';
      showEmoji(msg);
      checkGrammar(msg);
    }
  }, true);

  // =====================================================================
  // --- clicks on Claude's read-aloud button ---
  // full stop: silence the audio and also stop Claude's reading
  function stop() {
    const b = readButton;
    silence();
    if (b && b.isConnected && !READ_LABEL.test(b.getAttribute('aria-label') || '')) press(b);
  }
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('button');
    if (!b) return;
    if (e.isTrusted && b === readButton && reading && !stopped) { silence(); return; }
    if (READ_LABEL.test(b.getAttribute('aria-label') || '')) newReading(b);
  }, true);

  // =====================================================================
  // --- audio chunks: needed to stop the voice and know when it ends ---
  const S = W.AudioBufferSourceNode.prototype;
  const origStart = S.start;
  S.start = function (when, ...rest) {
    const res = origStart.call(this, when, ...rest);
    if (stopped) { try { this.stop(); } catch (e) {} return res; }
    try {
      sources.add(this);
      this.addEventListener('ended', () => sources.delete(this));
      const b = this.buffer;
      if (b) {
        ctx = this.context;
        const t0 = Math.max(when || 0, ctx.currentTime);
        audioEnd = Math.max(audioEnd, t0 + b.duration);
      }
    } catch (e) {}
    return res;
  };

  // =====================================================================
  // --- presses the read-aloud button by itself, only for the reply to your message ---
  // The page is checked only while a reply is awaited: from the moment you send
  // until the reply's read-aloud button appears (or 15 minutes pass).
  const seen = new WeakSet();
  let watchTimer = 0, watchPath = '', watchUntil = 0;
  const readButtons = () => [...document.querySelectorAll('button')]
    .filter(b => READ_LABEL.test(b.getAttribute('aria-label') || ''));
  function stopWatch() {
    waitingReply = false;
    if (watchTimer) { clearInterval(watchTimer); watchTimer = 0; }
  }
  armWait = () => {
    waitingReply = true;
    stopRsvp();
    if (!autoMode) return;                       // auto read is off: nothing to watch
    readButtons().forEach(b => seen.add(b));     // buttons that exist now belong to old messages
    watchPath = location.pathname;
    watchUntil = Date.now() + 15 * 60 * 1000;
    if (watchTimer) return;
    watchTimer = setInterval(() => {
      if (!autoMode || !waitingReply || location.pathname !== watchPath && /\/chat\//.test(watchPath) || Date.now() > watchUntil) return stopWatch();
      const list = readButtons();
      const last = list[list.length - 1];        // only the last message in the chat
      if (last && !seen.has(last)) { stopWatch(); if (autoMode === 2) startRsvp(last); else press(last); }
    }, 700);
  };

  // =====================================================================
  // --- RSVP: the reply shown one word at a time, in the middle of the screen ---
  // Tap the word = pause / go on. Tap outside it (or Esc) = close.
  let rsvpBox = null, rsvpTimer = 0;

  // the text of the message that owns this read-aloud button (code blocks left out)
  function messageText(b) {
    const count = el => [...el.querySelectorAll('button')].filter(x => READ_LABEL.test(x.getAttribute('aria-label') || '')).length;
    let el = b;
    const am = b.closest('[data-testid="assistant-message"]');   // Claude Code: the message itself
    if (am) el = am;
    else for (let p = el.parentElement; p && p !== document.body && count(p) <= 1
         && !p.querySelector('[data-testid="user-message"], [contenteditable="true"], textarea'); p = p.parentElement) el = p;
    const BLOCK = 'p,li,h1,h2,h3,h4,h5,h6,div,td,th,blockquote,tr';
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let out = '', lastBlock = null;
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const p = n.parentElement;
      if (!p || p.closest('pre,button,svg,style,script,.sr-only')) continue;
      const blk = p.closest(BLOCK);
      if (out && blk !== lastBlock) out += ' ';
      out += n.textContent;
      lastBlock = blk;
    }
    return out;
  }

  function stopRsvp() {
    clearTimeout(rsvpTimer);
    if (rsvpBox) { rsvpBox.remove(); rsvpBox = null; }
  }

  function startRsvp(b) {
    stopRsvp();
    const words = messageText(b).split(/\s+/).filter(Boolean);
    if (!words.length || !document.body) return;
    // three parts in a grid: the highlighted letter (ORP) is always in the middle of the box, so it never moves
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:2147483647;background:#222;color:#fff;padding:24px 0;border-radius:16px;font:600 42px sans-serif;width:min(90vw,760px);display:grid;grid-template-columns:1fr auto 1fr;align-items:baseline;white-space:pre;overflow:hidden;cursor:pointer;user-select:none';
    const left = document.createElement('span'), pivot = document.createElement('span'), right = document.createElement('span');
    left.style.textAlign = 'right';
    pivot.style.color = '#ff5252';
    box.append(left, pivot, right);
    document.body.appendChild(box);
    rsvpBox = box;
    // ORP: a letter a little left of the middle of the word (punctuation around the word does not count)
    const show = w => {
      const m = w.match(/^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u);
      const core = [...m[2]];
      if (!core.length) { left.textContent = w; pivot.textContent = ''; right.textContent = ''; return; }
      const k = core.length <= 1 ? 0 : core.length <= 5 ? 1 : core.length <= 9 ? 2 : core.length <= 13 ? 3 : 4;
      left.textContent = m[1] + core.slice(0, k).join('');
      pivot.textContent = core[k];
      right.textContent = core.slice(k + 1).join('') + m[3];
    };
    let i = 0, paused = false;
    const delay = w => {
      let d = 60000 / rsvpWpm;
      if (/[.!?…]$/.test(w)) d *= 2.2;          // end of a sentence: a longer pause
      else if (/[,;:]$/.test(w)) d *= 1.6;
      else if (w.length > 9) d *= 1.3;          // long word: a little longer
      return d;
    };
    const step = () => {
      if (rsvpBox !== box) return;
      if (i >= words.length) return stopRsvp();
      const w = words[i++];
      show(w);
      rsvpTimer = setTimeout(step, delay(w));
    };
    box.addEventListener('click', () => {
      paused = !paused;
      if (paused) clearTimeout(rsvpTimer); else step();
    });
    step();
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') stopRsvp(); }, true);
  // a tap outside the word closes it (no keyboard needed)
  document.addEventListener('click', e => { if (rsvpBox && !rsvpBox.contains(e.target)) stopRsvp(); }, true);

  // =====================================================================
  // --- DICTATION (started by you or by Ascolta): Claude's voice stops, so the microphone does not hear it ---
  let dictating = false, startedAt = 0;

  function toast(t, ms) {
    if (!document.body) return;
    const d = document.createElement('div');
    d.textContent = t;
    d.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#222;color:#fff;padding:6px 12px;border-radius:8px;font:14px sans-serif;max-width:90vw;text-align:center';
    document.body.appendChild(d);
    setTimeout(() => d.remove(), ms || 1500);
  }

  // every emoji the browser knows (skin-tone swatches left out), built once on first use
  let EMOJIS = null;
  function randomEmoji() {
    if (!EMOJIS) {
      EMOJIS = [];
      for (let c = 0x1F300; c <= 0x1FAFF; c++) {
        if (c >= 0x1F3FB && c <= 0x1F3FF) continue;
        const ch = String.fromCodePoint(c);
        if (/\p{Emoji_Presentation}/u.test(ch)) EMOJIS.push(ch);
      }
    }
    return EMOJIS[Math.floor(Math.random() * EMOJIS.length)];
  }
  // 3 emoji, big, in the middle of the screen, no background; shown when a message is sent.
  // Gemini looks at the text you sent and picks 3 emoji that picture what it is about (same model chain as the grammar check);
  // with no key, a short text, or no answer in time, they are random
  let lastEmoji = 0;
  function emojiBurst(str) {
    if (!document.body) return;
    const d = document.createElement('div');
    d.textContent = str;
    d.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:2147483647;pointer-events:none;background:none;font:56px sans-serif;line-height:1.2;white-space:nowrap';
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 1500);
  }
  const randomThree = () => randomEmoji() + randomEmoji() + randomEmoji();
  // the first 3 emoji of the answer, or '' if it has none
  function firstThree(s) {
    const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(String(s || ''))].map(x => x.segment) : [...String(s || '')];
    return seg.filter(g => /\p{Extended_Pictographic}/u.test(g)).slice(0, 3).join('');
  }
  function showEmoji(text) {
    if (!emojiOn || !document.body || Date.now() - lastEmoji < 1000) return;
    lastEmoji = Date.now();
    const key = gmGet('geminiKey', '');
    text = (text || '').trim();
    if (!key) { toast('Emoji: random, no Gemini key (Tampermonkey menu)', 4000); return emojiBurst(randomThree()); }
    if (typeof GM_xmlhttpRequest !== 'function' || text.split(/\s+/).length < 4) return emojiBurst(randomThree());
    let done = false, why = '';
    const finish = str => {
      if (done) return; done = true;
      const e = firstThree(str);
      if (!e) toast('Emoji: random' + (why ? ' · ' + why : ''), 5000);   // says why Gemini did not answer
      emojiBurst(e || randomThree());
    };
    const timer = setTimeout(() => { why = why || 'no answer in 12s'; finish(''); }, 12000);   // never keep the screen waiting
    const ask = m => {
      while (m < GEMINI_MODELS.length && isBlocked(GEMINI_MODELS[m])) m++;
      if (m >= GEMINI_MODELS.length || done) { why = why || 'all models failed'; return finish(''); }
      GM_xmlhttpRequest({
        method: 'POST',
        url: 'https://generativelanguage.googleapis.com/v1beta/models/' + GEMINI_MODELS[m] + ':generateContent',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        data: JSON.stringify({
          contents: [{ parts: [{ text: 'Pick exactly 3 emoji that together picture, visually, what this text is about (its subject or situation, not its grammar). Answer with the 3 emoji only.\n\nText:\n' + text.slice(0, 2000) }] }],
          generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: { emoji: { type: 'STRING' } }, required: ['emoji'] } },
        }),
        timeout: 6000,
        onload: r => {
          try {
            if (r.status === 429 && /PerDay/i.test(r.responseText || '')) blockModel(GEMINI_MODELS[m]);
            if (r.status !== 200) { why = GEMINI_MODELS[m].replace('gemini-', '') + ' ' + r.status; return ask(m + 1); }   // limit, busy, retired model: the next one
            clearTimeout(timer);
            finish(JSON.parse(JSON.parse(r.responseText).candidates[0].content.parts[0].text).emoji);
          } catch (e) { clearTimeout(timer); why = 'unreadable answer'; finish(''); }
        },
        onerror: () => { clearTimeout(timer); why = 'no connection'; finish(''); },
        ontimeout: () => { why = GEMINI_MODELS[m].replace('gemini-', '') + ' timeout'; ask(m + 1); },
      });
    };
    ask(0);
  }

  const dictateButton = () => document.querySelector(DICTATE_BUTTON);

  // the microphone must not hear Claude's voice
  function stopReading() {
    if (reading && !stopped) stop();
  }

  document.addEventListener('click', e => {
    if (e.isTrusted && e.target.closest && e.target.closest(DICTATE_BUTTON)) {
      dictating = !dictating;
      if (dictating) { startedAt = Date.now(); stopReading(); }
    }
  }, true);

  // dictation started by the Ascolta script: stop the voice here too
  document.addEventListener('click', e => {
    if (!e.isTrusted && document.documentElement.dataset.ascolta && e.target.closest && e.target.closest(DICTATE_BUTTON)) stopReading();
  }, true);

  // =====================================================================
  // --- GRAMMAR TIP: your Italian message checked by Gemini; only the one correction worth knowing is shown ---
  // The key is kept in Tampermonkey's storage (not in the page, not in the code), so updates keep it.
  const GM_OK = typeof GM_getValue === 'function' && typeof GM_setValue === 'function';
  const gmGet = (k, d) => GM_OK ? GM_getValue(k, d) : d;
  const gmSet = (k, v) => { if (GM_OK) GM_setValue(k, v); };
  let grammarOn = gmGet('grammarOn', false);
  // error collection: every error Gemini finds is sent to a Google Doc (see apps-script/errors-doc.gs)
  let collectOn = gmGet('collectOn', false);
  // quiz: the text of every message goes as it is to your quiz (apps-script/quiz.gs); a Claude task finds the errors at night
  let quizOn = gmGet('quizOn', false);
  // cheap and fast models, tried in order: if Google refuses one (retired, not for new users), the next is used
  // the smartest free models first (20 requests a day each), then the Flash-Lite ones (500 a day)
  const GEMINI_MODELS = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
  // a model whose daily limit is used up is skipped until the limit resets (09:00 Rome time), so no waiting for it
  function nextReset() {
    const now = new Date();
    const rome = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Rome' }));
    const next = new Date(rome); next.setHours(9, 0, 0, 0);
    if (next <= rome) next.setDate(next.getDate() + 1);
    return now.getTime() + (next - rome);
  }
  const blockedModels = () => { try { return JSON.parse(gmGet('modelBlocked', '{}')); } catch (e) { return {}; } };
  const isBlocked = name => (blockedModels()[name] || 0) > Date.now();
  function blockModel(name) { const b = blockedModels(); b[name] = nextReset(); gmSet('modelBlocked', JSON.stringify(b)); }
  let lastCheck = 0, lastText = '';

  // text with [[wrong=>right]] parts -> plain text; each wrong part is underlined (works on black and white screens)
  // and the right words stand right under it, centred and a little bigger
  function marked(line) {
    const el = document.createElement('div');
    el.style.cssText = 'margin:6px 0';
    line.split(/(\[\[.*?\]\])/).forEach(part => {
      if (!part) return;
      const m = part.match(/^\[\[(.*)\]\]$/);
      if (!m) { el.append(part); return; }
      const pair = m[1].split('=>');
      const u = document.createElement('u');
      u.textContent = pair[0].trim();
      u.style.cssText = 'text-decoration-thickness:3px;text-underline-offset:6px';
      const right = (pair[1] || '').trim();
      if (!right) { el.appendChild(u); return; }
      const box = document.createElement('span');
      box.style.cssText = 'display:inline-flex;flex-direction:column;align-items:center';
      const fix = document.createElement('span');
      fix.textContent = right;
      fix.style.cssText = 'font-size:1.2em;margin-top:10px;white-space:nowrap';
      box.append(u, fix);
      el.appendChild(box);
    });
    return el;
  }

  // a few words of your text with the mistake underlined and the right words right under it (see marked).
  // White box, black text and border: clear on e-ink. Middle of the screen, 10 seconds.
  function grammarCard(wrong) {
    if (!document.body) return;
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:2147483647;pointer-events:none;background:#fff;color:#000;border:3px solid #000;padding:20px 28px;border-radius:16px;text-align:left;font:32px sans-serif;line-height:1.4;white-space:nowrap';
    d.append(marked(wrong));
    document.body.appendChild(d);
    // each sentence stays on one line: if the box is wider than the screen, the text gets smaller (down to 12 px)
    const avail = (W.innerWidth || 800) * 0.94, width = d.getBoundingClientRect().width;
    if (width > avail) d.style.fontSize = Math.max(12, Math.floor(32 * avail / width)) + 'px';
    setTimeout(() => d.remove(), 10000);
  }

  // --- ERROR COLLECTION: all the errors in one message, with the sentence around them, appended to a Google Doc ---
  // The Doc is written by a small Google Apps Script of yours (apps-script/errors-doc.gs): a userscript cannot write to Drive by itself.
  const COLLECT_PROMPT =
      'ALSO fill the field "errors": the list of EVERY real error in the text, not only the typical ones for Slavic speakers. '
    + 'The learner speaks Russian and Ukrainian, so mark with l1 = true the errors that come from those languages '
    + '(articles missing or wrong, prepositions, verb tense and aspect, word order, literal translations).\n'
    + 'The text was dictated by voice: ignore punctuation, capital letters, and words that look like a speech-recognition mistake (a similar-sounding word).\n'
    + 'For each error:\n'
    + '- sentence: the whole sentence of the text where the error is, copied exactly as written (this is the context).\n'
    + '- wrong: the wrong words, as written. Always take the whole verb group (for example "ho andato", not just "ho") or the whole noun phrase with its article, so that the same error is written the same way every time.\n'
    + '- right: the right words that replace them, covering the same words as wrong.\n'
    + '- rule: the rule in one short plain sentence in Italian, with no technical words if possible.\n'
    + '- level: the CEFR level at which this rule is taught: A1, A2, B1, B2, C1 or C2. Do not put everything in A1. Use this syllabus: '
    + 'A1 = gender and number of nouns and articles, agreement noun-adjective, present indicative, essere/avere, the auxiliary of the passato prossimo, simple prepositions, c\'è/ci sono, mi piace/mi piacciono, negation, word order. '
    + 'A2 = preposizioni articolate, imperfetto vs passato prossimo, direct and indirect object pronouns, reflexive verbs, simple future, present conditional, comparatives. '
    + 'B1 = combined pronouns, ne/ci, relative pronouns (che, cui, il quale), congiuntivo presente and passato, trapassato prossimo, agreement of participle and pronouns, text connectors. '
    + 'B2 = congiuntivo imperfetto and trapassato, periodo ipotetico, passato remoto, passive form, indirect speech, gerund and implicit clauses, connectors. '
    + 'C1 = dislocations, cleft sentences, past participle and past gerund, complex negations, word derivation. '
    + 'C2 = nuances of meaning suited to the context.\n'
    + '- kind: "grammar", "lexicon" (a wrong or unnatural word) or "style".\n'
    + '- l1: true or false, as said above.\n'
    + 'Never list the same mistake twice with a different extent (for example "affitto" and "biglietto del treno" from one wrong article: choose one entry per mistake). If there are no errors, errors = []. Do not invent errors: when unsure, leave it out.\n\n';
  const COLLECT_SCHEMA = {
    type: 'OBJECT',
    properties: {
      lang: { type: 'STRING' },
      fragment: { type: 'STRING' },
      errors: { type: 'ARRAY', items: { type: 'OBJECT',
        properties: { sentence: { type: 'STRING' }, wrong: { type: 'STRING' }, right: { type: 'STRING' }, rule: { type: 'STRING' },
                      level: { type: 'STRING' }, kind: { type: 'STRING' }, l1: { type: 'BOOLEAN' } },
        required: ['sentence', 'wrong', 'right', 'rule', 'level', 'kind', 'l1'] } },
    },
    required: ['lang', 'fragment', 'errors'],
  };

  function sendErrors(errors, url, token, via) {
    const list = errors.filter(e => e && e.wrong && e.right && e.wrong.trim() !== e.right.trim()).slice(0, 30);
    if (!list.length) return;
    GM_xmlhttpRequest({
      method: 'POST',
      url,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // plain text: Apps Script web apps do not answer CORS preflight
      data: JSON.stringify({ token, when: new Date().toISOString(), errors: list }),
      anonymous: true,                                           // no Google cookies: the web app is open to "Anyone", the secret protects it
      timeout: 20000,
      onload: r => {
        let ok = false, why = '';
        try { const j = JSON.parse(r.responseText); ok = j.ok === true; why = j.error || ''; }
        catch (e) { why = 'not JSON: ' + String(r.responseText || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120); }
        toast(ok ? 'Errors saved to the Doc: ' + list.length + (via ? ' · ' + via : '') : 'Collect errors: the Doc did not accept them (' + r.status + ') ' + why, ok ? 5000 : 12000);
      },
      onerror: () => toast('Collect errors: no connection', 8000),
      ontimeout: () => toast('Collect errors: the Doc did not answer', 8000),
    });
  }

  // --- QUIZ: the whole message, as it is, to the spreadsheet of apps-script/quiz.gs (no Gemini, no analysis here) ---
  function sendToQuiz(text) {
    const url = gmGet('quizUrl', ''), token = gmGet('quizToken', '');
    if (!url || !token) return toast('Quiz: set the Quiz URL and the secret in the Tampermonkey menu', 8000);
    if (typeof GM_xmlhttpRequest !== 'function') return toast('Quiz: Tampermonkey request not allowed');
    GM_xmlhttpRequest({
      method: 'POST',
      url,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // plain text: Apps Script web apps do not answer CORS preflight
      data: JSON.stringify({ token, when: new Date().toISOString(), text: text.slice(0, 20000) }),
      anonymous: true,                                           // no Google cookies: the web app is open to "Anyone", the secret protects it
      timeout: 20000,
      onload: r => {
        let ok = false, why = '';
        try { const j = JSON.parse(r.responseText); ok = j.ok === true; why = j.error || ''; }
        catch (e) { why = 'not JSON: ' + String(r.responseText || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120); }
        toast(ok ? 'Text sent to the quiz' : 'Quiz: not accepted (' + r.status + ') ' + why, ok ? 2500 : 12000);
      },
      onerror: () => toast('Quiz: no connection', 8000),
      ontimeout: () => toast('Quiz: the web app did not answer', 8000),
    });
  }

  function checkGrammar(text) {
    if (!grammarOn && !collectOn && !quizOn) return;
    if (Date.now() - lastCheck < 3000 && (!text || text === lastText)) return;   // Enter and click of the same send
    lastCheck = Date.now(); lastText = text;
    // every step says what happens, so a silent failure is visible
    if (!text) return toast('Grammar check: message text not found');
    if (text.split(/\s+/).length < 4) return toast('Grammar check: under 4 words, skipped');
    if (quizOn) sendToQuiz(text);
    if (!grammarOn && !collectOn) return;
    const key = gmGet('geminiKey', '');
    if (!key) return toast('Grammar check: no Gemini key (Tampermonkey menu)');
    if (typeof GM_xmlhttpRequest !== 'function') return toast('Grammar check: Tampermonkey request not allowed');
    const collectUrl = gmGet('collectUrl', ''), collectToken = gmGet('collectToken', '');
    const collect = collectOn && !!collectUrl && !!collectToken;
    if (collectOn && !collect) toast('Collect errors: set the Doc URL and the secret in the Tampermonkey menu', 8000);
    if (!grammarOn && !collect) return;
    toast(collect ? 'Grammar check + collecting errors…' : 'Grammar check…');
    const prompt = 'You check the Italian of a learner at level B2.\n\n'
      + 'Task: find the one serious real error of grammar or word choice for a B2 learner. Ignore minor errors that do not matter at B2.\n\n'
      + 'Ignore punctuation, capital letters and style.\n\n'
      + 'If several errors compete, pick the one the learner is most likely to repeat.\n\n'
      + 'Answer with two fields:\n'
      + '- lang: "it" if the text is mainly Italian, otherwise "other".\n'
      + '- fragment: a short piece of the text, copied exactly as written, with just enough words around the error to understand it (about 3 to 8 words). Write the wrong words and the right words together in double square brackets, joined by =>, like [[wrong words=>right words]]. Mark only the words that change. Use "" if there is no serious error.\n\n'
      + 'Example: for "Non so se ho composto gli errori o no" write "se ho [[composto gli errori=>fatto errori]] o no".\n\n'
      + 'Remember: one short fragment only, or "" if there is no serious error.\n\n'
      + (collect ? COLLECT_PROMPT : '') + 'Text:\n' + text;
    const t0 = Date.now();
    const skips = [];   // models that were skipped and why, shown in the toast
    const skip = (m, why) => skips.push(GEMINI_MODELS[m].replace('gemini-', '') + ' ' + why);
    ask(0, 0, false);
    function ask(m, tries, noThink) {
    while (m < GEMINI_MODELS.length && isBlocked(GEMINI_MODELS[m])) { skip(m, 'daily limit'); m++; }
    if (m >= GEMINI_MODELS.length) return toast('Grammar check: daily limit reached on all models', 8000);
    GM_xmlhttpRequest({
      method: 'POST',
      url: 'https://generativelanguage.googleapis.com/v1beta/models/' + GEMINI_MODELS[m] + ':generateContent',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      data: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          // medium thinking: catches more errors than the default without the long wait of "high" (only when collecting and not on hydrogen, which is strong enough; dropped if the model rejects it)
          ...(collect && !noThink && !/hydrogen/.test(GEMINI_MODELS[m]) ? { thinkingConfig: { thinkingLevel: 'medium' } } : {}),
          responseSchema: collect ? COLLECT_SCHEMA : { type: 'OBJECT', properties: { lang: { type: 'STRING' }, fragment: { type: 'STRING' } }, required: ['lang', 'fragment'] },
        },
      }),
      timeout: collect ? 45000 : 15000,
      onload: r => {
        try {
          if (r.status !== 200) {
            let msg = '';
            try { msg = JSON.parse(r.responseText).error.message; } catch (e) {}
            // this model does not accept the thinking setting: same model again without it
            if (r.status === 400 && /think/i.test(msg) && collect && !noThink) return ask(m, tries, true);
            // model retired or not offered to this key: try the next one
            if ((r.status === 404 || /no longer available|not found|not supported/i.test(msg)) && m + 1 < GEMINI_MODELS.length) { skip(m, r.status); return ask(m + 1, 0, false); }
            // the daily limit of this model is used up: skip it until tomorrow and go to the next one
            if (r.status === 429 && /PerDay/i.test(r.responseText || '')) { blockModel(GEMINI_MODELS[m]); skip(m, 'daily limit'); return ask(m + 1, 0, false); }
            // too busy ("high demand"): wait and try again, then try the other model
            if (r.status === 429 || r.status >= 500) {
              if (tries < 2) return setTimeout(() => ask(m, tries + 1, noThink), 2000 * (tries + 1));
              if (m + 1 < GEMINI_MODELS.length) { skip(m, 'busy ' + r.status); return ask(m + 1, 0, false); }
            }
            toast('Grammar check: error ' + r.status + (msg ? ' — ' + msg.slice(0, 200) : ''), 12000);
            return;
          }
          // which model answered, how it was asked and how long it took: shown in the toasts
          const via = GEMINI_MODELS[m] + (collect && !noThink && !/hydrogen/.test(GEMINI_MODELS[m]) ? ' (thinking medium)' : '') + ' · ' + Math.round((Date.now() - t0) / 1000) + 's' + (skips.length ? ' · skipped: ' + skips.join(', ') : '');
          const out = JSON.parse(JSON.parse(r.responseText).candidates[0].content.parts[0].text);
          if (out.lang === 'other') return toast('Grammar check: not Italian, skipped');
          const wrong = (out.fragment || '').trim();
          if (grammarOn && wrong) grammarCard(wrong);   // no serious error: nothing is shown
          if (collect && out.errors && out.errors.length) sendErrors(out.errors, collectUrl, collectToken, via);
          else if (!wrong) toast('Grammar check: no errors found · ' + via, 5000);   // silence would look like a failure
        } catch (e) { toast('Grammar check: unreadable answer', 8000); }
      },
      onerror: () => toast('Grammar check: no connection', 8000),
      ontimeout: () => {                 // no answer in time: try the other model once, then give up
        if (m + 1 < GEMINI_MODELS.length) { skip(m, 'timeout'); return ask(m + 1, 0, false); }
        toast('Grammar check: Google did not answer (busy or slow connection)', 8000);
      },
    });
    }
  }

  // =====================================================================
  // --- settings in the Tampermonkey menu ---
  const AUTO_STEPS = [[0, 'Off'], [1, 'Voice'], [2, 'RSVP']];
  const RSVP_STEPS = [[200, '200'], [300, '300'], [400, '400'], [500, '500']];
  const SPEED_STEPS = [[SPEEDS.slow, 'Slow'], [SPEEDS.normal, 'Normal'], [SPEEDS.fast, 'Fast']];
  const next = (steps, v) => steps[(steps.findIndex(x => x[0] === v) + 1) % steps.length];
  const labelOf = (steps, v) => (steps.find(x => x[0] === v) || steps[0])[1];
  const onOff = v => v ? 'On' : 'Off';

  const MENU = [
    { label: 'Auto read', value: () => labelOf(AUTO_STEPS, autoMode),
      click: () => { autoMode = next(AUTO_STEPS, autoMode)[0]; save('claude-tts-auto', autoMode); } },
    { label: 'RSVP speed', value: () => labelOf(RSVP_STEPS, rsvpWpm) + ' wpm',
      click: () => { rsvpWpm = next(RSVP_STEPS, rsvpWpm)[0]; save('claude-tts-rsvp', rsvpWpm); } },
    { label: 'Emoji on send', value: () => onOff(emojiOn),
      click: () => { emojiOn = !emojiOn; save('claude-tts-emoji', emojiOn ? '1' : '0'); } },
    { label: 'Grammar check', value: () => onOff(grammarOn),
      click: () => { grammarOn = !grammarOn; gmSet('grammarOn', grammarOn); } },
    { label: 'Collect errors', value: () => onOff(collectOn),
      click: () => { collectOn = !collectOn; gmSet('collectOn', collectOn); } },
    { label: 'Doc URL', value: () => gmGet('collectUrl', '') ? '✓ set' : 'not set',
      click: () => {
        const k = W.prompt('Web app URL of your Apps Script (ends with /exec). Empty = remove it.', '');
        if (k !== null) gmSet('collectUrl', k.trim());
      } },
    { label: 'Doc secret', value: () => gmGet('collectToken', '') ? '✓ set' : 'not set',
      click: () => {
        const k = W.prompt('The secret printed by setup() in the Apps Script (kept only in Tampermonkey). Empty = remove it.', '');
        if (k !== null) gmSet('collectToken', k.trim());
      } },
    { label: 'Send text to quiz', value: () => onOff(quizOn),
      click: () => { quizOn = !quizOn; gmSet('quizOn', quizOn); } },
    { label: 'Quiz URL', value: () => gmGet('quizUrl', '') ? '✓ set' : 'not set',
      click: () => {
        const k = W.prompt('Web app URL of quiz.gs (ends with /exec, without ?k=…). Empty = remove it.', '');
        if (k !== null) gmSet('quizUrl', k.trim().replace(/\?.*$/, ''));
      } },
    { label: 'Quiz secret', value: () => gmGet('quizToken', '') ? '✓ set' : 'not set',
      click: () => {
        const k = W.prompt('The secret printed by setup() in quiz.gs (kept only in Tampermonkey). Empty = remove it.', '');
        if (k !== null) gmSet('quizToken', k.trim());
      } },
    { label: 'Gemini key', value: () => gmGet('geminiKey', '') ? '✓ set' : 'not set',
      click: () => {
        const k = W.prompt('Gemini API key (kept only in Tampermonkey). Empty = remove it.', '');
        if (k !== null) gmSet('geminiKey', k.trim());
      } },
    { label: 'Speed', value: () => labelOf(SPEED_STEPS, speed),
      click: () => { speed = next(SPEED_STEPS, speed)[0]; save('claude-tts-vel', speed); } },
  ];

  let menuIds = [];
  function buildMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    menuIds.forEach(id => { try { GM_unregisterMenuCommand(id); } catch (e) {} });
    menuIds = MENU.map(item => GM_registerMenuCommand(item.label + ': ' + item.value(),
      () => { item.click(); buildMenu(); }, { autoClose: false }));
  }
  buildMenu();
})();
