// ==UserScript==
// @name         Claude Lab
// @namespace    https://github.com/QFortuna/userscripts
// @author       Myroslav
// @license      MIT
// @description  EXPERIMENTS, may break. Voice for claude.ai: auto read of replies (spoken, or word by word with RSVP); optional Italian grammar tip with Gemini; your messages sent to your own spaced-repetition quiz (Google Apps Script); settings in the Tampermonkey menu
// @version      208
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
// @connect      workers.dev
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
  let emojiOn = load('claude-tts-emoji', '0') === '1';   // 3 emoji when a message is sent (picked by Gemini from the text, never random), off by default

  let micAgc = load('claude-tts-agc', '0') === '1', micNoise = load('claude-tts-noise', '0') === '1', micEcho = load('claude-tts-aec', '0') === '1';   // filters of the echo's own microphone, all off by default
  let echoOn = load('claude-tts-echo', '0') === '1';   // when you send a message, your own recorded voice is played back to you, off by default
  let rhythmOn = load('claude-tts-rhythm', '1') === '1';   // after a dictated message: how close its rhythm is to a calm, even speaker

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
    if (text) { armWait(); showEmoji(text); checkGrammar(text); echo(); scoreRhythm(); }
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
      echo();
      scoreRhythm();
      noKeyboardUntil = Date.now() + 2500;   // after a tap on send the page puts the cursor back in the box: keep the keyboard closed
      dropFocus();
      [150, 400, 800, 1500].forEach(ms => setTimeout(dropFocus, ms));
    }
  }, true);
  let noKeyboardUntil = 0;
  function dropFocus() {
    const a = document.activeElement;
    if (a && a !== document.body && a.matches && a.matches('[contenteditable="true"], textarea, input')) a.blur();
  }
  document.addEventListener('focusin', e => {
    if (Date.now() < noKeyboardUntil && e.target.matches && e.target.matches('[contenteditable="true"], textarea, input')) e.target.blur();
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
    if (autoMode === 2) {                        // RSVP: no need for the read-aloud button, the reply's own text is used
      const beforeList = replies(), beforeKey = replyKey(beforeList[beforeList.length - 1]), before = beforeList.length;   // the list can be virtualized: the last reply's key tells a new one
      let lastLen = -1, still = 0, ticks = 0;
      const waitToast = null;
      const dropWait = () => { if (waitToast) waitToast.remove(); };
      if (watchTimer) clearInterval(watchTimer);
      watchPath = location.pathname;
      watchUntil = Date.now() + 15 * 60 * 1000;
      watchTimer = setInterval(() => {
        if (autoMode !== 2 || !waitingReply || Date.now() > watchUntil) { dropWait(); return stopWatch(); }
        const list = replies();
        const isNew = list.length > before || (list.length && replyKey(list[list.length - 1]) !== beforeKey);
        if (++ticks === 30 && !isNew) dropWait();
        if (!isNew) return;                      // the reply has not started
        const t = elementText(list[list.length - 1]);
        if (!t) return;
        still = t.length === lastLen && !isGenerating() ? still + 1 : 0;   // finished = no change for ~2 s and no Stop button
        lastLen = t.length;
        if (still >= 3) { dropWait(); stopWatch(); startRsvp(t); }
      }, 700);
      return;
    }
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

  // the text of a reply element (code blocks left out)
  function elementText(el) {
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
    return out.trim();
  }
  // Claude's replies in the page (the site changes its markup now and then: several guesses)
  const REPLY_SEL = '[data-testid="assistant-message"], .font-claude-response, .font-claude-message, [data-is-streaming], [class*="font-claude"]';
  const replies = () => {
    const all = [...document.querySelectorAll(REPLY_SEL)];
    return all.filter(e => !all.some(o => o !== e && o.contains(e)));   // outermost only
  };
  const STOP_LABEL = /stop response|interrompi|stop generating|ferma/i;
  const replyKey = el => el ? (el.getAttribute('data-turn-key') || el.id || '') : '';
  const isGenerating = () => !!document.querySelector('[data-is-streaming="true"]') || [...document.querySelectorAll('button[aria-label]')].some(b => STOP_LABEL.test(b.getAttribute('aria-label')));

  function stopRsvp() {
    clearTimeout(rsvpTimer);
    if (rsvpBox) { rsvpBox.remove(); rsvpBox = null; }
  }

  function startRsvp(b) {
    stopRsvp();
    const words = (typeof b === 'string' ? b : messageText(b)).split(/\s+/).filter(Boolean);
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
    d.dataset.labToast = '1';
    const n = document.querySelectorAll('[data-lab-toast]').length;   // several notices at once: one under the other
    d.style.cssText = 'position:fixed;top:' + (10 + n * 40) + 'px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#222;color:#fff;padding:6px 12px;border-radius:8px;font:14px sans-serif;max-width:90vw;text-align:center';
    document.body.appendChild(d);
    setTimeout(() => d.remove(), ms || 1500);
    return d;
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
  // never random: it waits for Gemini as long as it takes; if no model can answer, a toast says why and no emoji are shown
  let lastEmoji = 0;
  function emojiBurst(str) {
    if (!document.body) return;
    const d = document.createElement('div');
    d.textContent = str;
    d.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:2147483647;pointer-events:none;background:none;font:56px sans-serif;line-height:1.2;white-space:nowrap';
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 1500);
  }
  // the first 3 emoji of the answer, or '' if it has none
  function firstThree(s) {
    const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(String(s || ''))].map(x => x.segment) : [...String(s || '')];
    return seg.filter(g => /\p{Extended_Pictographic}/u.test(g)).slice(0, 3).join('');
  }
  const EMOJI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];   // the emoji use only the two light models, to leave the quota of the others to the grammar check
  function showEmoji(text) {
    if (!emojiOn || !document.body || Date.now() - lastEmoji < 1000) return;
    lastEmoji = Date.now();
    const key = gmGet('geminiKey', '');
    text = (text || '').trim();
    if (!text) return;
    if (!key) return toast('Emoji: no Gemini key (Tampermonkey menu)', 5000);
    if (typeof GM_xmlhttpRequest !== 'function') return toast('Emoji: Tampermonkey request not allowed', 5000);
    let why = '';
    const fail = () => toast('Emoji: no answer from Gemini' + (why ? ' · ' + why : ''), 6000);
    const ask = (m, tries) => {
      while (m < EMOJI_MODELS.length && isBlocked(EMOJI_MODELS[m])) m++;
      if (m >= EMOJI_MODELS.length) return fail();
      const name = EMOJI_MODELS[m].replace('gemini-', '');
      GM_xmlhttpRequest({
        method: 'POST',
        url: 'https://generativelanguage.googleapis.com/v1beta/models/' + EMOJI_MODELS[m] + ':generateContent',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        data: JSON.stringify({
          contents: [{ parts: [{ text: 'Pick exactly 3 emoji that together picture, visually, what this text is about (its subject or situation, not its grammar). Answer with the 3 emoji only.\n\nText:\n' + text.slice(0, 2000) }] }],
          generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: { emoji: { type: 'STRING' } }, required: ['emoji'] } },
        }),
        timeout: 10000,   // after 10 s without an answer, the next model
        onload: r => {
          try {
            const perDay = r.status === 429 && /PerDay/i.test(r.responseText || '');
            if (perDay) blockModel(EMOJI_MODELS[m]);
            if (r.status !== 200) {
              why = name + ' ' + r.status;
              if ((r.status === 429 || r.status >= 500) && !perDay && tries < 2) return setTimeout(() => ask(m, tries + 1), 2000 * (tries + 1));
              return ask(m + 1, 0);   // limit, busy, retired model: the next one
            }
            const e = firstThree(JSON.parse(JSON.parse(r.responseText).candidates[0].content.parts[0].text).emoji);
            if (!e) { why = name + ' gave no emoji'; return ask(m + 1, 0); }
            emojiBurst(e);
          } catch (e) { why = name + ' unreadable answer'; ask(m + 1, 0); }
        },
        onerror: () => { why = 'no connection'; fail(); },
        ontimeout: () => { why = name + ' timeout'; ask(m + 1, 0); },
      });
    };
    ask(0, 0);
  }

  // --- RHYTHM: one percentage after a dictated message ---
  // The reference is the average of four people speaking without a text (answers and interviews), about 3 minutes each, measured with
  // the two functions below, words by the same Whisper as yours (syllables/s, phrase s, pause s, spread):
  //   Mattarella 5.84 2.66 0.63 0.24 (youtube qJ3686nSPlE)    Draghi 5.63 3.27 0.62 0.33 (dw5dhbpO-60)
  //   Alberto Angela 6.07 4.65 0.35 0.29 (O2KYm7HMaAE)        Barbero 5.81 4.44 0.57 0.27 (vLHQS5Lfgo4)
  // The Worker keeps the same four numbers (RITMO_IDEALE), to mark the saved history again on the same scale.
  const IDEAL = { rate: 5.84, phrase: 3.75, pause: 0.54, jumps: 0.28 };   // syllables per second, seconds, seconds, spread of the speed
  const THINKING = 2;   // a silence longer than this (seconds) is you thinking while you dictate: it is not judged
  // where you speak and where you are silent: [start, end] in seconds; a silence of 0.25 s or more is a pause
  function phrasesOf(x, sr) {
    const hop = Math.round(sr * 0.01), size = Math.round(sr * 0.025), n = Math.floor((x.length - size) / hop);
    if (n < 100) return [];
    const db = [];
    for (let k = 0; k < n; k++) {
      let s = 0;
      for (let i = k * hop, e = i + size; i < e; i++) s += x[i] * x[i];
      db.push(10 * Math.log10(s / size + 1e-10));
    }
    const sorted = [...db].sort((a, b) => a - b), top = sorted[Math.floor(n * 0.95)], floor = sorted[Math.floor(n * 0.05)];
    if (top < -55 || top - floor < 12) return [];   // silence or plain noise
    const limit = Math.max(top - 25, floor + (top - floor) * 0.3), found = [];
    for (let k = 0; k < n; k++) {
      if (db[k] < limit) continue;
      const last = found[found.length - 1];
      if (last && k - last[1] < 25) last[1] = k + 1; else found.push([k, k + 1]);
    }
    return found.filter(p => p[1] - p[0] >= 15).map(p => [p[0] / 100, p[1] / 100]);
  }

  const syllables = w => {
    const t = w.toLowerCase();
    const cyr = (t.match(/[аеєиіїоуюяыэё]/g) || []).length;
    if (cyr) return cyr;
    const vowels = (t.match(/[aeiouàèéìíòóùú]/g) || []).length, glides = (t.match(/[cg]i(?=[aou])|[aeoàèéòó][iu](?![aeiou])|[iu](?=[aeoàèéòó])/g) || []).length;
    return Math.max(vowels - glides, 0) + 2 * (t.match(/\d/g) || []).length;
  };

  // words: [start in seconds, word]; only phrases with words in them count (a cough or a noise is not speech)
  function rhythmStats(phrases, words) {
    const said = phrases.map(p => ({ from: p[0], to: p[1], words: [] }));
    for (const [at, word] of words) {
      let best = null, far = 0.5;
      for (const p of said) { const d = Math.max(p.from - at, at - p.to, 0); if (d < far) { far = d; best = p; } }
      if (best) best.words.push([Math.min(Math.max(at, best.from), best.to - 0.01), syllables(word)]);
    }
    const real = said.filter(p => p.words.length);
    const time = real.reduce((s, p) => s + p.to - p.from, 0), count = real.reduce((s, p) => s + p.words.reduce((a, w) => a + w[1], 0), 0);
    if (time < 3 || count < 8) return null;   // too little to judge
    const pauses = real.slice(1).map((p, i) => p.from - real[i].to).filter(s => s <= THINKING).sort((a, b) => a - b);
    const rates = [];   // speed of pieces of about 2.5 s
    for (const p of real) {
      const len = p.to - p.from;
      if (len < 1.2) continue;
      const parts = Math.max(1, Math.round(len / 2.5)), step = len / parts;
      for (let i = 0; i < parts; i++) {
        const a = p.from + i * step;
        rates.push([p.words.filter(w => w[0] >= a && w[0] < a + step).reduce((s, w) => s + w[1], 0) / step, step]);
      }
    }
    const weight = rates.reduce((s, v) => s + v[1], 0), mean = rates.reduce((s, v) => s + v[0] * v[1], 0) / (weight || 1);
    return {
      rate: count / time,
      phrase: time / real.length,
      pause: pauses.length ? (pauses[(pauses.length - 1) >> 1] + pauses[pauses.length >> 1]) / 2 : null,
      jumps: rates.length > 1 && mean ? Math.sqrt(rates.reduce((s, v) => s + (v[0] - mean) ** 2 * v[1], 0) / weight) / mean : null,
    };
  }

  // three marks from 0 to 100 (speed, pauses, evenness), their average, and in words what pulls it down the most
  function rhythmMarks(m) {
    const near = (x, ideal, free, cost) => Math.max(0, 100 - Math.max(0, Math.abs(Math.log(x / ideal)) - free) * cost);
    const marks = [[near(m.rate, IDEAL.rate, 0.1, 200), m.rate > IDEAL.rate ? 'troppo veloce' : 'troppo lento', 'velocita']];
    const long = near(m.phrase, IDEAL.phrase, 0.2, 100), longWords = m.phrase > IDEAL.phrase ? 'poche pause' : 'troppo spezzato';
    if (m.pause !== null) {
      const rest = near(m.pause, IDEAL.pause, 0.2, 100);
      marks.push([(long + rest) / 2, long <= rest ? longWords : m.pause > IDEAL.pause ? 'pause troppo lunghe' : 'pause troppo corte', 'pause']);
    } else if (m.phrase > IDEAL.phrase) marks.push([long, longWords, 'pause']);   // one single short phrase says nothing about your pauses
    if (m.jumps !== null) marks.push([Math.max(0, 100 - Math.max(0, m.jumps / IDEAL.jumps - 1.15) * 100), 'irregolare', 'regolarita']);
    const total = Math.round(marks.reduce((a, b) => a + b[0], 0) / marks.length), worst = marks.reduce((a, b) => (b[0] < a[0] ? b : a));
    return { total, text: total + '%' + (worst[0] < 85 ? ' · ' + worst[1] : ''), parts: Object.fromEntries(marks.map(k => [k[2], Math.round(k[0])])) };
  }

  // --- RHYTHM STATISTICS: the marks are kept by the Worker; the page with the weeks is in Fortuna ---
  const STATS_URL = 'https://qfortuna.github.io/apps/fortuna/#ritmo';
  const WEEK = 7 * 86400000;
  function saveRhythm(url, token, score, m, seconds) {
    const round = v => (v === null ? null : Math.round(v * 100) / 100);
    GM_xmlhttpRequest({ method: 'POST', url, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, anonymous: true, timeout: 20000,
      data: JSON.stringify({ token, azione: 'ritmoSalva', r: { totale: score.total, ...score.parts,
        sillabe: round(m.rate), frase: round(m.phrase), pausa: round(m.pause), salti: round(m.jumps), secondi: round(seconds) } }),
      onload: r => {
        try { if (JSON.parse(r.responseText).ok !== true) return; } catch (e) { return; }
        if (!gmGet('ritmoOfferAt', 0)) gmSet('ritmoOfferAt', Date.now());   // the first offer comes a week after the first saved message
        offerStats();
      },
      onerror: () => {}, ontimeout: () => {} });
  }
  // once a week: a notice that stays until you open the statistics or close it
  let offer = null;
  function offerStats() {
    const last = gmGet('ritmoOfferAt', 0);
    if (!rhythmOn || !last || Date.now() - last < WEEK || (offer && offer.isConnected) || !document.body) return;
    const done = () => { gmSet('ritmoOfferAt', Date.now()); offer.remove(); };
    const button = (text, style, click) => {
      const b = document.createElement('button');
      b.textContent = text; b.type = 'button';
      b.style.cssText = 'background:none;border:0;cursor:pointer;font:14px sans-serif;padding:6px;' + style;
      b.addEventListener('click', e => { e.stopPropagation(); click(); });
      return b;
    };
    offer = document.createElement('div');
    offer.style.cssText = 'position:fixed;right:12px;top:56px;z-index:2147483647;background:#222;color:#fff;padding:4px 8px;border-radius:10px;display:flex;align-items:center;gap:4px;box-shadow:0 2px 10px #0006';
    offer.append(button('La tua settimana: tocca qui', 'color:#fff;text-decoration:underline', () => { W.open(STATS_URL, '_blank'); done(); }),
      button('✕', 'color:#aaa', done));
    document.body.appendChild(offer);
  }
  setTimeout(offerStats, 4000);

  // phrases Whisper makes up when it hears silence or noise: dropped when they are the whole segment
  const INVENTED = /^\W*(sottotitoli.*|.*amara\.org.*|grazie a tutti|grazie per (aver guardato|la visione).*|субтитры.*|продолжение следует|спасибо за просмотр|дякую за перегляд|thank you for watching|thanks for watching)\W*$/iu;

  function wavBase64(a, sr) {
    const out = new DataView(new ArrayBuffer(44 + a.length * 2));
    const text = (o, t) => [...t].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
    text(0, 'RIFF'); out.setUint32(4, 36 + a.length * 2, true); text(8, 'WAVEfmt '); out.setUint32(16, 16, true);
    out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, sr, true); out.setUint32(28, sr * 2, true);
    out.setUint16(32, 2, true); out.setUint16(34, 16, true); text(36, 'data'); out.setUint32(40, a.length * 2, true);
    for (let i = 0; i < a.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, a[i])) * 32767, true);
    const bytes = new Uint8Array(out.buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
    return btoa(bin);
  }

  let lastRhythm = 0;
  function scoreRhythm() {
    if (!rhythmOn || Date.now() - lastRhythm < 3000) return;   // Enter and click of the same send
    lastRhythm = Date.now();
    const url = gmGet('quizUrl', ''), token = gmGet('quizToken', '');
    if (!url || !token || typeof GM_xmlhttpRequest !== 'function') return;
    const t0 = Date.now(), fail = () => toast('Ritmo: non misurato', 3000);
    const go = () => {
      if (recorders > 0 && Date.now() - t0 < 2000) return setTimeout(go, 150);
      const mine = takes.filter(t => Date.now() - t.at < 300000);   // everything dictated for this message
      takes = [];
      if (!mine.length) return;   // typed message
      const SR = 16000, AC = W.AudioContext || W.webkitAudioContext, c = new AC({ sampleRate: SR });
      Promise.all(mine.map(t => t.blob.arrayBuffer().then(b => c.decodeAudioData(b)).then(a => a.getChannelData(0).slice(Math.round(0.4 * a.sampleRate))))).then(parts => {
        c.close();
        const all = new Float32Array(Math.min(parts.reduce((n, p) => n + p.length, 0), 180 * SR));   // first 3 minutes
        let at = 0;
        for (const p of parts) { all.set(p.subarray(0, all.length - at), at); at = Math.min(all.length, at + p.length); }
        const phrases = phrasesOf(all, SR);
        if (phrases.reduce((s, p) => s + p[1] - p[0], 0) < 3) return;   // too short to judge
        GM_xmlhttpRequest({
          method: 'POST',
          url,
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          data: JSON.stringify({ token, azione: 'ritmo', audio: wavBase64(all, SR) }),
          anonymous: true,
          timeout: 40000,
          onload: r => {
            let j = null;
            try { j = JSON.parse(r.responseText); } catch (e) {}
            if (!j || !j.ok) return fail();
            const bad = j.data.segments.filter(s => INVENTED.test(s.text) || (s.noSpeech > 0.6 && s.logprob < -0.8) || s.repeat > 2.4);
            const m = rhythmStats(phrases, j.data.words.filter(w => !bad.some(s => w[0] >= s.start && w[0] < s.end)));
            if (!m) return;
            const score = rhythmMarks(m);
            toast('Ritmo ' + score.text, 7000);
            saveRhythm(url, token, score, m, phrases.reduce((s, p) => s + p[1] - p[0], 0));
          },
          onerror: fail,
          ontimeout: fail,
        });
      }).catch(() => { c.close(); fail(); });
    };
    go();
  }

  // --- ECHO: your own recorded voice is played back when you send the message ---
  // While Claude's dictation uses the microphone, a copy of the sound is recorded here; on send it is played (once).
  let takes = [], voice = null, recorders = 0, echoAudio = null, lastEcho = 0, echoRun = 0;   // voice: {blob, at, played}; echoRun grows at every stop
  try {
    const md = W.navigator.mediaDevices, origGUM = md && md.getUserMedia;
    if (origGUM) md.getUserMedia = function (c) {
      const p = origGUM.apply(this, arguments);
      if (c && c.audio && typeof W.MediaRecorder === 'function') p.then(stream => {
        recorders++;
        // our own microphone, raw: no echo cancellation, no noise filter, no auto gain; if refused, a copy of the site's stream
        const rawWanted = { audio: { echoCancellation: micEcho, noiseSuppression: micNoise, autoGainControl: micAgc } };
        const opened = typeof c.audio === 'object' && c.audio.deviceId ? { audio: Object.assign({}, rawWanted.audio, { deviceId: c.audio.deviceId }) } : rawWanted;
        origGUM.call(md, opened).catch(() => stream.clone()).then(copy => {
          try {
            const chunks = [], rec = new W.MediaRecorder(copy, { audioBitsPerSecond: 320000 });
            const st = (copy.getAudioTracks()[0] || { getSettings: () => ({}) }).getSettings();
            const info = (st.sampleRate ? Math.round(st.sampleRate / 100) / 10 + ' kHz' : '? kHz') + ' · ' + (rec.audioBitsPerSecond ? Math.round(rec.audioBitsPerSecond / 1000) : '?') + ' kbps · noise ' + (st.noiseSuppression ? 'on' : 'off') + ' · echo-canc ' + (st.echoCancellation ? 'on' : 'off') + ' · agc ' + (st.autoGainControl ? 'on' : 'off');
            voice = null;
            rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
            rec.onstop = () => { recorders--; copy.getTracks().forEach(t => t.stop()); if (chunks.length) { voice = { blob: new Blob(chunks, { type: rec.mimeType || 'audio/webm' }), at: Date.now(), played: false, info }; takes.push(voice); if (takes.length > 8) takes.shift(); } };
            const end = () => { if (rec.state !== 'inactive') try { rec.stop(); } catch (e) {} };
            stream.getAudioTracks().forEach(t => t.addEventListener('ended', end));
            stream.addEventListener('inactive', end);
            if (!stream.active) { recorders--; copy.getTracks().forEach(t => t.stop()); } else rec.start();
          } catch (e) { recorders--; }
        });
      }, () => {});
      return p;
    };
  } catch (e) {}
  function stopEcho() { echoRun++; if (echoAudio) { try { echoAudio.pause(); } catch (e) {} echoAudio = null; } }
  function echo() {
    if (!echoOn || Date.now() - lastEcho < 3000) return;   // Enter and click of the same send
    lastEcho = Date.now();
    // the recording ends a moment after the dictation stops: wait for it (up to 2 s)
    const t0 = Date.now(), asked = echoRun;
    const go = () => {
      if (asked !== echoRun) { if (voice) voice.played = true; return; }   // stopped before it started
      if (recorders > 0 && Date.now() - t0 < 2000) return setTimeout(go, 150);
      if (!voice || voice.played || Date.now() - voice.at > 120000) return;   // typed message, or an old recording: nothing to play
      voice.played = true;
      stopEcho();
      const run = echoRun;
      const play = blob => {
        if (run !== echoRun) return;   // stopped while the sound was still being prepared
        echoAudio = new W.Audio(URL.createObjectURL(blob));
        echoAudio.play().catch(() => toast('Echo: the browser did not allow the sound', 4000));
      };
      // the start and end beeps of the dictation are picked up by the microphone: cut the first 0.4 s (the end is no longer cut)
      const HEAD = 0.4, TAIL = 0;
      voice.blob.arrayBuffer().then(buf => {
        const AC = W.AudioContext || W.webkitAudioContext, c = new AC();
        return c.decodeAudioData(buf).then(a => {
          c.close();
          const sr = a.sampleRate, from = Math.round(HEAD * sr), to = a.length - Math.round(TAIL * sr);
          if (to - from < sr * 0.3) return play(voice.blob);   // too short to cut
          const n = to - from, d = a.getChannelData(0).subarray(from, to);
          const out = new DataView(new ArrayBuffer(44 + n * 2));
          const str = (o, t) => [...t].forEach((ch, i) => out.setUint8(o + i, ch.charCodeAt(0)));
          str(0, 'RIFF'); out.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); out.setUint32(16, 16, true);
          out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, sr, true); out.setUint32(28, sr * 2, true);
          out.setUint16(32, 2, true); out.setUint16(34, 16, true); str(36, 'data'); out.setUint32(40, n * 2, true);
          for (let i = 0; i < n; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i])) * 32767, true);
          play(new Blob([out], { type: 'audio/wav' }));
        });
      }).catch(() => play(voice.blob));
    };
    go();
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') stopEcho(); }, true);
  // a click or tap in the message box stops the playback and leaves the cursor there
  document.addEventListener('pointerdown', e => {
    if (!e.isTrusted || !e.target.closest || !e.target.closest('[contenteditable="true"], textarea')) return;
    noKeyboardUntil = 0;
    stopEcho();
  }, true);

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
  // quiz: the text of every message goes as it is to your quiz (the Cloudflare Worker, worker/); a Claude task finds the errors at night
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

  // --- QUIZ: the whole message, as it is, to the quiz Worker (no Gemini, no analysis here) ---
  function sendToQuiz(text) {
    const url = gmGet('quizUrl', ''), token = gmGet('quizToken', '');
    if (!url || !token) return toast('Quiz: set the Quiz URL and the secret in the Tampermonkey menu', 8000);
    if (typeof GM_xmlhttpRequest !== 'function') return toast('Quiz: Tampermonkey request not allowed');
    GM_xmlhttpRequest({
      method: 'POST',
      url,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // plain text: no CORS preflight
      data: JSON.stringify({ token, when: new Date().toISOString(), text: text.slice(0, 20000) }),
      anonymous: true,                                           // no cookies: the backend is open to anyone, the secret protects it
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

  // --- VOICE CALL: your own spoken words appear on the page as your messages, without Enter or a send button.
  // Watch the page: a new message of yours at the bottom of the chat that was not typed here goes to the quiz too.
  // Only your messages (never Claude's). Each text is sent once (remembered by content, also across reloads).
  const norm = t => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const hashOf = t => { let h = 5381; const n = norm(t); for (let i = 0; i < n.length; i++) h = ((h << 5) + h + n.charCodeAt(i)) | 0; return String(h) + ':' + n.length; };
  let sentSet = null;
  const loadSent = () => { if (!sentSet) { try { sentSet = new Set(JSON.parse(gmGet('sentHashes', '[]'))); } catch (e) { sentSet = new Set(); } } return sentSet; };
  function rememberSent(text) {
    const set = loadSent(); set.add(hashOf(text));
    try { gmSet('sentHashes', JSON.stringify([...set].slice(-600))); } catch (e) {}
  }
  const USER_SEL = '[data-testid="user-message"]';
  // --- automatic diagnostics: short lines about what the call watcher sees and decides go to the Worker (read by Claude, not by you) ---
  let dbgBuf = [], dbgTimer = 0;
  function dbg(msg) {
    return;   // diagnostics switched off (v1.99); delete this line to turn them on again
    dbgBuf.push(new Date().toISOString().slice(11, 19) + ' ' + msg);
    if (dbgBuf.length > 60) dbgBuf.shift();
    if (dbgTimer) return;
    dbgTimer = setTimeout(() => {
      dbgTimer = 0;
      const url = gmGet('quizUrl', ''), token = gmGet('quizToken', '');
      if (!url || !token || typeof GM_xmlhttpRequest !== 'function' || !dbgBuf.length) return;
      const lines = dbgBuf; dbgBuf = [];
      GM_xmlhttpRequest({ method: 'POST', url, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, anonymous: true, timeout: 15000,
        data: JSON.stringify({ token, azione: 'labLog', v: '1.98', lines }), onerror: () => {}, ontimeout: () => {} });
    }, 4000);
  }
  let lastSig = '', lastBeat = 0;
  let callPath = '', callBase = false, callPending = '';
  const userMsgs = () => [...document.querySelectorAll(USER_SEL)].filter(e => e.isConnected);
  const recentTyped = [];
  function scanCall() {
    if (!document.body) return;
    const list = userMsgs();
    const lastEl = list[list.length - 1], lastTxt = lastEl ? elementText(lastEl) : '';
    const sig = [quizOn, location.pathname, list.length, document.querySelectorAll('.epitaxy-user-turn').length, hashOf(list.map(e => elementText(e)).join('¦')), callBase].join('|');
    if (sig !== lastSig || Date.now() - lastBeat > 60000) {
      lastSig = sig; lastBeat = Date.now();
      dbg('scan v1.98 quizOn=' + quizOn + ' path=' + location.pathname.slice(0, 60) + ' userMsgs=' + list.length + ' userTurns=' + document.querySelectorAll('.epitaxy-user-turn').length
        + ' base=' + callBase + ' sent=' + loadSent().size + ' all=[' + list.map(e => elementText(e).slice(0, 28)).join(' | ') + '] last="' + lastTxt.slice(0, 40) + '" lastKnown=' + (lastTxt ? loadSent().has(hashOf(lastTxt)) : '-'));
    }
    if (!quizOn) return;
    if (callPath !== location.pathname || !callBase) {   // a new chat opened: what is there already is old
      callPath = location.pathname; callBase = true; callPending = '';
      const set = loadSent(); list.forEach(e => set.add(hashOf(elementText(e))));
      try { gmSet('sentHashes', JSON.stringify([...set].slice(-600))); } catch (e) {}
      return;
    }
    // every message of yours on the page that was not seen before (a voice call shows its phrases late and not always at the bottom).
    // Many new ones at once = older history loaded by scrolling: those are not sent.
    const fresh = [];
    for (const e of list) {
      const text = elementText(e);
      if (!text) continue;
      const h = hashOf(text);
      if (!loadSent().has(h) && !fresh.some(f => f.h === h)) fresh.push({ h, text });
    }
    if (!fresh.length) { callPending = ''; return; }
    const key = fresh.map(f => f.h).join(',');
    if (callPending !== key) { callPending = key; dbg('new texts seen (' + fresh.length + '), waiting one round: ' + fresh.map(f => f.text.slice(0, 40)).join(' | ')); return; }
    callPending = '';
    if (fresh.length > 3) { fresh.forEach(f => rememberSent(f.text)); dbg('skip: ' + fresh.length + ' at once = history'); return; }
    for (const f of fresh) {
      rememberSent(f.text);
      if (f.text.split(/\s+/).length < 4) { dbg('skip: short: ' + f.text.slice(0, 40)); continue; }
      const n = norm(f.text);   // the same text as one just typed or dictated here (small differences in spaces and marks)
      if (recentTyped.some(r => Date.now() - r.t < 120000 && (r.n.includes(n) || n.includes(r.n)))) { dbg('skip: same as a typed text'); continue; }
      dbg('SENDING call text: ' + f.text.slice(0, 80));
      sendToQuiz(f.text);
    }
  }
  // a timer, not a reaction to page changes: the call page changes all the time and would never be quiet
  dbg('start v1.98 ' + location.href.slice(0, 80));
  setTimeout(() => setInterval(() => { try { scanCall(); } catch (e) { dbg('ERROR ' + e); } }, 2000), 5000);

  function checkGrammar(text) {
    if (!grammarOn && !quizOn) return;
    if (Date.now() - lastCheck < 3000 && (!text || text === lastText)) return;   // Enter and click of the same send
    lastCheck = Date.now(); lastText = text;
    if (text) { recentTyped.push({ t: Date.now(), n: norm(text) }); if (recentTyped.length > 20) recentTyped.shift(); }
    // every step says what happens (a silent failure would be invisible)
    const who = grammarOn ? 'Grammar check' : 'Quiz';   // with the grammar check off, the notices are the quiz's own
    if (!text) return toast(who + ': message text not found');
    if (text.split(/\s+/).length < 4) return toast(who + ': under 4 words, skipped');
    if (quizOn) { rememberSent(text); sendToQuiz(text); }
    if (!grammarOn) return;
    const key = gmGet('geminiKey', '');
    if (!key) return toast('Grammar check: no Gemini key (Tampermonkey menu)');
    if (typeof GM_xmlhttpRequest !== 'function') return toast('Grammar check: Tampermonkey request not allowed');
    toast('Grammar check…');
    const prompt = 'You check the Italian of a learner at level B2.\n\n'
      + 'Task: find the one serious real error of grammar or word choice for a B2 learner. Ignore minor errors that do not matter at B2.\n\n'
      + 'Ignore punctuation, capital letters and style.\n\n'
      + 'If several errors compete, pick the one the learner is most likely to repeat.\n\n'
      + 'Answer with two fields:\n'
      + '- lang: "it" if the text is mainly Italian, otherwise "other".\n'
      + '- fragment: a short piece of the text, copied exactly as written, with just enough words around the error to understand it (about 3 to 8 words). Write the wrong words and the right words together in double square brackets, joined by =>, like [[wrong words=>right words]]. Mark only the words that change. Use "" if there is no serious error.\n\n'
      + 'Example: for "Non so se ho composto gli errori o no" write "se ho [[composto gli errori=>fatto errori]] o no".\n\n'
      + 'Remember: one short fragment only, or "" if there is no serious error.\n\n'
      + 'Text:\n' + text;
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
          responseSchema: { type: 'OBJECT', properties: { lang: { type: 'STRING' }, fragment: { type: 'STRING' } }, required: ['lang', 'fragment'] },
        },
      }),
      timeout: 15000,
      onload: r => {
        try {
          if (r.status !== 200) {
            let msg = '';
            try { msg = JSON.parse(r.responseText).error.message; } catch (e) {}
            // this model does not accept the thinking setting: same model again without it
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
          const via = GEMINI_MODELS[m] + ' · ' + Math.round((Date.now() - t0) / 1000) + 's' + (skips.length ? ' · skipped: ' + skips.join(', ') : '');
          const out = JSON.parse(JSON.parse(r.responseText).candidates[0].content.parts[0].text);
          if (out.lang === 'other') return toast('Grammar check: not Italian, skipped');
          const wrong = (out.fragment || '').trim();
          if (wrong) grammarCard(wrong);   // no serious error: nothing is shown
          else toast('Grammar check: no errors found · ' + via, 5000);   // silence would look like a failure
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
    { label: 'Echo (hear your voice)', value: () => onOff(echoOn),
      click: () => { echoOn = !echoOn; save('claude-tts-echo', echoOn ? '1' : '0'); if (!echoOn) stopEcho(); } },
    { label: 'Rhythm score', value: () => onOff(rhythmOn),
      click: () => { rhythmOn = !rhythmOn; save('claude-tts-rhythm', rhythmOn ? '1' : '0'); } },
    { label: 'Rhythm statistics', value: () => 'open', click: () => W.open(STATS_URL, '_blank') },
    { label: 'Echo mic: auto volume (AGC)', value: () => onOff(micAgc),
      click: () => { micAgc = !micAgc; save('claude-tts-agc', micAgc ? '1' : '0'); } },
    { label: 'Echo mic: noise filter', value: () => onOff(micNoise),
      click: () => { micNoise = !micNoise; save('claude-tts-noise', micNoise ? '1' : '0'); } },
    { label: 'Echo mic: echo cancel', value: () => onOff(micEcho),
      click: () => { micEcho = !micEcho; save('claude-tts-aec', micEcho ? '1' : '0'); } },
    { label: 'Grammar check', value: () => onOff(grammarOn),
      click: () => { grammarOn = !grammarOn; gmSet('grammarOn', grammarOn); } },
    { label: 'Send text to quiz', value: () => onOff(quizOn),
      click: () => { quizOn = !quizOn; gmSet('quizOn', quizOn); } },
    { label: 'Quiz URL', value: () => gmGet('quizUrl', '') ? '✓ set' : 'not set',
      click: () => {
        const k = W.prompt('Quiz backend URL (https://….workers.dev). Empty = remove it.', '');
        if (k !== null) gmSet('quizUrl', k.trim().replace(/\?.*$/, ''));
      } },
    { label: 'Quiz secret', value: () => gmGet('quizToken', '') ? '✓ set' : 'not set',
      click: () => {
        const k = W.prompt('The quiz secret (kept only in Tampermonkey). Empty = remove it.', '');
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
