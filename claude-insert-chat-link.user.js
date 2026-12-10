// ==UserScript==
// @name         Claude Insert Chat Link
// @namespace    https://github.com/QFortuna/userscripts
// @author       Myroslav
// @license      MIT
// @description  Alt+U puts the current claude.ai chat link into the message box, the clipboard, or both (choose in the Tampermonkey menu)
// @version      1.1
// @match        https://claude.ai/*
// @homepageURL  https://github.com/QFortuna/userscripts
// @supportURL   https://github.com/QFortuna/userscripts/issues
// @downloadURL  https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-insert-chat-link.user.js
// @updateURL    https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-insert-chat-link.user.js
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// ==/UserScript==

(function () {
  const MODES = ['Message box', 'Message box + clipboard', 'Clipboard only'];
  let mode = GM_getValue('mode', 0);
  let menuId;

  // one menu button: each click goes to the next choice
  function buildMenu() {
    if (menuId !== undefined) GM_unregisterMenuCommand(menuId);
    menuId = GM_registerMenuCommand('Alt+U: ' + MODES[mode], () => {
      mode = (mode + 1) % MODES.length;
      GM_setValue('mode', mode);
      buildMenu();
    }, { autoClose: false });
  }

  function toast(t) {
    const d = document.createElement('div');
    d.textContent = t;
    d.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#222;color:#fff;padding:6px 12px;border-radius:8px;font:14px sans-serif';
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 1500);
  }

  document.addEventListener('keydown', e => {
    // e.code works on any keyboard layout; e.key is a fallback
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code !== 'KeyU' && (e.key || '').toLowerCase() !== 'u') return;
    e.preventDefault();
    if (mode > 0) { GM_setClipboard(location.href, 'text'); toast('Link copied'); }
    if (mode === 2) return;
    const box = document.querySelector('div[contenteditable="true"]');
    if (!box) return;
    box.focus();
    document.execCommand('insertText', false, location.href + ' ');
  });

  buildMenu();
})();
