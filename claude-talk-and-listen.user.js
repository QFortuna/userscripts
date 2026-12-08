// ==UserScript==
// @name         Claude Talk and Listen
// @namespace    https://github.com/QFortuna/userscripts
// @author       Myroslav
// @license      MIT
// @description  Hands-free voice for claude.ai: auto read-aloud of replies (voice and speed menu, click a message to read/stop it) and keyboard dictation (Space x2 = dictate, Space = send)
// @version      1.3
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
  const DISCLAIMER = /can make mistakes|può commettere errori/i;
  const MODEL_NAME = /^(opus|sonnet|haiku|fable|mythos)\s*[\d.]+$|^auto$|^automatica$/i;
  const SEND_LABEL = /send|invia|retry|riprova|regenerate|rigenera/i;
  const SEND_BUTTON = 'button[aria-label="Send message"], button[aria-label="Invia messaggio"]';
  const DICTATE_BUTTON = 'button[data-action="dictate"]';

  const TOGGLE_TEXT = 'Read aloud:';
  const GAP = 14;
  const VOICES = { it: { f: 'it-chiara', m: 'it-dolce' } };   // voice choice works for Italian only
  const SPEEDS = { slow: 0.8, normal: 1.0, fast: 1.25 };

  const load = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  let gender = load('claude-tts-gen', '');
  let speed = parseFloat(load('claude-tts-vel', '1')) || 1;
  let autoOn = load('claude-tts-auto', '1') === '1';
  let spaceOn = load('claude-tts-space', '1') === '1';
  let panelOpen = false;   // Claude's dictation panel is open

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
  // --- "Read aloud: on/off" toggle, placed where the disclaimer was ---
  let toggle, menuPart, onOffPart, disclaimer = null, model = null, lastSearch = 0;
  function findDisclaimer() {
    const a = document.querySelector('a[href*="8525154"]');
    if (a) return a;
    let best = null;
    document.querySelectorAll('a,span,p').forEach(el => {
      const t = el.textContent || '';
      if (t.length < 90 && DISCLAIMER.test(t) && (!best || t.length < best.textContent.length)) best = el;
    });
    return best;
  }
  function findModelName() {
    let found = null;
    document.querySelectorAll('span,div,button,p').forEach(el => {
      if (found || el.children.length) return;
      const t = (el.textContent || '').trim();
      if (!MODEL_NAME.test(t)) return;
      const r = el.getBoundingClientRect();
      if (r.height && r.bottom > innerHeight - 200) found = el;
    });
    return found;
  }
  function leftButtonsEdge(cy) {
    let right = -1;
    const half = innerWidth / 2;
    document.querySelectorAll('button').forEach(b => {
      if (toggle && toggle.contains(b)) return;
      const r = b.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const c = (r.top + r.bottom) / 2;
      if (Math.abs(c - cy) < 14 && r.right < half) right = Math.max(right, r.right);
    });
    return right;
  }
  function clickablePart(text, action) {
    const s = document.createElement('span');
    s.textContent = text;
    s.style.cssText = 'cursor:pointer;padding:2px 4px;border-radius:6px';
    s.addEventListener('mousedown', e => e.preventDefault());
    s.addEventListener('mouseenter', () => { s.style.background = 'rgba(128,128,128,.18)'; });
    s.addEventListener('mouseleave', () => { s.style.background = 'transparent'; });
    s.addEventListener('click', action);
    return s;
  }
  function createToggle() {
    if (toggle || !document.body) return;
    toggle = document.createElement('div');
    toggle.id = 'claude-tts-auto';
    toggle.style.cssText = 'position:fixed;z-index:99999;user-select:none;white-space:nowrap';
    menuPart = clickablePart(TOGGLE_TEXT, () => { menuOpen() ? closeMenu() : openMenu(); });
    onOffPart = clickablePart('', () => {
      autoOn = !autoOn;
      save('claude-tts-auto', autoOn ? '1' : '0');
      updateToggle();
    });
    toggle.appendChild(menuPart);
    toggle.appendChild(onOffPart);
    document.body.appendChild(toggle);
    updateToggle();
  }
  function updateToggle() {
    if (!toggle) return;
    onOffPart.textContent = autoOn ? 'on' : 'off';
    onOffPart.style.opacity = autoOn ? '1' : '.6';
  }
  function copyStyle(el, from) {
    const s = getComputedStyle(from);
    el.style.fontFamily = s.fontFamily;
    el.style.fontSize = s.fontSize;
    el.style.fontWeight = s.fontWeight;
    el.style.letterSpacing = s.letterSpacing;
    el.style.color = s.color;
  }
  function placeToggle() {
    createToggle();
    if (!toggle) return;
    toggle.style.display = panelOpen ? 'none' : '';
    if (panelOpen) { if (menuOpen()) closeMenu(); return; }
    const now = performance.now();
    if ((!disclaimer || !disclaimer.isConnected || !model || !model.isConnected) && now - lastSearch > 500) {
      lastSearch = now; disclaimer = findDisclaimer(); model = findModelName();
    }
    const r = disclaimer && disclaimer.isConnected ? disclaimer.getBoundingClientRect() : null;
    if (r && r.width > 0) {
      disclaimer.style.visibility = 'hidden';
      const cy = r.top + r.height / 2;
      const edge = leftButtonsEdge(cy);
      toggle.style.right = toggle.style.bottom = '';
      toggle.style.top = cy + 'px';
      if (edge > 0) {
        toggle.style.left = (edge + GAP) + 'px';
        toggle.style.transform = 'translateY(-50%)';
      } else {
        toggle.style.left = (r.left + r.width / 2) + 'px';
        toggle.style.transform = 'translate(-50%,-50%)';
      }
      copyStyle(toggle, model && model.isConnected ? model : disclaimer);
    } else {
      toggle.style.left = toggle.style.top = '';
      toggle.style.right = '24px'; toggle.style.bottom = '20px';
      toggle.style.transform = 'none';
      if (model && model.isConnected) copyStyle(toggle, model);
      else { toggle.style.fontFamily = 'system-ui,sans-serif'; toggle.style.fontSize = '13px'; toggle.style.fontWeight = '400'; toggle.style.color = '#aaa'; }
    }
    if (menuOpen()) placeMenu();
  }

  // =====================================================================
  // --- menu: voice and speed ---
  let menu;
  const menuOpen = () => menu && menu.style.display === 'block';
  function createMenu() {
    if (menu || !document.body) return;
    menu = document.createElement('div');
    menu.id = 'claude-tts-menu';
    menu.style.cssText = 'position:fixed;z-index:100000;display:none;min-width:200px;padding:6px;border-radius:12px;' +
      'background:#30302e;border:1px solid rgba(255,255,255,.1);box-shadow:0 8px 24px rgba(0,0,0,.45)';
    menu.addEventListener('mousedown', e => e.preventDefault());
    document.body.appendChild(menu);
  }
  function drawMenu() {
    menu.textContent = '';
    const section = title => {
      const h = document.createElement('div');
      h.textContent = title;
      h.style.cssText = 'opacity:.55;font-size:.85em;padding:6px 10px 2px';
      menu.appendChild(h);
    };
    const item = (text, active, action) => {
      const r = document.createElement('div');
      r.style.cssText = 'display:flex;justify-content:space-between;gap:16px;padding:6px 10px;border-radius:8px;cursor:pointer';
      r.addEventListener('mouseenter', () => { r.style.background = 'rgba(255,255,255,.08)'; });
      r.addEventListener('mouseleave', () => { r.style.background = 'transparent'; });
      const t = document.createElement('span'); t.textContent = text;
      const c = document.createElement('span'); c.textContent = active ? '✓' : ''; c.style.color = '#5b9bff';
      r.appendChild(t); r.appendChild(c);
      r.addEventListener('click', () => { action(); drawMenu(); });
      menu.appendChild(r);
    };
    section('Voice (Italian)');
    item('Female (Chiara)', gender === 'f', () => { gender = 'f'; save('claude-tts-gen', 'f'); });
    item('Male (Dolce)', gender === 'm', () => { gender = 'm'; save('claude-tts-gen', 'm'); });
    section('Speed');
    item('Slow', speed === SPEEDS.slow, () => { speed = SPEEDS.slow; save('claude-tts-vel', speed); });
    item('Normal', speed === SPEEDS.normal, () => { speed = SPEEDS.normal; save('claude-tts-vel', speed); });
    item('Fast', speed === SPEEDS.fast, () => { speed = SPEEDS.fast; save('claude-tts-vel', speed); });
  }
  function placeMenu() {
    const r = toggle.getBoundingClientRect();
    menu.style.left = r.left + 'px';
    menu.style.bottom = (innerHeight - r.top + 8) + 'px';
    copyStyle(menu, model && model.isConnected ? model : toggle);
  }
  function openMenu() { createMenu(); drawMenu(); placeMenu(); menu.style.display = 'block'; }
  function closeMenu() { if (menu) menu.style.display = 'none'; }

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
    if (m) return e.clientY >= m.top - 40;
    if (toggle) return e.clientY >= toggle.getBoundingClientRect().top - 90;
    return false;
  }

  // =====================================================================
  // --- auto read-aloud starts only after a message you sent in this tab ---
  let waitingReply = false;
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    const ed = e.target.closest && e.target.closest('[contenteditable="true"], textarea');
    if (ed && (ed.innerText || ed.value || '').trim()) waitingReply = true;
  }, true);
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('button');
    if (b && SEND_LABEL.test(b.getAttribute('aria-label') || b.textContent || '')) waitingReply = true;
  }, true);

  // =====================================================================
  // --- a click on a message = its read-aloud button ---
  // reading → stop | otherwise → read from the beginning
  const ours = el => el.closest && (el.closest('#claude-tts-auto') || el.closest('#claude-tts-menu') || el.closest('#claude-tts-panel'));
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
    if (menuOpen()) { closeMenu(); return; }
    const b = e.target.closest && e.target.closest('button');
    if (b) {
      if (e.isTrusted && b === readButton && reading && !stopped) { silence(); return; }
      if (READ_LABEL.test(b.getAttribute('aria-label') || '')) newReading(b);
      return;
    }
    if (!e.isTrusted || e.button !== 0 || inInputArea(e)) return;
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

  setInterval(() => {
    if (reading && ctx && audioEnd && ctx.currentTime > audioEnd + 2) reading = false;
  }, 300);

  (function loop() {
    placeToggle();
    requestAnimationFrame(loop);
  })();

  // =====================================================================
  // --- presses the read-aloud button by itself, only for the reply to your message ---
  const seen = new WeakSet();
  let firstRound = true, path = location.pathname;
  setInterval(() => {
    if (location.pathname !== path) {
      if (/\/chat\//.test(path)) waitingReply = false;
      path = location.pathname;
    }
    const list = [...document.querySelectorAll('button')]
      .filter(b => READ_LABEL.test(b.getAttribute('aria-label') || ''));
    const fresh = list.filter(b => !seen.has(b));
    list.forEach(b => seen.add(b));
    if (firstRound) { firstRound = false; return; }
    const last = list[list.length - 1];   // only the last message in the chat
    if (autoOn && waitingReply && last && fresh.includes(last)) {
      waitingReply = false;
      press(last);
    }
  }, 1000);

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
      if (b && !b.disabled) { clearInterval(t); waitingReply = true; press(b); }
      else if (++n > 60) clearInterval(t);
    }, 100);
  }

  // the microphone must not hear Claude's voice
  function stopReading() {
    if (reading && !stopped) stop();
  }

  function toggleDictation(info) {
    const b = dictateButton();
    if (!b) { toast('Dictate button not found'); return; }
    if (!dictating) stopReading();
    press(b);
    dictating = !dictating;
    if (dictating) startedAt = Date.now();
    toast((dictating ? 'Dictation ON' : 'Dictation OFF') + (info ? ' (' + info + ')' : ''));
  }

  document.addEventListener('click', e => {
    if (e.isTrusted && e.target.closest && e.target.closest(DICTATE_BUTTON)) {
      dictating = !dictating;
      if (dictating) { startedAt = Date.now(); stopReading(); }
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
      const b = dictateButton();
      if (b) press(b);
      toast('Sending…');
      sendWhenReady();
      return;
    }

    if (!inTextField()) e.preventDefault();

    const interval = now - lastSpace;
    if (interval < 500) {
      e.preventDefault();
      e.stopPropagation();
      lastSpace = 0;
      if (inTextField()) removeSpace();
      toggleDictation(interval + ' ms');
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

  const VOICE_STEPS = [['', 'Default'], ['f', 'Female (Chiara)'], ['m', 'Male (Dolce)']];
  const SPEED_STEPS = [[SPEEDS.slow, 'Slow'], [SPEEDS.normal, 'Normal'], [SPEEDS.fast, 'Fast']];
  const next = (steps, v) => steps[(steps.findIndex(x => x[0] === v) + 1) % steps.length];
  const labelOf = (steps, v) => (steps.find(x => x[0] === v) || steps[0])[1];

  const PANEL_ROWS = [
    { label: 'Read aloud', value: () => autoOn ? 'On' : 'Off',
      click: () => { autoOn = !autoOn; save('claude-tts-auto', autoOn ? '1' : '0'); updateToggle(); } },
    { label: 'Space dictation', value: () => spaceOn ? 'On' : 'Off',
      click: () => { spaceOn = !spaceOn; save('claude-tts-space', spaceOn ? '1' : '0'); } },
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
      let valueNode = t.length > 1 ? t[t.length - 1] : null;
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

  setInterval(() => {
    const head = leafWith(PANEL_HEAD);
    panelOpen = !!head;
    if (!head) return;
    if (document.getElementById('claude-tts-panel')) return;
    const lang = leafWith(PANEL_LANG);
    if (lang) { try { buildPanel(head, lang); } catch (e) {} }
  }, 300);
})();
