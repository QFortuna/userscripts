// ==UserScript==
// @name         Claude Talk and Listen
// @namespace    https://github.com/QFortuna/userscripts
// @author       Myroslav
// @license      MIT
// @description  Hands-free voice for claude.ai: auto read-aloud of replies (click a message to read/stop it) and keyboard dictation (Space x2 = dictate, Space = send); settings in the Tampermonkey menu
// @version      1.24
// @match        https://claude.ai/*
// @homepageURL  https://github.com/QFortuna/userscripts
// @supportURL   https://github.com/QFortuna/userscripts/issues
// @downloadURL  https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js
// @updateURL    https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        unsafeWindow
// @sandbox      raw
// @run-at       document-start
// ==/UserScript==

(function () {
  // the page's own window: needed to change its WebSocket
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  // Claude's own labels, in English and Italian
  const READ_LABEL = /read aloud|leggi ad alta voce/i;
  const SEND_LABEL = /send|invia|retry|riprova|regenerate|rigenera/i;
  const SEND_BUTTON = 'button[aria-label="Send message"], button[aria-label="Invia messaggio"]';
  const DICTATE_BUTTON = 'button[data-action="dictate"]';

  const VOICES = { it: { f: 'it-chiara', m: 'it-dolce' } };   // voice choice works for Italian only
  const SPEEDS = { slow: 0.8, normal: 1.0, fast: 1.25 };

  const load = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  let gender = load('claude-tts-gen', '');
  let speed = parseFloat(load('claude-tts-vel', '1')) || 1;
  let autoOn = load('claude-tts-auto', '1') === '1';
  let spaceOn = load('claude-tts-space', '1') === '1';
  let tapOn = load('claude-tts-tap', '1') === '1';

  // =====================================================================
  // --- voice WebSocket: set voice and speed ---
  const OrigWS = W.WebSocket;
  W.WebSocket = function (url, p) {
    let u = String(url);
    if (!/text_to_speech/.test(u)) return p ? new OrigWS(url, p) : new OrigWS(url);
    try {
      const U = new URL(u);
      const v = U.searchParams.get('voice') || '';
      const lang = (U.searchParams.get('language') || v.split('-')[0] || '').toLowerCase();
      if (gender && VOICES[lang]) U.searchParams.set('voice', VOICES[lang][gender]);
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

  // restart reading the message from the beginning
  function restart() {
    const b = readButton;
    if (!b || !b.isConnected) return;
    silence();
    const bar = b.parentElement;
    const label = x => x.getAttribute('aria-label') || '';
    const pos = [...bar.querySelectorAll('button')].indexOf(b);
    function attempt(n) {
      const btns = [...bar.querySelectorAll('button')];
      const ready = btns.find(x => READ_LABEL.test(label(x)));
      if (ready) return press(ready);
      if (n === 0 && btns[pos]) press(btns[pos]);
      if (n < 12) setTimeout(() => attempt(n + 1), 300);
    }
    setTimeout(() => attempt(0), 150);
  }

  // =====================================================================
  // --- bottom area: clicks there do not count ---
  function inputRect() {
    let best = null;
    document.querySelectorAll('[contenteditable="true"], textarea').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.width > 0 && (!best || r.bottom > best.bottom)) best = r;
    });
    return best;
  }
  function inInputArea(e) {
    const m = inputRect();
    return !!m && e.clientY >= m.top - 40;
  }

  // =====================================================================
  // --- auto read-aloud starts only after a message you sent in this tab ---
  let waitingReply = false;
  let armWait = () => { waitingReply = true; };   // replaced below by the watcher
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    const ed = e.target.closest && e.target.closest('[contenteditable="true"], textarea');
    if (ed && (ed.innerText || ed.value || '').trim()) armWait();
  }, true);
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('button');
    if (b && SEND_LABEL.test(b.getAttribute('aria-label') || b.textContent || '')) armWait();
  }, true);

  // =====================================================================
  // --- a click on a message = its read-aloud button ---
  // reading → stop | otherwise → read from the beginning
  const INTERACTIVE = 'a,button,input,textarea,select,summary,label,[role="button"],[role="menuitem"],[contenteditable="true"]';
  const isReadButton = b => b === readButton || READ_LABEL.test(b.getAttribute('aria-label') || '');
  function messageButton(el) {
    if (el.closest('[data-testid="user-message"]')) return null;
    for (; el && el !== document.body; el = el.parentElement) {
      const found = [...el.querySelectorAll('button')].filter(isReadButton);
      if (found.length === 1) return found[0];
      if (found.length > 1) return null;   // we went above the message
    }
    return null;
  }
  // full stop: silence the audio and also stop Claude's reading
  function stop() {
    const b = readButton;
    silence();
    if (b && b.isConnected && !READ_LABEL.test(b.getAttribute('aria-label') || '')) press(b);
  }
  function messageClick(b) {
    if (b === readButton && reading && !stopped) return stop();
    readButton = b;
    restart();
  }
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('button');
    if (b) {
      if (e.isTrusted && b === readButton && reading && !stopped) { silence(); return; }
      if (READ_LABEL.test(b.getAttribute('aria-label') || '')) newReading(b);
      return;
    }
    if (!tapOn || !e.isTrusted || e.button !== 0 || inInputArea(e)) return;
    if (e.target.closest(INTERACTIVE)) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;   // you are selecting text
    const mine = messageButton(e.target);
    if (mine) messageClick(mine);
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
    if (!autoOn) return;                         // auto read is off: nothing to watch
    readButtons().forEach(b => seen.add(b));     // buttons that exist now belong to old messages
    watchPath = location.pathname;
    watchUntil = Date.now() + 15 * 60 * 1000;
    if (watchTimer) return;
    watchTimer = setInterval(() => {
      if (!autoOn || !waitingReply || location.pathname !== watchPath && /\/chat\//.test(watchPath) || Date.now() > watchUntil) return stopWatch();
      const list = readButtons();
      const last = list[list.length - 1];        // only the last message in the chat
      if (last && !seen.has(last)) { stopWatch(); press(last); }
    }, 700);
  };

  // =====================================================================
  // --- DICTATION: Space x2 = start; Space while dictating = stop and send ---
  let dictating = false, lastSpace = 0, lastEvent = 0, startedAt = 0;

  function toast(t) {
    if (!document.body) return;
    const d = document.createElement('div');
    d.textContent = t;
    d.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#222;color:#fff;padding:6px 12px;border-radius:8px;font:14px sans-serif';
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 1500);
  }

  const dictateButton = () => document.querySelector(DICTATE_BUTTON);
  const sendButton = () => document.querySelector(SEND_BUTTON);

  function inTextField() {
    const a = document.activeElement;
    return !!a && (a.isContentEditable || a.tagName === 'TEXTAREA' || a.tagName === 'INPUT');
  }

  // removes the space typed by the first of the two presses
  function removeSpace() {
    const a = document.activeElement;
    if (a.isContentEditable) {
      const s = window.getSelection();
      const n = s.anchorNode;
      if (n && n.nodeType === 3 && n.textContent[s.anchorOffset - 1] === ' ') document.execCommand('delete');
    } else if (a.value && a.value[a.selectionStart - 1] === ' ') {
      document.execCommand('delete');
    }
  }

  function sendWhenReady() {
    let n = 0;
    const t = setInterval(() => {
      const b = sendButton();
      if (b && !b.disabled) { clearInterval(t); armWait(); press(b); }
      else if (++n > 60) clearInterval(t);
    }, 100);
  }

  // the microphone must not hear Claude's voice
  function stopReading() {
    if (reading && !stopped) stop();
  }

  function toggleDictation() {
    const b = dictateButton();
    if (!b) { toast('Dictate button not found'); return; }
    if (!dictating) stopReading();
    press(b);
    dictating = !dictating;
    if (dictating) startedAt = Date.now();
  }

  document.addEventListener('click', e => {
    if (e.isTrusted && e.target.closest && e.target.closest(DICTATE_BUTTON)) {
      dictating = !dictating;
      if (dictating) { startedAt = Date.now(); stopReading(); }
    }
  }, true);

  W.addEventListener('keydown', e => {
    if (!spaceOn) return;

    const onlySpace = e.code === 'Space' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.repeat;
    if (!onlySpace) { lastSpace = 0; return; }

    const now = Date.now();

    // double signal of the same key press: ignore
    if (now - lastEvent < 60) { e.preventDefault(); e.stopPropagation(); return; }
    lastEvent = now;

    if (dictating) {
      e.preventDefault();
      e.stopPropagation();
      if (now - startedAt < 1000) return; // just started: do not send
      dictating = false;
      lastSpace = 0;
      const b = dictateButton();
      if (b) press(b);
      sendWhenReady();
      return;
    }

    if (!inTextField()) e.preventDefault();

    const interval = now - lastSpace;
    if (interval < 1000) {
      e.preventDefault();
      e.stopPropagation();
      lastSpace = 0;
      if (inTextField()) removeSpace();
      toggleDictation();
    } else {
      lastSpace = now;
    }
  }, true);

  // =====================================================================
  // --- settings in the Tampermonkey menu ---
  const VOICE_STEPS = [['', 'Default'], ['f', 'Chiara'], ['m', 'Dolce']];
  const SPEED_STEPS = [[SPEEDS.slow, 'Slow'], [SPEEDS.normal, 'Normal'], [SPEEDS.fast, 'Fast']];
  const next = (steps, v) => steps[(steps.findIndex(x => x[0] === v) + 1) % steps.length];
  const labelOf = (steps, v) => (steps.find(x => x[0] === v) || steps[0])[1];
  const onOff = v => v ? 'On' : 'Off';

  const MENU = [
    { label: 'Auto read', value: () => onOff(autoOn),
      click: () => { autoOn = !autoOn; save('claude-tts-auto', autoOn ? '1' : '0'); } },
    { label: 'Tap to read', value: () => onOff(tapOn),
      click: () => { tapOn = !tapOn; save('claude-tts-tap', tapOn ? '1' : '0'); } },
    { label: 'Space dictation', value: () => onOff(spaceOn),
      click: () => { spaceOn = !spaceOn; save('claude-tts-space', spaceOn ? '1' : '0'); } },
    { label: 'Voice', value: () => labelOf(VOICE_STEPS, gender),
      click: () => { gender = next(VOICE_STEPS, gender)[0]; save('claude-tts-gen', gender); } },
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
