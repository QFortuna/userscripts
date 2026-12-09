// ==UserScript==
// @name         Claude Talk and Listen
// @namespace    https://github.com/QFortuna/userscripts
// @author       Myroslav
// @license      MIT
// @description  Hands-free voice for claude.ai: auto read-aloud of replies (click a message to read/stop it) and keyboard dictation (Space x2 = dictate, Space = send); a traffic light for the chat's size while dictation starts; settings in Claude's dictation panel
// @version      1.21
// @match        https://claude.ai/*
// @homepageURL  https://github.com/QFortuna/userscripts
// @supportURL   https://github.com/QFortuna/userscripts/issues
// @downloadURL  https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js
// @updateURL    https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js
// @grant        none
// @sandbox      raw
// @run-at       document-start
// ==/UserScript==

(function () {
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
  let lightOn = load('claude-tts-light', '1') === '1';   // chat-size traffic light while dictation starts
  let tapOn = load('claude-tts-tap', '1') === '1';

  // =====================================================================
  // --- voice WebSocket: set voice and speed ---
  const OrigWS = window.WebSocket;
  window.WebSocket = function (url, p) {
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
  window.WebSocket.prototype = OrigWS.prototype;
  Object.assign(window.WebSocket, OrigWS);

  // =====================================================================
  // --- reading state ---
  let ctx = null, audioEnd = 0;
  let stopped = false, reading = false, readButton = null;
  const sources = new Set();

  function newReading(b) {
    stopped = false; reading = true; readButton = b; audioEnd = 0;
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
    const o = { bubbles: true, cancelable: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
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
  const ours = el => el.closest && el.closest('#claude-tts-panel');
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
    if (ours(e.target)) return;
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
  const S = AudioBufferSourceNode.prototype;
  const origStart = S.start;
  S.start = function (when, ...rest) {
    hideLight();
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

  // other ways a page can play a sound: they too mean dictation is ready
  for (const P of [window.OscillatorNode && OscillatorNode.prototype, window.AudioScheduledSourceNode && AudioScheduledSourceNode.prototype]) {
    if (!P || !P.hasOwnProperty('start')) continue;
    const o = P.start;
    P.start = function (...a) { hideLight(); return o.apply(this, a); };
  }
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...a) { hideLight(); return origPlay.apply(this, a); };

  setInterval(() => {
    if (reading && ctx && audioEnd && ctx.currentTime > audioEnd + 2) reading = false;
  }, 300);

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

  // =====================================================================
  // --- traffic light: how big the chat is, shown while dictation starts ---
  // counts the visible text of the chat (yours and Claude's). Hidden work
  // (documents read, commands, files) is not visible, so the real size is bigger.
  const USER_MSG = '[data-testid="user-message"]';
  const CLAUDE_MSG = '.font-claude-response, .font-claude-message';
  const YELLOW_FROM = 100000, RED_FROM = 200000;   // characters
  // from a message's read-aloud button, climb up to the whole message
  function messageBlock(b) {
    const count = el => [...el.querySelectorAll('button')].filter(x => READ_LABEL.test(x.getAttribute('aria-label') || '')).length;
    let el = b;
    for (let p = el.parentElement; p && p !== document.body && count(p) <= 1
         && !p.querySelector(USER_MSG + ', [contenteditable="true"], textarea'); p = p.parentElement) el = p;
    return el;
  }
  function chatChars() {
    let claude = [...document.querySelectorAll(CLAUDE_MSG)].filter(m => !m.parentElement.closest(CLAUDE_MSG));
    if (!claude.length) claude = readButtons().map(messageBlock);
    const all = [...document.querySelectorAll(USER_MSG), ...claude];
    return all.reduce((n, m) => n + (m.innerText || '').length, 0);
  }
  let light = null, lightTimer = 0;
  function hideLight() {
    if (light) { light.remove(); light = null; }
    clearTimeout(lightTimer);
  }
  function showLight() {
    hideLight();
    if (!lightOn || !document.body) return;
    const n = chatChars();
    light = document.createElement('div');
    light.textContent = n >= RED_FROM ? '🔴' : n >= YELLOW_FROM ? '🟡' : '🟢';
    light.title = n + ' characters';
    light.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:2147483647;pointer-events:none;background:none;font:42px sans-serif;line-height:1';
    document.body.appendChild(light);
    lightTimer = setTimeout(hideLight, 15000);   // safety: never stays more than 15 s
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
    if (dictating) { startedAt = Date.now(); showLight(); } else hideLight();
  }

  document.addEventListener('click', e => {
    if (e.isTrusted && e.target.closest && e.target.closest(DICTATE_BUTTON)) {
      dictating = !dictating;
      if (dictating) { startedAt = Date.now(); stopReading(); showLight(); } else hideLight();
    }
  }, true);

  window.addEventListener('keydown', e => {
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
      hideLight();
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
  // --- settings inside Claude's dictation panel, under "Language" ---
  const PANEL_HEAD = /^(impostazioni dettatura|dictation settings)$/i;
  const PANEL_LANG = /^(lingua|language)$/i;
  function leafWith(re) {
    for (const el of document.querySelectorAll('div,span,p,h2,h3,h4,label,button')) {
      if (el.children.length || !re.test((el.textContent || '').trim())) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.height) return el;
    }
    return null;
  }
  // the highest ancestor of el that does not contain other
  function rowOf(el, other) {
    let r = el;
    while (r.parentElement && r.parentElement !== document.body && !r.parentElement.contains(other)) r = r.parentElement;
    return r;
  }
  function textLeaves(root) {
    const out = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (n.textContent.trim()) out.push(n);
    return out;
  }
  function cleanClone(el) {
    const c = el.cloneNode(true);
    [c, ...c.querySelectorAll('[id]')].forEach(x => x.removeAttribute('id'));
    return c;
  }

  const VOICE_STEPS = [['', 'Default'], ['f', 'Chiara'], ['m', 'Dolce']];
  const SPEED_STEPS = [[SPEEDS.slow, 'Slow'], [SPEEDS.normal, 'Normal'], [SPEEDS.fast, 'Fast']];
  const next = (steps, v) => steps[(steps.findIndex(x => x[0] === v) + 1) % steps.length];
  const labelOf = (steps, v) => (steps.find(x => x[0] === v) || steps[0])[1];

  const PANEL_ROWS = [
    { label: 'Auto read', value: () => autoOn ? 'On' : 'Off',
      click: () => { autoOn = !autoOn; save('claude-tts-auto', autoOn ? '1' : '0'); } },
    { label: 'Tap to read', value: () => tapOn ? 'On' : 'Off',
      click: () => { tapOn = !tapOn; save('claude-tts-tap', tapOn ? '1' : '0'); } },
    { label: 'Space dictation', value: () => spaceOn ? 'On' : 'Off',
      click: () => { spaceOn = !spaceOn; save('claude-tts-space', spaceOn ? '1' : '0'); } },
    { label: 'Chat size light', value: () => lightOn ? 'On' : 'Off',
      click: () => { lightOn = !lightOn; save('claude-tts-light', lightOn ? '1' : '0'); } },
    { label: 'Voice', value: () => labelOf(VOICE_STEPS, gender),
      click: () => { gender = next(VOICE_STEPS, gender)[0]; save('claude-tts-gen', gender); } },
    { label: 'Speed', value: () => labelOf(SPEED_STEPS, speed),
      click: () => { speed = next(SPEED_STEPS, speed)[0]; save('claude-tts-vel', speed); } },
  ];

  function buildPanel(head, lang) {
    const headRow = rowOf(head, lang);
    const langRow = rowOf(lang, head);
    const block = document.createElement('div');
    block.id = 'claude-tts-panel';

    const h = cleanClone(headRow);
    const ht = textLeaves(h);
    if (ht[0]) ht[0].textContent = 'Claude Talk and Listen';
    block.appendChild(h);

    PANEL_ROWS.forEach(item => {
      const row = cleanClone(langRow);
      const t = textLeaves(row);
      const labelNode = t[0];
      // the value goes where "Auto" was; extra copies of it are emptied
      const valueNode = t.length > 1 ? t[1] : null;
      t.slice(2).forEach(n => { if (n.textContent.trim() === t[1].textContent.trim()) n.textContent = ''; });
      if (labelNode) labelNode.textContent = item.label;
      const refresh = () => {
        if (valueNode) valueNode.textContent = item.value();
        else if (labelNode) labelNode.textContent = item.label + ': ' + item.value();
      };
      refresh();
      row.style.cursor = 'pointer';
      row.addEventListener('pointerdown', e => e.stopPropagation());
      row.addEventListener('mousedown', e => e.stopPropagation());
      row.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        item.click();
        refresh();
      });
      block.appendChild(row);
    });

    langRow.after(block);
  }

  // looks for the panel only when it can have appeared: after a click or when new text with its title is added
  let panelTimer = 0;
  function findPanel() {
    panelTimer = 0;
    if (document.getElementById('claude-tts-panel')) return;
    const head = leafWith(PANEL_HEAD);
    if (!head) return;
    const lang = leafWith(PANEL_LANG);
    if (lang) { try { buildPanel(head, lang); } catch (e) {} }
  }
  function askPanel(delay) {
    if (panelTimer) return;
    panelTimer = setTimeout(findPanel, delay);
  }
  const TITLE_ANY = /dictation settings|impostazioni dettatura/i;
  new MutationObserver(list => {
    for (const m of list) {
      for (const n of m.addedNodes) {
        const t = n.nodeType === 1 ? n.textContent : n.nodeType === 3 ? n.parentElement && n.parentElement.textContent : '';
        if (t && t.length < 3000 && TITLE_ANY.test(t)) { askPanel(50); return; }
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
  // the panel opens after your click: check shortly after it, and once more in case it is slow
  document.addEventListener('click', () => { askPanel(250); setTimeout(() => askPanel(0), 900); }, true);
})();
