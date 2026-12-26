'use strict';
// Runs in every page of the browser pane, in its own isolated world: it gives the page nothing
// (no bridge, no IPC) and only draws the suggestions of text fields with a <datalist>.
//
// Electron opens its own <datalist> popup at the field's place in the page, but measured from the
// corner of the window, so in the pane it lands over the sidebar (AutofillPopup::CreateView gets
// the window's content view as parent, not the page's). Its popup stays away when no option is
// enabled: the options are disabled while their field has the focus, and the list is drawn here.

const TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'number']);
const MAX_ROWS = 500;
const MAX_HEIGHT = 360;

let field = null;       // the focused field with a datalist
let data = null;        // its datalist
const held = new Set(); // the options disabled here
let box = null;         // { host, shadow, list, rows, at } while the list shows
let wanted = false;     // the user typed or opened the list and has not picked or dismissed it

const CSS = `
  .list { box-sizing: border-box; overflow-y: auto; padding: 4px; border-radius: 6px; cursor: default; user-select: none;
    background: light-dark(#fff, #282828); color: light-dark(#1a1a1a, #eee);
    border: 1px solid light-dark(#bbb, #555); box-shadow: 0 4px 16px rgb(0 0 0 / .3); }
  .row { display: flex; gap: 12px; justify-content: space-between; padding: 4px 8px; border-radius: 4px; white-space: nowrap; }
  .row span { overflow: hidden; text-overflow: ellipsis; }
  .row span + span { opacity: .65; }
  .row.on { background: light-dark(#e4e4e4, #444); }`;

const usable = el => el instanceof HTMLInputElement && TYPES.has(el.type) && !!el.list && !el.readOnly && !el.disabled;

// ---- holding the options ----

const watcher = new MutationObserver(() => {
  if (!field) return;
  hold();
  if (wanted && (box || field.value)) show();
});

function hold() {
  if (field.list !== data) {
    release();
    data = field.list;
    if (data) watcher.observe(data, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['value', 'label', 'disabled'] });
  }
  if (!data) return;
  for (const o of data.querySelectorAll('option')) if (!o.disabled) { o.disabled = true; held.add(o); }
  watcher.takeRecords(); // our own changes
}

function release() {
  watcher.disconnect();
  for (const o of held) o.disabled = false;
  held.clear();
  data = null;
}

function leave() { hide(); wanted = false; release(); field = null; }

function enter(el) {
  if (el === field) return;
  leave();
  if (!usable(el)) return;
  field = el;
  hold();
}

// ---- the list ----

function matches() {
  const q = field.value.toLowerCase();
  const out = [];
  for (const o of data ? data.querySelectorAll('option') : []) {
    if (!held.has(o) || !o.value) continue;
    if (q && !o.value.toLowerCase().includes(q) && !o.label.toLowerCase().includes(q)) continue;
    out.push({ value: o.value, label: o.label === o.value ? '' : o.label });
    if (out.length === MAX_ROWS) break;
  }
  return out;
}

/** Everything outside an open modal dialog is inert, so the list goes into the field's own. */
function parentFor(el) {
  for (let n = el; n; n = n.parentNode || n.host) if (n instanceof HTMLDialogElement && n.matches(':modal')) return n;
  return document.documentElement;
}

function show() {
  hold();
  const rows = matches();
  if (!rows.length) return hide();
  wanted = true;
  if (!box) {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet(); // not a <style>: a page's CSP may forbid those
    sheet.replaceSync(CSS);
    shadow.adoptedStyleSheets = [sheet];
    const list = document.createElement('div');
    list.className = 'list';
    shadow.append(list);
    const cs = getComputedStyle(field);
    const css = {
      all: 'initial', position: 'fixed', inset: 'auto', margin: '0', padding: '0', border: '0', background: 'none', overflow: 'visible',
      'color-scheme': cs.colorScheme === 'normal' ? 'light' : cs.colorScheme, direction: cs.direction,
      'font-family': cs.fontFamily, 'font-size': cs.fontSize, 'line-height': '1.4',
    };
    for (const [k, v] of Object.entries(css)) host.style.setProperty(k, v, 'important');
    host.popover = 'manual'; // the top layer: above everything the page draws
    parentFor(field).append(host);
    host.showPopover();
    host.style.setProperty('display', 'block', 'important');
    box = { host, shadow, list, rows, at: -1 };
    requestAnimationFrame(follow);
  }
  box.rows = rows;
  box.at = -1;
  box.list.replaceChildren(...rows.map(r => {
    const row = document.createElement('div');
    row.className = 'row';
    for (const text of [r.value, r.label]) if (text) { const s = document.createElement('span'); s.textContent = text; row.append(s); }
    return row;
  }));
  place();
}

function hide() { if (box) { box.host.remove(); box = null; } }

function place() {
  const r = field.getBoundingClientRect();
  if (!field.isConnected || !r.width || r.bottom < 0 || r.top > innerHeight) return hide();
  const below = innerHeight - r.bottom - 4, above = r.top - 4;
  const { host, list } = box;
  list.style.minWidth = `${Math.min(r.width, innerWidth)}px`;
  list.style.maxWidth = `${innerWidth}px`;
  list.style.maxHeight = `${MAX_HEIGHT}px`;
  const up = below < Math.min(list.scrollHeight + 2, MAX_HEIGHT) && above > below;
  list.style.maxHeight = `${Math.max(40, Math.min(MAX_HEIGHT, up ? above : below))}px`;
  const size = list.getBoundingClientRect();
  const left = getComputedStyle(field).direction === 'rtl' ? r.right - size.width : r.left;
  host.style.setProperty('left', `${Math.max(0, Math.min(left, innerWidth - size.width))}px`, 'important');
  host.style.setProperty('top', `${up ? r.top - size.height - 2 : r.bottom + 2}px`, 'important');
}

/** While the list shows it stays with its field (scrolling, a layout change, the field removed). */
function follow() {
  if (!box) return;
  const r = field.getBoundingClientRect();
  const key = [r.left, r.top, r.width, r.height, innerWidth, innerHeight, field.isConnected].join();
  if (key !== box.key) { box.key = key; place(); }
  if (box) requestAnimationFrame(follow);
}

function mark(i, scroll) {
  const rows = box.list.children;
  if (rows[box.at]) rows[box.at].classList.remove('on');
  box.at = i;
  if (!rows[i]) return;
  rows[i].classList.add('on');
  if (scroll) rows[i].scrollIntoView({ block: 'nearest' });
}

function pick(i) {
  const el = field, { value } = box.rows[i];
  hide();
  wanted = false;
  // The setter of this world: a framework that wraps the page's own (React) still sees a change.
  el.value = value;
  el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertReplacementText', data: value }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

// ---- events: on window, capturing, so they come before the page's own ----

const on = (type, fn) => window.addEventListener(type, e => { if (e.isTrusted) fn(e); }, { capture: true, passive: false });
const swallow = e => { e.preventDefault(); e.stopImmediatePropagation(); };
const rowAt = e => {
  const el = box.shadow.elementFromPoint(e.clientX, e.clientY);
  const row = el && el.closest('.row');
  return row ? [...box.list.children].indexOf(row) : -1;
};
const overArrow = e => {
  const r = field.getBoundingClientRect(), cs = getComputedStyle(field);
  return cs.direction === 'rtl'
    ? e.clientX < r.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft) + 20
    : e.clientX > r.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight) - 20;
};

on('focusin', e => enter(e.composedPath()[0]));
on('focusout', leave);
on('blur', e => { if (e.target === window) { hide(); wanted = false; } });
on('pagehide', leave);

// A press on the list is not the page's business: it would close a dialog or menu of its own.
for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'mousemove', 'pointermove']) {
  on(type, e => {
    if (!box || e.composedPath()[0] !== box.host) return;
    if (type === 'mousemove') { const i = rowAt(e); if (i >= 0 && i !== box.at) mark(i); }
    if (type === 'click' && e.button === 0) { const i = rowAt(e); if (i >= 0) pick(i); }
    swallow(e);
  });
}

let pressed = false; // this press already opened or closed the list
on('mousedown', e => {
  pressed = false;
  if (!field || e.button !== 0 || e.composedPath()[0] !== field) return;
  pressed = true;
  if (box) { hide(); wanted = false; } else show();
});
on('click', e => {
  // The press that focuses a field opens the list only on its arrow.
  if (!pressed && field && e.button === 0 && e.detail && e.composedPath()[0] === field && overArrow(e)) show();
});

on('input', e => {
  if (!field || e.composedPath()[0] !== field) return;
  if (field.value) { wanted = true; show(); } else hide();
});

on('keydown', e => {
  if (!field || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.composedPath()[0] !== field) return;
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!box) {
    if (step && !e.shiftKey && field.type !== 'number') { show(); if (box) swallow(e); }
    return;
  }
  const n = box.rows.length;
  if (step && !e.shiftKey) { mark(box.at < 0 ? (step > 0 ? 0 : n - 1) : (box.at + step + n) % n, true); swallow(e); }
  else if (e.key === 'Escape') { hide(); wanted = false; swallow(e); }
  else if (e.key === 'Enter') { if (box.at >= 0) { pick(box.at); swallow(e); } else { hide(); wanted = false; } }
  else if (e.key === 'Tab' && box.at >= 0) pick(box.at);
});
