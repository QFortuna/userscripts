// ==UserScript==
// @name         Claude Insert Chat Link
// @namespace    https://github.com/QFortuna/userscripts
// @author       Myroslav
// @license      MIT
// @description  Alt+U inserts the link of the current claude.ai chat into the message box
// @version      1.0
// @match        https://claude.ai/*
// @homepageURL  https://github.com/QFortuna/userscripts
// @supportURL   https://github.com/QFortuna/userscripts/issues
// @downloadURL  https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-insert-chat-link.user.js
// @updateURL    https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-insert-chat-link.user.js
// @grant        none
// ==/UserScript==

document.addEventListener('keydown', e => {
  // e.code works on any keyboard layout; e.key is a fallback
  if (!e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.code !== 'KeyU' && (e.key || '').toLowerCase() !== 'u') return;
  e.preventDefault();
  const box = document.querySelector('div[contenteditable="true"]');
  if (!box) return;
  box.focus();
  document.execCommand('insertText', false, location.href + ' ');
});
