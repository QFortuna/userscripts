// ==UserScript==
// @name         Ascolta
// @namespace    https://github.com/QFortuna/userscripts
// @author       Myroslav
// @license      MIT
// @description  Talk to claude.ai instead of typing: press the space bar twice to start dictation, speak, press it once to send
// @version      1.5
// @match        https://claude.ai/*
// @homepageURL  https://github.com/QFortuna/userscripts
// @supportURL   https://github.com/QFortuna/userscripts/issues
// @downloadURL  https://raw.githubusercontent.com/QFortuna/userscripts/main/ascolta.user.js
// @updateURL    https://raw.githubusercontent.com/QFortuna/userscripts/main/ascolta.user.js
// @grant        none
// ==/UserScript==

(function () {
  // tells Claude Talk and Listen to leave the Space key to this script
  document.documentElement.dataset.ascolta = '1';

  // Claude's own buttons
  const SEND_BUTTON = 'button[aria-label="Send message"], button[aria-label="Invia messaggio"], button[data-testid="code-prompt-send"]';   // the last one: claude.ai/code
  const DICTATE_BUTTON = 'button[data-action="dictate"], button[aria-label="Detta"], button[aria-label="Dictate"]';   // the last two: claude.ai/code

  const MESSAGE_BOX = '[data-testid="code-prompt-input"], div[contenteditable="true"], textarea';

  let dictating = false, lastSpace = 0, lastEvent = 0, startedAt = 0;
  let pane = null;   // the chat where dictation was started: claude.ai/code shows two side by side, each with its own buttons

  function toast(t) {
    const d = document.createElement('div');
    d.textContent = t;
    d.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#222;color:#fff;padding:6px 12px;border-radius:8px;font:14px sans-serif';
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 1500);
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

  // the biggest part of the page around `el` that holds only its own message box; null when `el` belongs to no chat
  function paneOf(el) {
    let found = null;
    for (let p = el; p && p !== document.documentElement; p = p.parentElement) {
      if (p.querySelectorAll(MESSAGE_BOX).length > 1) break;
      if (p.querySelector(DICTATE_BUTTON)) found = p;
    }
    return found;
  }

  // looks in the chat where dictation was started, else in the whole page; hidden copies come last
  function find(selector) {
    const all = [...(pane && pane.isConnected ? pane : document).querySelectorAll(selector)];
    return all.find(x => !x.closest('[inert]')) || all[0] || null;
  }

  const dictateButton = () => find(DICTATE_BUTTON);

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
      if (n && n.nodeType === 3 && /\s/.test(n.textContent[s.anchorOffset - 1] || '')) document.execCommand('delete');
    } else if (a.value && a.value[a.selectionStart - 1] === ' ') {
      document.execCommand('delete');
    }
  }

  // the send button is found by its English or Italian name. In other languages there is no such name:
  // then, once the dictated text has stopped changing, Enter is pressed in the message box
  function sendWhenReady() {
    let n = 0, last = '', same = 0;
    const t = setInterval(() => {
      if (++n > 100) return clearInterval(t);            // give up after 10 seconds
      const b = find(SEND_BUTTON);
      if (b) {
        if (!b.disabled) { clearInterval(t); press(b); }
        return;
      }
      const box = find('[data-testid="code-prompt-input"], div[contenteditable="true"]');
      const text = box ? box.textContent.trim() : '';
      same = text && text === last ? same + 1 : 0;
      last = text;
      if (same >= 20) {                                  // unchanged for 2 seconds
        clearInterval(t);
        box.focus();
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      }
    }, 100);
  }

  // dictation started or stopped with a click
  document.addEventListener('click', e => {
    if (e.isTrusted && e.target.closest && e.target.closest(DICTATE_BUTTON)) {
      dictating = !dictating;
      if (dictating) pane = paneOf(e.target.closest(DICTATE_BUTTON));
      if (dictating) startedAt = Date.now();
    }
  }, true);

  window.addEventListener('keydown', e => {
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

    if (now - lastSpace < 1000) {
      e.preventDefault();
      e.stopPropagation();
      lastSpace = 0;
      if (inTextField()) removeSpace();
      pane = paneOf(document.activeElement);   // the chat with the cursor in it
      const b = dictateButton();
      if (!b) return toast('Dictate button not found');
      press(b);
      dictating = true;
      startedAt = now;
      // Claude Code's button says by aria-pressed whether dictation is on: if the events did not turn it on, a plain click is tried, then the user is told
      if (b.hasAttribute('aria-pressed')) setTimeout(() => {
        if (b.getAttribute('aria-pressed') === 'true') return;
        b.click();
        setTimeout(() => {
          if (b.getAttribute('aria-pressed') !== 'true') { dictating = false; toast('Dictation did not start (button: ' + (b.disabled ? 'disabled' : 'not pressed') + ')'); }
        }, 400);
      }, 400);
    } else {
      lastSpace = now;
    }
  }, true);
})();
