// ==UserScript==
// @name         Claude Model Switch
// @namespace    https://github.com/QFortuna/userscripts
// @author       Myroslav
// @license      MIT
// @description  One button next to claude.ai's model selector cycles HKU → SNT → OPS (Haiku, Sonnet, Opus); Automatic/Manual shown as ATM/MNL; the selector opens the effort choice directly
// @version      1.11
// @match        https://claude.ai/*
// @homepageURL  https://github.com/QFortuna/userscripts
// @supportURL   https://github.com/QFortuna/userscripts/issues
// @downloadURL  https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-model-switch.user.js
// @updateURL    https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-model-switch.user.js
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  // Claude's own labels, in English and Italian
  const SELECTOR = /(opus|sonnet|haiku|fable|mythos)\s*[\d.]+|^\s*(automatica|auto)\s*$/i;
  const MODEL_NAME = /^(opus|sonnet|haiku|fable|mythos)\s*[\d.]*$/i;
  const MODEL_ITEM = /^\s*(opus|sonnet|haiku|fable|mythos)\b/i;
  const SEPARATOR = /^[·•|–—-]$/;
  const MORE = /altri modelli|more models|other models/i;
  const EFFORT = /^\s*(impegno|effort)\b/i;
  const ITEMS = '[role="menuitem"],[role="menuitemradio"],[role="option"]';
  const MENU = '[role="menu"],[role="listbox"]';
  const POPPER = '[data-radix-popper-content-wrapper]';

  // cms-hidden: menu invisible while the script picks the model
  // otherwise: model items hidden, "Effort" menu invisible, its submenu visible
  const css = document.createElement('style');
  css.textContent =
    'html.cms-hidden ' + POPPER + ',html.cms-hidden ' + MENU.replace(',', ',html.cms-hidden ') + '{opacity:0!important}' +
    'html:not(.cms-hidden) [data-cms-model]{display:none!important}' +
    'html:not(.cms-hidden) [data-cms-parent]{visibility:hidden!important;pointer-events:none!important}' +
    'html:not(.cms-hidden) [data-cms-sub]{visibility:visible!important;pointer-events:auto!important}' +
    '[data-cms-gone]{display:none!important}' +
    '[data-cms-short]{font-size:0!important;display:inline-flex!important;align-items:center!important;align-self:center!important}' +
    '[data-cms-short]::after{content:attr(data-cms-short);font-size:var(--cms-fs);line-height:var(--cms-lh)}' +
    '[data-cms-short]{margin-left:0!important;margin-right:0!important}';

  // inline !important wins over Claude's own !important classes
  function tighten(el) {
    el.dataset.cmsTight = '1';
    const st = el.style;
    st.setProperty('padding-left', '2px', 'important');
    st.setProperty('padding-right', '2px', 'important');
    st.setProperty('column-gap', '0', 'important');
    st.setProperty('min-width', '0', 'important');
    // inner boxes: no extra margin or padding around the short label
    el.querySelectorAll('*').forEach(c => {
      if (!c.querySelector('[data-cms-short]') && !c.dataset.cmsShort) return;
      c.style.setProperty('margin-left', '0', 'important');
      c.style.setProperty('margin-right', '0', 'important');
      c.style.setProperty('padding-left', '0', 'important');
      c.style.setProperty('padding-right', '0', 'important');
      c.style.setProperty('column-gap', '0', 'important');
    });
  }
  document.head.appendChild(css);

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function waitFor(f, max = 1500) {
    for (let t = 0; t < max; t += 50) { const r = f(); if (r) return r; await sleep(50); }
    return null;
  }
  const OPT = { bubbles: true, cancelable: true, view: window, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true };

  function findSelector() {
    const t = document.querySelector('[data-testid="model-selector-dropdown"]');
    if (t) return t;
    return [...document.querySelectorAll('button')].reverse().find(b => {
      const r = b.getBoundingClientRect();
      const text = (b.textContent || '').trim();
      return r.height && r.bottom > innerHeight - 250 && text.length < 40 && SELECTOR.test(text);
    }) || null;
  }

  // hides the model name in the selector and the empty boxes around it, so no blank space is left
  // (textContent still contains the name, so the script can read it)
  function hideName(sel) {
    sel.querySelectorAll('*').forEach(el => {
      if (el.children.length || el.dataset.cmsGone) return;
      const t = (el.textContent || '').trim();
      if (!MODEL_NAME.test(t) && !SEPARATOR.test(t)) return;
      el.dataset.cmsGone = '1';
    });
    // a box whose text is all hidden and that holds no icon is hidden too
    sel.querySelectorAll('*').forEach(el => {
      if (el.dataset.cmsGone || !el.children.length || el.querySelector('svg,img')) return;
      const leaves = [...el.querySelectorAll('*')].filter(x => !x.children.length && (x.textContent || '').trim());
      if (leaves.length && leaves.every(x => x.dataset.cmsGone)) el.dataset.cmsGone = '1';
    });
  }

  // in the selector, "Automatic" / "Manual" are shown as three letters to save space
  const SHORT_MODE = [
    [/^auto(matic[oa]?)?$/i, 'ATM'], [/^manual[ei]?$/i, 'MNL'],
    // effort levels
    [/^(basso|low)$/i, 'BSS'], [/^(medio|medium)$/i, 'MDO'], [/^(alto|high)$/i, 'LTO'],
    [/^(massimo|max(imum)?)$/i, 'MSS'],
  ];
  function shortenMode(sel) {
    sel.querySelectorAll('*').forEach(el => {
      if (el.children.length) return;
      const t = (el.textContent || '').trim();
      const hit = SHORT_MODE.find(([re]) => re.test(t));
      if (!hit) { if (el.dataset.cmsShort) delete el.dataset.cmsShort; return; }
      if (el.dataset.cmsShort === hit[1]) return;
      if (!el.dataset.cmsShort) {
        const cs = getComputedStyle(el);
        el.style.setProperty('--cms-fs', cs.fontSize);
        el.style.setProperty('--cms-lh', cs.lineHeight);
      }
      el.dataset.cmsShort = hit[1];
    });
  }

  // in the open menu, marks the model items and "More models"
  function markModelItems() {
    document.querySelectorAll(ITEMS).forEach(v => {
      if (v.dataset.cmsChecked) return;
      v.dataset.cmsChecked = '1';
      const t = v.innerText || v.textContent || '';
      if (MODEL_ITEM.test(t) || MORE.test(t)) v.dataset.cmsModel = '1';
    });
  }

  const items = () => [...document.querySelectorAll(ITEMS)].filter(v => v.getBoundingClientRect().height > 0);

  // --- effort choice opens directly, in place of the "Effort" menu ---
  let effort = null; // { t: Effort item, parent: Effort menu, sub: submenu, dx, dy, start }
  function openEffortNow() {
    if (busy) return;
    if (effort && !effort.t.isConnected) effort = null;
    if (effort) return;
    const t = items().find(v => !v.dataset.cmsOpened && EFFORT.test(v.innerText || v.textContent || ''));
    if (!t) return;
    t.dataset.cmsOpened = '1';
    const parent = t.closest(MENU) || t.closest(POPPER) || t.parentElement;
    parent.dataset.cmsParent = '1';
    effort = { t, parent, sub: null, dx: 0, dy: 0, start: performance.now() };
    t.dispatchEvent(new MouseEvent('click', OPT));
  }
  function placeEffort() {
    const s = effort;
    if (!s) return;
    if (!s.t.isConnected) { effort = null; return; }
    if (!s.sub || !s.sub.isConnected) {
      s.sub = [...document.querySelectorAll(MENU)].find(m =>
        m !== s.parent && !m.contains(s.t) && m.getBoundingClientRect().height > 0) || null;
      s.dx = s.dy = 0;
      if (s.sub) s.sub.dataset.cmsSub = '1';
    }
    if (!s.sub) {
      // the submenu did not open: the "Effort" menu becomes visible again
      if (performance.now() - s.start > 400) delete s.parent.dataset.cmsParent;
      return;
    }
    s.parent.dataset.cmsParent = '1';
    // bottom-right corner of the submenu = bottom-right corner of the "Effort" menu
    const p = s.parent.getBoundingClientRect();
    const r = s.sub.getBoundingClientRect();
    s.dx = p.right - (r.right - s.dx);
    s.dy = p.bottom - (r.bottom - s.dy);
    s.sub.style.translate = s.dx + 'px ' + s.dy + 'px';
  }

  async function open(sel) {
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup'].forEach(t =>
      sel.dispatchEvent(new (t.startsWith('pointer') ? PointerEvent : MouseEvent)(t, OPT)));
    if (await waitFor(() => items().length, 300)) return true;
    sel.dispatchEvent(new MouseEvent('click', OPT));
    return !!await waitFor(() => items().length, 1000);
  }

  function close() {
    (document.activeElement || document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  }

  let busy = false;
  async function choose(name) {
    const sel = findSelector();
    if (busy || !sel) return;
    if (new RegExp('\\b' + name + '\\b', 'i').test(sel.textContent)) return;
    busy = true;
    document.documentElement.classList.add('cms-hidden');
    const re = new RegExp('^\\s*' + name + '\\b', 'i');
    const find = () => items().find(v => re.test(v.innerText || v.textContent || ''));
    try {
      if (!await open(sel)) throw 0;
      // the "Effort" item of this menu must not open by itself
      document.querySelectorAll(ITEMS).forEach(v => { v.dataset.cmsOpened = '1'; });
      let v = find();
      if (!v) {
        const more = items().find(x => MORE.test(x.textContent || ''));
        if (more) { more.dispatchEvent(new MouseEvent('click', OPT)); v = await waitFor(find); }
      }
      if (!v) throw 0;
      v.dispatchEvent(new MouseEvent('click', OPT));
    } catch (e) {
      close();
    } finally {
      setTimeout(() => { document.documentElement.classList.remove('cms-hidden'); busy = false; }, 400);
    }
  }

  // --- one button: HKU -> SNT -> OPS -> HKU ---
  const CYCLE = ['Haiku', 'Sonnet', 'Opus'];
  const SHORT = { Haiku: 'HKU', Sonnet: 'SNT', Opus: 'OPS' };
  let sel = null, lastLook = 0, lastShort = 0, button = null;
  const current = () => (sel && sel.isConnected ? sel.textContent || '' : '').toLowerCase();
  const currentModel = () => CYCLE.find(m => current().includes(m.toLowerCase())) || '';

  // the button sits in the toolbar itself, just before the selector, so it takes real space
  function createButton() {
    button = document.createElement('span');
    button.id = 'claude-model-switch';
    button.style.cssText = 'display:inline-flex;align-items:center;flex:none;cursor:pointer;padding:2px;margin:0;border-radius:6px;font-weight:600;letter-spacing:.05em;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;white-space:nowrap';
    button.addEventListener('mousedown', e => e.preventDefault());
    button.addEventListener('mouseenter', () => { button.style.background = 'rgba(128,128,128,.18)'; });
    button.addEventListener('mouseleave', () => { button.style.background = 'transparent'; });
    // long press (0.8 s): writes a short layout report of the toolbar into the message box
    let pressTimer = null, pressed = false;
    button.addEventListener('pointerdown', () => {
      pressed = false;
      pressTimer = setTimeout(() => { pressed = true; reportLayout(); }, 800);
    });
    ['pointerup', 'pointerleave'].forEach(t =>
      button.addEventListener(t, () => clearTimeout(pressTimer)));
    // on touch screens a long press fires "contextmenu" (and may cancel the pointer)
    button.addEventListener('contextmenu', e => {
      e.preventDefault();
      clearTimeout(pressTimer);
      if (!pressed) { pressed = true; reportLayout(); }
    });
    button.addEventListener('click', () => {
      if (pressed) { pressed = false; return; }
      const i = CYCLE.indexOf(currentModel());
      choose(CYCLE[(i + 1) % CYCLE.length]); // unknown model (i = -1) -> Haiku
    });
  }

  function reportLayout() {
    let row = button.parentElement;
    for (let i = 0; i < 3 && row && row.parentElement; i++) row = row.parentElement;
    const lines = [];
    const walk = (el, depth) => {
      if (depth > 6) return;
      const cs = getComputedStyle(el), r = el.getBoundingClientRect();
      if (!r.width) { [...el.children].forEach(c => { if (c.tagName !== 'svg') walk(c, depth); }); return; }
      const text = el.children.length ? '' : ' "' + (el.textContent || '').trim().slice(0, 15) + '"';
      lines.push('-'.repeat(depth) + el.tagName.toLowerCase() + ' x' + Math.round(r.left) + ' w' + Math.round(r.width) +
        ' ' + cs.display + (cs.columnGap !== 'normal' ? ' gap' + cs.columnGap : '') +
        ' m' + cs.marginLeft + '/' + cs.marginRight + ' p' + cs.paddingLeft + '/' + cs.paddingRight +
        (cs.minWidth !== '0px' && cs.minWidth !== 'auto' ? ' min' + cs.minWidth : '') +
        (cs.justifyContent !== 'normal' ? ' j:' + cs.justifyContent : '') + (cs.flexGrow !== '0' ? ' grow' : '') +
        (el.dataset.cmsShort ? ' =' + el.dataset.cmsShort : '') + (el === sel ? ' SEL' : '') + (el === button ? ' BTN' : '') + text);
      [...el.children].forEach(c => { if (c.tagName !== 'svg') walk(c, depth + 1); });
    };
    walk(row, 0);
    const box = document.querySelector('div[contenteditable="true"]');
    if (!box) return;
    box.focus();
    document.execCommand('insertText', false, 'LAYOUT ' + innerWidth + '\n' + lines.join('\n').slice(0, 6000));
  }

  // "Automatic" / "Manual" may sit in their own button in the toolbar, not in the selector
  function shortenToolbar() {
    document.querySelectorAll('button').forEach(b => {
      const r = b.getBoundingClientRect();
      if (!r.height || r.bottom < innerHeight - 250) return;
      if (b.closest(MENU) || b.closest(POPPER)) return; // not inside open menus
      shortenMode(b);
      if (b.querySelector('[data-cms-short]')) tighten(b);
    });
  }

  // runs only when the page changes (MutationObserver), never on a fixed fast timer.
  // Every write below is skipped when nothing changes, so our own edits do not wake it again.
  let lastRun = 0, timer = 0, heavyAt = 0;
  function tick() {
    timer = 0;
    lastRun = performance.now();
    if (!button && document.body) createButton();
    markModelItems();
    openEffortNow();
    placeEffort();
    const now = performance.now();
    if ((!sel || !sel.isConnected) && now - lastLook > 500) { lastLook = now; sel = findSelector(); }
    if (now - lastShort > 300) { lastShort = now; shortenToolbar(); }
    if (button) {
      if (sel && sel.isConnected && sel.parentNode) {
        if (button.nextSibling !== sel) sel.parentNode.insertBefore(button, sel);
        // layout work: only when the selector changed since the last time
        const sig = sel.textContent;
        if (sig !== button.dataset.cmsSig) {
          button.dataset.cmsSig = sig;
          tighten(sel);
          hideName(sel);
          const s = getComputedStyle(sel);
          button.style.fontFamily = s.fontFamily;
          button.style.fontSize = s.fontSize;
          button.style.color = s.color;
        }
        const m = currentModel();
        const label = m ? SHORT[m] : '···';
        if (button.textContent !== label) button.textContent = label;
        const title = m || 'Model not in the cycle (click for Haiku)';
        if (button.title !== title) button.title = title;
      } else if (button.isConnected) button.remove();
    }
    // the effort submenu needs a few quick passes while it opens and settles
    if (effort) schedule(60);
  }
  function schedule(delay) {
    if (timer) return;
    const wait = Math.max(delay || 0, 150 - (performance.now() - lastRun), 0);
    timer = setTimeout(tick, wait);
  }
  new MutationObserver(() => schedule(0)).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(() => schedule(0), 2000);   // safety net
  schedule(0);
})();
