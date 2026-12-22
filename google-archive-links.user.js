// ==UserScript==
// @name         Архівні посилання в Google
// @namespace    https://github.com/QFortuna/userscripts
// @author       Myroslav
// @license      MIT
// @description  Біля кожного результату пошуку Google: посилання на архівну копію (Wayback Machine, archive.ph)
// @version      2
// @match        https://www.google.com/search*
// @match        https://www.google.it/search*
// @match        https://www.google.com.ua/search*
// @homepageURL  https://github.com/QFortuna/userscripts
// @supportURL   https://github.com/QFortuna/userscripts/issues
// @downloadURL  https://raw.githubusercontent.com/QFortuna/userscripts/main/google-archive-links.user.js
// @updateURL    https://raw.githubusercontent.com/QFortuna/userscripts/main/google-archive-links.user.js
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const ARCHIVES = [
    ['Wayback', 'https://web.archive.org/web/2/'],
    ['archive.ph', 'https://archive.ph/newest/'],
  ];
  const MARK = 'data-archive-links';
  const ADS = '#tads, #tadsb, #bottomads, [data-text-ad], [data-pla]';
  const GOOGLE_HOST = /^www\.google\.[a-z.]+$/;
  const GOOGLE_INTERNAL = /^\/(search|url|aclk|imgres|maps|preferences|advanced_search|setprefs)(\/|$)/;

  const boxes = new WeakMap(); // result link -> its archive links

  // The real address of a result, or null for ads and Google's own links.
  function realUrl(href) {
    let url;
    try {
      url = new URL(href, location.href);
      // redirect: /url?q=<original> (or url=<original>)
      if (GOOGLE_HOST.test(url.hostname) && url.pathname === '/url') {
        url = new URL(url.searchParams.get('q') || url.searchParams.get('url'));
      }
    } catch (e) {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (/(^|\.)googleadservices\.com$/.test(url.hostname)) return null;
    if (GOOGLE_HOST.test(url.hostname) && GOOGLE_INTERNAL.test(url.pathname)) return null;
    if (url.hash.startsWith('#:~:')) url.hash = ''; // Google's "jump to text" mark
    return url.href;
  }

  function makeBox(url) {
    const box = document.createElement('div');
    box.setAttribute(MARK, url);
    box.style.cssText = 'display:flex;gap:10px;font:12px/16px Arial,sans-serif;' +
      'margin:1px 0 2px;position:relative;z-index:1;width:max-content';
    for (const [name, prefix] of ARCHIVES) {
      const link = document.createElement('a');
      link.textContent = name;
      link.href = prefix + url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      // the colour of the surrounding text is readable in both light and dark themes
      link.style.cssText = 'color:inherit;opacity:.75;text-decoration:underline';
      link.addEventListener('click', (e) => e.stopPropagation()); // Google's own click handlers
      box.appendChild(link);
    }
    return box;
  }

  // Our links normally go right after the result link, never inside it. If that place is
  // a horizontal row (thumbnail next to text), go one level up, under the row.
  function anchorPoint(a) {
    let node = a;
    for (let i = 0; i < 3 && node.parentElement; i++) {
      const style = getComputedStyle(node.parentElement);
      const row = /flex/.test(style.display) && !style.flexDirection.startsWith('column');
      if (!row && !/grid/.test(style.display)) break;
      node = node.parentElement;
    }
    return node;
  }

  // Google flips some result headers with transform: scaleY(-1). Anything put
  // inside would be upside down, so find the highest transformed ancestor.
  function transformedAncestor(el) {
    let top = null;
    for (let node = el.parentElement; node && !node.matches('#rso, #search, body'); node = node.parentElement) {
      if (getComputedStyle(node).transform !== 'none') top = node;
    }
    return top;
  }

  function addLinks() {
    for (const h3 of document.querySelectorAll('a[href] h3')) {
      const a = h3.closest('a[href]');
      if (a.closest(ADS)) continue;
      const url = realUrl(a.getAttribute('href'));
      const old = boxes.get(a);
      if (old && old.isConnected && old.getAttribute(MARK) === url && !transformedAncestor(old)) continue;
      if (old) old.remove();
      if (!url) continue;
      const flipped = transformedAncestor(a);
      const point = flipped || anchorPoint(a);
      // a copy of our links left by the page (cloned or restored DOM): replace it
      const next = flipped ? point.previousElementSibling : point.nextElementSibling;
      if (next && next.hasAttribute(MARK)) next.remove();
      const box = makeBox(url);
      if (flipped) point.before(box); else point.after(box);
      boxes.set(a, box);
    }
  }

  let timer = 0;
  new MutationObserver(() => {
    if (!timer) timer = setTimeout(() => { timer = 0; addLinks(); }, 100);
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
  addLinks();
})();
