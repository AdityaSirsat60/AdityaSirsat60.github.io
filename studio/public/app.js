// IMXD Site Studio: editor UI. Forms are generated from ../.pages.yml (via /api/schema).
//
// Three steps for every change:
//   1. Edit     the preview shows it (with Live on, as you type). Nothing is final yet.
//   2. Save     keeps the changes on this computer. "Revert all" undoes everything since the last save.
//   3. Publish  sends the saved changes to GitHub; imxd.in updates a minute or two later.

import { createBodyEditor } from './rich.js';
import { sortable, moveItem } from './sortable.js';

const $ = sel => document.querySelector(sel);

/** Tiny DOM helper: h('div', {class: 'x', onclick: fn}, child, 'text', ...) */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/__studio' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Studio': '1' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('is-error', isError);
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, isError ? 7000 : 2600);
}

const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const labelOf = f => (f.label === false ? '' : f.label || f.name.replace(/[_-]+/g, ' ').replace(/^./, c => c.toUpperCase()));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const state = {
  schema: null,
  view: null,          // { kind: 'file'|'collection'|'entry', item, path }
  data: null,          // working copy being edited
  body: null,          // page content (markdown/HTML) for entries
  original: null,      // JSON of what is in the file now, to see what changed
  dirty: false,        // the form has changes not yet written to the file
  writing: false,
  history: [],
  changes: { drafts: [], unpublished: [], canPublish: false },
  rerender: null,      // redraws the open form from state.data
};

function snapshot() { return JSON.stringify({ d: state.data, b: state.body }); }

function markDirty() {
  const was = state.dirty;
  state.dirty = snapshot() !== state.original;
  // The status panel says "unsaved" the moment something changes, not at the next poll.
  if (was !== state.dirty) renderChanges(); else updateDirtyUi();
  if (state.dirty && live.on) scheduleLiveWrite();
  if (state.dirty) previewActivity.pending(live.on);
  state.onChange?.();
}

function updateDirtyUi() {
  const unsavedHere = state.dirty || (state.view?.path && state.changes.drafts.some(d => d.path === state.view.path));
  const dot = $('#dirty-dot');
  if (dot) dot.hidden = !unsavedHere;
  const btn = $('#save-btn');
  if (btn) btn.disabled = state.writing || !(state.dirty || state.changes.drafts.length);
}

// ---------------------------------------------------------------------------
// Writing, saving, reverting
//
// Live on:  changes are written to the files shortly after you stop typing, as
//           unsaved drafts, and the preview updates. Save keeps them.
// Live off: changes stay in the form until you click Save.
// ---------------------------------------------------------------------------

const live = { on: localStorage.getItem('studio.live') !== '0', timer: null };

function scheduleLiveWrite() {
  clearTimeout(live.timer);
  live.timer = setTimeout(async () => {
    live.timer = null;
    if (!live.on || !state.dirty) return;
    if (document.querySelector('#editor .is-invalid')) { previewActivity.blocked('Fix the value marked in red to update the preview'); return; }
    await writeForm();
  }, 800);
}

function setLive(on) {
  live.on = on;
  localStorage.setItem('studio.live', on ? '1' : '0');
  const sw = $('#live-switch');
  if (sw) sw.checked = on;
  document.body.classList.toggle('is-live', on);
  if (on && state.dirty) scheduleLiveWrite();
}

/** Write the form to its file (as an unsaved draft). Returns true when it worked. */
async function writeForm() {
  if (!state.dirty || !state.view || state.view.kind === 'collection') return true;
  if (state.writing) { await new Promise(r => setTimeout(r, 120)); return writeForm(); }
  state.writing = true; updateDirtyUi();
  const view = state.view;           // the page being written, even if you open another meanwhile
  const sent = snapshot();
  previewActivity.saving();
  try {
    const { kind, item, path } = view;
    const { d, b } = JSON.parse(sent);
    const res = kind === 'file'
      ? await api(`/api/file?name=${encodeURIComponent(item.name)}`, { method: 'PUT', body: { data: d } })
      : await api(`/api/entry?collection=${encodeURIComponent(item.name)}&path=${encodeURIComponent(path)}`, { method: 'PUT', body: { data: d, body: b } });
    if (state.view === view) state.original = sent;
    if (res.changed) previewActivity.waitForBuild();
    else previewActivity.idle();
    return true;
  } catch (e) {
    toast(`Couldn't update the file: ${e.message}`, true);
    previewActivity.idle();
    return false;
  } finally {
    state.writing = false;
    if (state.view === view) state.dirty = snapshot() !== state.original;
    renderChanges();
    refreshChanges();
  }
}

async function saveAll() {
  if (state.writing) return;
  if (document.querySelector('#editor .is-invalid') &&
      !confirm('Some boxes are marked in red: a box that must be filled in is empty, or a value is one the site can\'t use. Save anyway?')) return;
  clearTimeout(live.timer); live.timer = null;
  if (!(await writeForm())) return;
  try {
    await api('/api/save', { method: 'POST' });
    toast('Saved on this computer. Use Publish to put it on imxd.in.');
  } catch (e) { toast(`Couldn't save: ${e.message}`, true); }
  refreshChanges();
}

async function revertAll() {
  const n = state.changes.drafts.length + (state.dirty ? 1 : 0);
  if (!n) return;
  const list = state.changes.drafts.map(d => `• ${d.name}`).slice(0, 12).join('\n');
  if (!confirm(`Undo all unsaved changes and go back to the last save?\n\n${list || '• the page you are editing'}\n\nThis can't be undone.`)) return;
  clearTimeout(live.timer); live.timer = null;
  try {
    const res = await api('/api/revert', { method: 'POST' });
    state.dirty = false; state.original = snapshot();
    toast(res.reverted.length ? `Reverted ${plural(res.reverted.length, 'file')}.` : 'Reverted.');
    previewActivity.waitForBuild();
    reopenCurrent();
  } catch (e) { toast(`Couldn't revert: ${e.message}`, true); }
  refreshChanges();
}

/** Show the open page again as it is on disk now. */
function reopenCurrent() {
  const v = state.view;
  state.dirty = false;
  if (!v) return;
  if (v.kind === 'file') openFile(v.item);
  else if (v.kind === 'entry') openEntry(v.item, v.path, v.filter, { quiet: true });
  else if (v.kind === 'collection') openCollection(v.item);
}

function confirmLeave() {
  if (!state.dirty) return true;
  if (live.on) { clearTimeout(live.timer); live.timer = null; writeForm(); return true; } // keep it as a draft
  return confirm('This page has changes that are not saved. Leave without saving them?');
}

window.addEventListener('beforeunload', e => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveAll(); }
});

// ---------------------------------------------------------------------------
// Unsaved / unpublished panel and publishing
// ---------------------------------------------------------------------------

let changesTimer = null;
async function refreshChanges() {
  clearTimeout(changesTimer);
  try {
    state.changes = await api('/api/changes');
  } catch { /* studio stopped; the status line says so */ }
  renderChanges();
  changesTimer = setTimeout(refreshChanges, 5000);
}

function renderChanges() {
  const c = state.changes;
  const drafts = c.drafts?.length || 0;
  const unsaved = drafts + (state.dirty && !c.drafts?.some(d => d.path === state.view?.path) ? 1 : 0);
  const unpublished = (c.unpublished?.length || 0);
  const box = $('#changes');
  box.replaceChildren(...[
    h('div', { class: `chg__row${unsaved ? ' is-on' : ''}` },
      h('span', { class: 'chg__dot chg__dot--save' }),
      h('span', { class: 'chg__text' }, unsaved ? h('strong', {}, `${plural(unsaved, 'unsaved change')}`) : 'All changes saved',
        unsaved ? h('small', {}, 'Only in the preview until you save') : null),
    ),
    unsaved ? h('div', { class: 'chg__btns' },
      h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: revertAll, title: 'Undo everything since the last save' }, 'Revert all'),
      h('button', { class: 'btn btn--small', type: 'button', onclick: saveAll, title: 'Save (Ctrl+S)' }, 'Save')) : null,
    h('div', { class: `chg__row${unpublished || c.unsent ? ' is-on' : ''}` },
      h('span', { class: 'chg__dot chg__dot--pub' }),
      h('span', { class: 'chg__text' },
        unpublished || c.unsent ? h('strong', {}, unpublished ? `${plural(unpublished, 'change')} not on imxd.in yet` : 'Saved changes not sent to GitHub yet') : 'Everything is published',
        null),
    ),
    unpublished || c.unsent ? h('div', { class: 'chg__btns' },
      c.canPublish
        ? h('button', { class: 'btn btn--publish btn--small', type: 'button', onclick: openPublish }, 'Publish…')
        : h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: openPublish, title: c.reason || 'Publishing is not possible right now' }, 'Publish…')) : null,
    (unpublished || c.unsent) && !c.canPublish && c.reason ? h('p', { class: 'chg__why' }, shortReason(c.reason)) : null,
  ].filter(Boolean));
  updateDirtyUi();
}

/** One short line for the sidebar; the Publish window shows the full reason. */
function shortReason(r) {
  const branch = String(r).match(/on the "([^"]+)" branch/);
  if (branch) return `This copy is the "${branch[1]}" version. Only the live version (master) can publish.`;
  if (/not saved|unsaved/i.test(r)) return 'Save your changes first.';
  return String(r).split(/(?<=\.)\s/)[0];
}

async function openPublish() {
  const dlg = $('#publish-dialog');
  const body = $('#publish-body');
  if (state.dirty && live.on) await writeForm();
  await refreshChanges();
  const c = state.changes;
  const checks = new Map();
  const list = h('div', { class: 'pub__list' }, ...(c.unpublished || []).map(u => {
    const cb = h('input', { type: 'checkbox', checked: !u.unsaved, disabled: u.unsaved });
    checks.set(u.path, cb);
    return h('label', { class: 'pub__item' }, cb,
      h('span', {}, h('strong', {}, u.name), h('small', {}, `${u.path} · ${u.kind === 'new' ? 'new' : u.kind === 'deleted' ? 'deleted' : 'changed'}${u.unsaved ? ' · not saved yet' : ''}`)));
  }));
  const titles = (c.unpublished || []).filter(u => !u.unsaved).map(u => u.name.replace(/^[^:]+: /, ''));
  const msg = h('input', { type: 'text', class: 'pub__msg', value: titles.length ? `Update ${titles.slice(0, 3).join(', ')}${titles.length > 3 ? ` and ${titles.length - 3} more` : ''}` : 'Update the website' });
  const result = h('div', { class: 'pub__result', hidden: true });
  const go = h('button', { class: 'btn btn--publish', type: 'button', disabled: !c.canPublish }, 'Publish to imxd.in');
  go.onclick = async () => {
    const paths = [...checks].filter(([, cb]) => cb.checked).map(([p]) => p);
    if (!paths.length && !c.unsent) { toast('Tick at least one change to publish.', true); return; }
    go.disabled = true; go.textContent = 'Publishing…';
    result.hidden = false; result.className = 'pub__result'; result.textContent = 'Sending your changes to GitHub. This can take up to a minute; a GitHub sign-in window may open.';
    try {
      const r = await api('/api/publish', { method: 'POST', body: { paths, message: msg.value } });
      result.className = `pub__result ${r.ok ? 'is-ok' : 'is-error'}`;
      result.textContent = r.ok
        ? `Published (commit ${r.commit}). imxd.in shows the changes in about 1–2 minutes.`
        : r.error;
      if (!r.ok) result.append(h('details', {}, h('summary', {}, 'Details'), h('pre', {}, r.steps.map(s => `${s.ok ? '✓' : '✗'} ${s.label}\n${s.out}`).join('\n\n'))));
      go.textContent = r.ok ? 'Done' : 'Try again';
      go.disabled = r.ok;
    } catch (e) {
      result.className = 'pub__result is-error'; result.textContent = e.message;
      go.disabled = false; go.textContent = 'Try again';
    }
    refreshChanges();
  };
  body.replaceChildren(...[
    c.reason ? h('div', { class: 'notice' }, c.reason) : null,
    (c.unpublished || []).length ? h('p', { class: 'muted' }, 'These saved changes are on this computer but not on the live website yet. Untick anything you don\'t want to publish now.') : null,
    (c.unpublished || []).length ? list : h('p', { class: 'muted' }, c.unsent ? 'Your last publish was saved here but did not reach GitHub. Publish sends it again.' : 'Nothing to publish.'),
    h('label', { class: 'field__label' }, 'Short note about the change (shown in the website\'s history)'),
    msg,
    result,
    h('div', { class: 'pub__actions' }, h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => dlg.close() }, 'Close'), go),
  ].filter(Boolean));
  if (!dlg.open) dlg.showModal();
}

// ---------------------------------------------------------------------------
// Sidebar: sections with their items underneath
// ---------------------------------------------------------------------------

const ICONS = {
  file: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L13 5v9.5H4z" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M9.5 1.5V5H13" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  collection: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="3" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="2" y="8" width="12" height="3" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M4 13.5h8" stroke="currentColor" stroke-width="1.3"/></svg>',
  settings: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.3" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" stroke="currentColor" stroke-width="1.3"/></svg>',
  lists: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 4h8M5.5 8h8M5.5 12h8" stroke="currentColor" stroke-width="1.3"/><circle cx="2.8" cy="4" r="1" fill="currentColor"/><circle cx="2.8" cy="8" r="1" fill="currentColor"/><circle cx="2.8" cy="12" r="1" fill="currentColor"/></svg>',
  content: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="9" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="2" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="9" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
};
const icon = name => { const s = h('span', { class: 'ico' }); s.innerHTML = ICONS[name] || ICONS.file; return s; };

function renderNav() {
  const nav = $('#nav');
  nav.replaceChildren();
  const closed = new Set(JSON.parse(localStorage.getItem('studio.navClosed') || '[]'));
  const section = (key, label, iconName, hint, items) => {
    const isClosed = closed.has(key);
    const list = h('div', { class: 'nav__items', hidden: isClosed });
    const head = h('button', { class: 'nav__head', type: 'button', 'aria-expanded': String(!isClosed), onclick: () => {
      const nowClosed = !list.hidden; list.hidden = nowClosed; head.setAttribute('aria-expanded', String(!nowClosed));
      nowClosed ? closed.add(key) : closed.delete(key);
      localStorage.setItem('studio.navClosed', JSON.stringify([...closed]));
    } }, h('span', { class: 'nav__caret' }, '▾'), icon(iconName), h('span', { class: 'nav__head-text' }, label, hint ? h('small', {}, hint) : null));
    for (const item of items) {
      list.append(h('button', {
        class: 'nav__item', type: 'button', 'data-name': item.name,
        title: item.type === 'collection' ? `${item.label || item.name}: a list of pages (${item.path}/)` : `${item.label || item.name} (${item.path})`,
        onclick: () => { if (confirmLeave()) item.type === 'file' ? openFile(item) : openCollection(item); },
      }, icon(item.type === 'collection' ? 'collection' : 'file'), h('span', {}, item.label || item.name)));
    }
    nav.append(h('div', { class: 'nav__section' }, head, list));
  };
  const groupIcons = { site_settings: 'settings', lists: 'lists' };
  const groupHints = { site_settings: 'Look, menus, homepage', lists: 'Lists shown on several pages' };
  for (const g of state.schema.content.filter(i => i.type === 'group')) {
    section(g.name, g.label || g.name, groupIcons[g.name] || 'lists', groupHints[g.name], g.items || []);
  }
  const top = state.schema.content.filter(i => i.type !== 'group');
  if (top.length) section('content', 'Pages', 'content', 'One page per entry', top);
  setActiveNav(state.view?.item?.name);
}

function setActiveNav(name) {
  document.querySelectorAll('.nav__item').forEach(b => b.classList.toggle('is-active', b.dataset.name === name));
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

// Where the preview goes when something is opened. "@bottom" scrolls to the end
// of the page (the footer is at the bottom of every page).
const FILE_PREVIEW = { theme: '/', homepage: '/', navigation: '/', footer: '/@bottom', updates: '/updates/', courses: '/courses', people_page: '/people' };
// Lists show the page that lists them. People are shown on the People page, not on pages of their own.
const COLLECTION_PREVIEW = { projects: '/projects', showcases: '/student-projects', publications: '/publications', activities: '/activities', people: '/people', posts: '/updates/', openings: '/openings' };

function siteUrl(p) { return `${location.origin}${p || '/'}`; }

function previewGo(p, { push = true } = {}) {
  const frame = $('#preview');
  const toBottom = /@bottom$/.test(p || '');
  p = (p || '/').replace(/@bottom$/, '');
  if (push && state.history[state.history.length - 1] !== p) state.history.push(p);
  showPreviewUrl(p);
  frame.dataset.scrollEnd = toBottom ? '1' : '';
  // Same page already showing: just scroll it instead of loading it again.
  try {
    const win = frame.contentWindow;
    if (win && win.location.pathname + win.location.search === p && win.document.readyState === 'complete') {
      win.scrollTo({ top: toBottom ? win.document.documentElement.scrollHeight : 0, behavior: 'smooth' });
      frame.dataset.scrollEnd = '';
      return;
    }
  } catch { /* not our page */ }
  frame.src = p;
}

function showPreviewUrl(p) {
  $('#pv-url').value = siteUrl(p);
  $('#pv-open').href = siteUrl(p);
}

/** Reload the page the preview is on, keeping the scroll position. */
function previewReload() {
  const frame = $('#preview');
  try {
    const win = frame.contentWindow;
    frame.dataset.restoreY = String(win.scrollY || 0);
    win.location.reload();
  } catch {
    frame.src = frame.getAttribute('src') || '/';
  }
}

/**
 * What the preview is doing, shown as a badge over it:
 *   pending   you're typing; the change goes to the preview when you pause
 *   saving    sending the change
 *   building  the site is being rebuilt with it
 *   done      the preview now shows it (fades out)
 */
const previewActivity = (() => {
  let mode = 'idle', expectAfter = null, doneTimer = null;
  const badge = () => $('#pv-activity');
  const show = (m, text) => {
    mode = m;
    const b = badge(); if (!b) return;
    clearTimeout(doneTimer);
    b.dataset.mode = m;
    b.querySelector('.pv-activity__text').textContent = text;
    b.hidden = m === 'idle';
    $('.preview__frame-wrap')?.classList.toggle('is-updating', m === 'saving' || m === 'building');
    if (m === 'done') doneTimer = setTimeout(() => show('idle', ''), 1800);
  };
  return {
    get mode() { return mode; },
    pending(isLive) { if (mode === 'idle' || mode === 'done' || mode === 'blocked') show('pending', isLive ? 'Change noticed… updating when you pause typing' : 'Not in the preview yet: click Save to see it'); },
    blocked(text) { show('blocked', text); },
    saving() { show('saving', 'Sending your change to the preview…'); },
    waitForBuild() { expectAfter = lastBuildId; show('building', 'Updating the preview…'); },
    idle() { show('idle', ''); },
    /** Called with every status poll. */
    status(s) {
      if (s.state === 'error') { show('error', 'The preview could not be updated (see the message below)'); expectAfter = null; return; }
      if ((s.queued || s.state === 'building') && mode !== 'pending' && mode !== 'saving') show('building', 'Updating the preview…');
      if (expectAfter !== null && s.buildId > expectAfter && s.state === 'ready' && !s.queued) { expectAfter = null; show('done', 'Preview updated'); }
      else if (expectAfter === null && mode === 'building' && s.state === 'ready' && !s.queued) show('done', 'Preview updated');
    },
  };
})();

function setupPreview() {
  const frame = $('#preview');
  frame.addEventListener('load', () => {
    try {
      const win = frame.contentWindow;
      const p = win.location.pathname + win.location.search + win.location.hash;
      showPreviewUrl(p);
      if (state.history[state.history.length - 1] !== p) state.history.push(p);
      if (frame.dataset.scrollEnd) {
        frame.dataset.scrollEnd = '';
        const end = () => win.scrollTo(0, win.document.documentElement.scrollHeight);
        end(); setTimeout(end, 400); setTimeout(end, 1200);
      }
      const y = Number(frame.dataset.restoreY || 0);
      if (y) {
        win.scrollTo(0, y);
        // Images and the 360 banner can shift the page as they load; settle once more.
        setTimeout(() => win.scrollTo(0, y), 400);
      }
      frame.dataset.restoreY = '';
    } catch { /* not our page */ }
    hideFrameScrollbar(!!device.width);
  });
  // Narrow windows have no room for the preview beside the form: it opens as a panel.
  const toggle = $('#pv-toggle');
  const showPanel = on => {
    document.body.classList.toggle('show-preview', on);
    toggle.setAttribute('aria-expanded', String(on));
    toggle.textContent = on ? 'Hide preview' : 'Show preview';
    if (on) fitDevice();
  };
  toggle.onclick = () => showPanel(!document.body.classList.contains('show-preview'));
  $('#pv-close').onclick = () => { showPanel(false); toggle.focus(); };
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('show-preview') && !document.querySelector('dialog[open]')) showPanel(false); });
  $('#live-switch').checked = live.on;
  document.body.classList.toggle('is-live', live.on);
  $('#live-switch').onchange = e => setLive(e.target.checked);
  $('#pv-reload').onclick = previewReload;
  $('#rebuild').onclick = async () => {
    try { await api('/api/build', { method: 'POST' }); previewActivity.waitForBuild(); }
    catch (e) { toast(`Couldn't start a rebuild: ${e.message}`, true); }
  };
  $('#pv-back').onclick = () => {
    if (state.history.length > 1) { state.history.pop(); previewGo(state.history[state.history.length - 1], { push: false }); }
  };
  $('#pv-url').addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    let v = e.target.value.trim();
    try { const u = new URL(v, siteUrl('/')); v = u.pathname + u.search + u.hash; } catch { /* keep as typed */ }
    previewGo(v.startsWith('/') ? v : '/' + v);
  });
  document.querySelectorAll('.preview__sizes button').forEach(b => {
    b.onclick = () => {
      document.querySelectorAll('.preview__sizes button').forEach(x => x.classList.toggle('is-on', x === b));
      device.width = b.dataset.w === 'desktop' ? null : Number(b.dataset.w);
      try { localStorage.setItem('studio.device', b.dataset.w); } catch { /* ignore */ }
      fitDevice();
    };
  });
  let savedDevice = null;
  try { savedDevice = localStorage.getItem('studio.device'); } catch { /* ignore */ }
  document.querySelector(`.preview__sizes button[data-w="${savedDevice}"]`)?.click();
  new ResizeObserver(fitDevice).observe($('.preview__frame-wrap'));
}

// Tablet and phone previews: the page is laid out at the device's real width
// (scaled down if the panel is narrower), without a scrollbar taking up width.
const device = { width: null };
function fitDevice() {
  const wrap = $('.preview__frame-wrap'), box = $('#pv-device'), frame = $('#preview');
  const w = device.width;
  wrap.classList.toggle('is-device', !!w);
  if (!w) { box.style.cssText = ''; frame.style.cssText = ''; hideFrameScrollbar(false); return; }
  const pad = 24;
  const scale = Math.min(1, (wrap.clientWidth - pad * 2) / w);
  const height = (wrap.clientHeight - pad * 2) / scale;
  box.style.cssText = `width:${w * scale}px;height:${height * scale}px`;
  frame.style.cssText = `width:${w}px;height:${height}px;transform:scale(${scale});transform-origin:0 0`;
  box.dataset.label = `${w} px${scale < 1 ? ` · shown at ${Math.round(scale * 100)}%` : ''}`;
  hideFrameScrollbar(true);
}

function hideFrameScrollbar(hide) {
  try {
    const doc = $('#preview').contentDocument;
    if (!doc?.head) return;
    let st = doc.getElementById('studio-no-scrollbar');
    if (hide && !st) {
      st = doc.createElement('style');
      st.id = 'studio-no-scrollbar';
      st.textContent = 'html{scrollbar-width:none}html::-webkit-scrollbar{display:none}';
      doc.head.append(st);
    } else if (!hide && st) st.remove();
  } catch { /* not our page */ }
}

// Preview status from the site builder
let lastState = null, lastBuildId = null;
async function pollStatus() {
  let delay = 1000;
  try {
    const s = await api('/api/status');
    const el = $('#status');
    el.dataset.state = s.state;
    const text = {
      starting: 'Building the preview (about 15 seconds)…',
      building: 'Updating the preview…',
      ready: s.seconds ? `Preview up to date (built in ${Number(s.seconds).toFixed(1)} s)` : 'Preview up to date',
      error: `Preview build problem:\n${s.message}`,
      stopped: s.message || 'Preview stopped',
      external: 'Preview: not building (--no-jekyll)',
    }[s.state] || s.state;
    el.querySelector('.status__text').textContent = text;

    const msg = $('#preview-msg');
    if (s.state === 'starting') { msg.hidden = false; msg.textContent = 'Starting the site preview…\nThe first build takes about 10–20 seconds.'; }
    else if (s.state === 'error' && lastState !== 'error') {
      msg.hidden = false;
      msg.textContent = `The site didn't build after the last change:\n\n${s.message}\n\nUndo the change (or use Revert all), or fix the value.`;
    } else if (s.state === 'ready') msg.hidden = true;

    // A build finished (after a change here or one made elsewhere): show the new version.
    if (s.state === 'ready' && lastBuildId !== null && s.buildId !== lastBuildId) previewReload();
    lastBuildId = s.buildId; lastState = s.state;
    previewActivity.status(s);
    if (s.queued || s.state === 'building' || previewActivity.mode === 'building') delay = 400;
  } catch {
    const el = $('#status');
    el.dataset.state = 'stopped';
    el.querySelector('.status__text').textContent = 'Studio is not running. Start it again with "Start Studio".';
  }
  setTimeout(pollStatus, delay);
}

// ---------------------------------------------------------------------------
// Editor shell
// ---------------------------------------------------------------------------

function editorShell({ title, subtitle, actions = [], back, crumbs = [] }) {
  const ed = $('#editor');
  ed.replaceChildren();
  state.onChange = null;
  const head = h('div', { class: 'ed__head' },
    back ? h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: back }, '‹ Back') : null,
    h('div', { class: 'ed__title' },
      crumbs.length ? h('div', { class: 'ed__crumbs' }, ...crumbs.flatMap((c, i) => [i ? h('span', { class: 'ed__sep' }, '›') : null, c])) : null,
      // The file's location is for the curious: shown when you point at the title, not as a line of its own.
      h('h1', { title: subtitle ? `File: ${subtitle}` : undefined }, title, h('span', { id: 'dirty-dot', class: 'dirty-dot', title: 'Not saved yet', hidden: true }))),
    ...actions);
  const body = h('div', { class: 'ed__body' });
  ed.append(head, body);
  // Bars that stick under the header need its height (it grows when the title wraps).
  const setHeadH = () => ed.style.setProperty('--head-h', `${head.offsetHeight}px`);
  setHeadH();
  editorShell.ro?.disconnect();
  editorShell.ro = new ResizeObserver(setHeadH);
  editorShell.ro.observe(head);
  ed.scrollTop = 0;
  return body;
}

function saveButton() {
  return h('button', { id: 'save-btn', class: 'btn', type: 'button', disabled: true, onclick: saveAll, title: 'Save every unsaved change (Ctrl+S)' }, 'Save');
}

function groupOf(item) {
  for (const g of state.schema.content) if (g.type === 'group' && (g.items || []).includes(item)) return g.label || g.name;
  return 'Pages';
}

function unknownFieldsNotice(data, fields) {
  const known = new Set((fields || []).map(f => f.name));
  // Gallery pictures are edited in the page content, where the gallery is.
  for (const m of String(state.body || '').matchAll(/\{%-?\s*include\s+(?:gallery|gallery_captions|flexgallery)\b[^%]*?\bid\s*=\s*"([^"]+)"/g)) known.add(m[1]);
  const extra = Object.keys(data || {}).filter(k => !known.has(k));
  if (!extra.length) return null;
  return h('details', { class: 'notice notice--quiet' },
    h('summary', {}, `Other settings (${extra.length}) are kept as they are`),
    h('p', {}, `This page also has: ${extra.join(', ')}. The form has no boxes for ${extra.length === 1 ? 'it' : 'them'}, and saving leaves ${extra.length === 1 ? 'it' : 'them'} unchanged.`));
}

// Address bar: #file=theme, #collection=projects, #entry=projects:_projects/x.md
function setHash(x) { history.replaceState(null, '', '#' + x); }

function findSchemaItem(name) {
  const walk = items => { for (const i of items || []) { if (i.type === 'group') { const r = walk(i.items); if (r) return r; } else if (i.name === name) return i; } };
  return walk(state.schema?.content);
}

function openFromHash() {
  const m = decodeURIComponent(location.hash.slice(1)).match(/^(file|collection|entry)=([^:]+)(?::(.+))?$/);
  if (!m) return false;
  const item = findSchemaItem(m[2]);
  if (!item) return false;
  if (m[1] === 'file' && item.type === 'file') openFile(item);
  else if (m[1] === 'collection' && item.type === 'collection') openCollection(item);
  else if (m[1] === 'entry' && item.type === 'collection' && m[3]) openEntry(item, m[3]);
  else return false;
  return true;
}

// ---------------------------------------------------------------------------
// Data files
// ---------------------------------------------------------------------------

async function openFile(item) {
  setActiveNav(item.name);
  setHash(`file=${item.name}`);
  const body = editorShell({ title: item.label || item.name, subtitle: item.path, actions: [saveButton()], crumbs: [groupOf(item)] });
  body.append(h('p', { class: 'muted' }, 'Loading…'));
  try {
    const res = await api(`/api/file?name=${encodeURIComponent(item.name)}`);
    state.view = { kind: 'file', item, path: item.path };
    state.data = res.data && typeof res.data === 'object' ? res.data : {};
    state.body = null;
    state.original = snapshot();
    state.dirty = false;
    const draw = () => body.replaceChildren(renderForm(item, item.fields || [], state.data), unknownFieldsNotice(state.data, item.fields) || '');
    state.rerender = draw;
    draw();
    renderChanges();
    previewGo(FILE_PREVIEW[item.name] || '/');
  } catch (e) {
    body.replaceChildren(h('div', { class: 'notice' }, `Couldn't open ${item.path}: ${e.message}`));
  }
}

// ---------------------------------------------------------------------------
// Collections: search, sort and filter
// ---------------------------------------------------------------------------

/** Parse the date formats used on this site into a number for sorting (or null). */
function dateKey(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim();
  let m;
  if ((m = s.match(/^(\d{4})-(\d\d)-(\d\d)/))) return +`${m[1]}${m[2]}${m[3]}`;
  if ((m = s.match(/^(\d{4})(\d\d)(\d\d)$/))) return +s;
  if ((m = s.match(/^(\d\d?)[-/.](\d\d?)[-/.](\d{4})$/))) return +`${m[3]}${m[2].padStart(2, '0')}${m[1].padStart(2, '0')}`;
  if ((m = s.match(/^(\d{4})(?:_\d+)?$/))) return +`${m[1]}0000`;
  const t = Date.parse(s);
  if (!Number.isNaN(t)) { const d = new Date(t); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); }
  return null;
}

const getPath = (obj, p) => p.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);

/** Fields of a collection that are useful for sorting by date. */
function dateFields(item) {
  const out = [];
  const walk = (fields, prefix, labelPrefix) => {
    for (const f of fields || []) {
      if (f.hidden || f.name === 'body') continue;
      const key = prefix + f.name;
      if (f.type === 'object' && !f.list) { walk(f.fields, key + '.', labelOf(f) + ': '); continue; }
      if (f.type === 'date' || /(^|_)(date|year|apply_by)$/.test(f.name)) out.push({ key, label: labelPrefix + labelOf(f) });
    }
  };
  walk(item.fields, '', '');
  return out;
}

/** Fields with a fixed set of values, offered as filters. */
function filterFields(item, entries) {
  const out = [];
  for (const f of item.fields || []) {
    if (f.hidden || f.name === 'body') continue;
    if (f.type === 'boolean') {
      out.push({ key: f.name, label: labelOf(f), options: [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }], test: (d, v) => String(d[f.name] === undefined || d[f.name] === null ? f.default === true : d[f.name] === true || d[f.name] === 'true') === v });
    } else if (f.type === 'select') {
      const vals = selectValues(f);
      const present = new Set(entries.flatMap(e => [].concat(e.data?.[f.name] ?? (f.default ?? '')).map(String)));
      const options = vals.filter(o => present.has(o.value));
      for (const p of present) if (p && !options.some(o => o.value === p)) options.push({ value: p, label: p });
      if (present.has('')) options.push({ value: '', label: '(not set)' });
      if (options.length < 2) continue;
      out.push({ key: f.name, label: labelOf(f), options, test: (d, v) => [].concat(d[f.name] ?? (f.default ?? '')).map(String).includes(v) });
    }
  }
  const folders = [...new Set(entries.map(e => e.folder || ''))];
  if (folders.length > 1) out.unshift({ key: '__folder', label: 'Folder', options: folders.sort().map(f => ({ value: f, label: f || '(top folder)' })), test: (d, v, e) => (e.folder || '') === v });
  return out;
}

const OPENING_LABELS = {
  accepting: 'Accepting applications', shortlisting: 'Shortlisting in progress', interviews: 'Interview invitations sent',
  interviewed: 'Interviews completed', selected: 'Selection emails sent', announced: 'Selections announced',
  filled: 'Position filled', closed: 'Applications closed',
};

async function openCollection(item, keep = {}) {
  setActiveNav(item.name);
  setHash(`collection=${item.name}`);
  state.view = { kind: 'collection', item };
  state.dirty = false;
  state.rerender = null;
  renderChanges();
  const newBtn = h('button', { class: 'btn', type: 'button', onclick: () => newEntry(item) }, '+ New');
  const body = editorShell({ title: item.label || item.name, subtitle: `${item.path}/`, actions: [newBtn], crumbs: [groupOf(item)] });
  body.append(h('p', { class: 'muted' }, 'Loading…'));
  let entries;
  try { entries = (await api(`/api/collection?name=${encodeURIComponent(item.name)}`)).entries; }
  catch (e) { body.replaceChildren(h('div', { class: 'notice' }, e.message)); return; }
  if (COLLECTION_PREVIEW[item.name]) previewGo(COLLECTION_PREVIEW[item.name]);

  const saved = JSON.parse(sessionStorage.getItem(`studio.list.${item.name}`) || '{}');
  const search = h('input', { type: 'search', placeholder: `Search ${entries.length} entries…`, value: keep.q ?? saved.q ?? '', 'aria-label': 'Search' });

  const dates = dateFields(item);
  const sortOptions = [
    { value: 'recent', label: 'Recently edited first' },
    { value: 'title', label: 'Title A–Z' },
    { value: 'title-desc', label: 'Title Z–A' },
    ...dates.flatMap(d => [{ value: `date:${d.key}:desc`, label: `${d.label}: newest first` }, { value: `date:${d.key}:asc`, label: `${d.label}: oldest first` }]),
  ];
  const sort = h('select', { 'aria-label': 'Sort' }, ...sortOptions.map(o => h('option', { value: o.value }, o.label)));
  sort.value = sortOptions.some(o => o.value === saved.sort) ? saved.sort : 'recent';

  const filters = filterFields(item, entries);
  const active = { ...(saved.filters || {}) };
  const filterEls = filters.map(f => {
    const sel = h('select', { 'aria-label': f.label, class: 'filter' },
      h('option', { value: '__any' }, `${f.label}: any`),
      ...f.options.map(o => h('option', { value: o.value }, `${f.label}: ${o.label}`)));
    sel.value = f.key in active && f.options.some(o => o.value === active[f.key]) ? active[f.key] : '__any';
    if (sel.value === '__any') delete active[f.key];
    sel.onchange = () => { if (sel.value === '__any') delete active[f.key]; else active[f.key] = sel.value; draw(); };
    return sel;
  });
  const clear = h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: () => { for (const k of Object.keys(active)) delete active[k]; filterEls.forEach(s => { s.value = '__any'; }); search.value = ''; draw(); } }, 'Clear filters');
  // Filters stay tucked away until asked for; the button shows how many are on.
  const filterBox = h('div', { class: 'coll__filters', id: `filters-${item.name}` }, ...filterEls, clear);
  const filterBtn = h('button', { class: 'btn btn--ghost coll__filter-btn', type: 'button', 'aria-controls': filterBox.id });
  const setFiltersOpen = open => {
    filterBox.hidden = !open;
    filterBtn.setAttribute('aria-expanded', String(open));
    sessionStorage.setItem(`studio.filtersOpen.${item.name}`, open ? '1' : '');
  };
  filterBtn.onclick = () => setFiltersOpen(filterBox.hidden);
  setFiltersOpen(!!sessionStorage.getItem(`studio.filtersOpen.${item.name}`) || Object.keys(active).length > 0);

  const list = h('div', { class: 'coll__list' });
  const count = h('p', { class: 'coll__count' });

  // List or grid (pictures). Grid is offered when entries have pictures.
  const pictureOf = e => { const d = e.data || {}; return d.header?.teaser || d.header?.image || d.pano_image || null; };
  const hasPictures = entries.some(pictureOf);
  let viewMode = hasPictures && saved.view === 'grid' ? 'grid' : 'list';
  const viewBtns = hasPictures ? ['list', 'grid'].map(m => h('button', { type: 'button', class: `seg__btn${m === viewMode ? ' is-on' : ''}`, 'aria-pressed': String(m === viewMode), onclick: () => {
    viewMode = m; viewBtns.forEach(b => { const on = b.dataset.mode === m; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); }); draw();
  }, 'data-mode': m, title: m === 'list' ? 'Show as a list' : 'Show as a grid of pictures', 'aria-label': m === 'list' ? 'List view' : 'Grid view' }, m === 'list' ? '☰' : '▦')) : [];

  const rowPills = e => {
    const pills = [];
    const d = e.data || {};
    if (item.name === 'openings') {
      const st = openingState(d);
      pills.push(h('span', { class: `pill ${st.closed ? 'pill--muted' : 'pill--ok'}` }, st.label));
      if (d.facts?.apply_by) pills.push(h('span', { class: 'pill' }, `Apply by ${d.facts.apply_by}`));
      return pills;
    }
    for (const [k, v] of Object.entries(e.view)) {
      if (k === 'title' || v === undefined || v === null || v === '') continue;
      const f = (item.fields || []).find(x => x.name === k);
      let text = Array.isArray(v) ? v.map(x => selectValues(f || {}).find(o => o.value === String(x))?.label || x).join(', ') : String(v);
      if (f?.type === 'select' && !Array.isArray(v)) text = selectValues(f).find(o => o.value === String(v))?.label || text;
      const no = String(v) === 'no' || v === false;
      if (f && (f.type === 'select' || f.type === 'boolean') && (String(v) === 'yes' || v === true)) continue;
      pills.push(h('span', { class: `pill${no ? ' pill--no' : ''}`, title: f ? labelOf(f) : k }, f && (f.type === 'select' || f.type === 'boolean') && ['yes', 'no', 'true', 'false'].includes(String(v)) ? `${labelOf(f)}: ${text}` : text));
    }
    // Only the last part of the folder (e.g. "2026_ParulARWorkshop"); the full path is in the tooltip.
    if (e.folder) pills.unshift(h('span', { class: 'pill pill--folder', title: `Folder: ${e.folder}` }, e.folder.split('/').pop()));
    return pills;
  };

  const draw = () => {
    sessionStorage.setItem(`studio.list.${item.name}`, JSON.stringify({ q: search.value, sort: sort.value, filters: active, view: viewMode }));
    const qy = search.value.trim().toLowerCase();
    let rows = entries.filter(e => !qy || `${e.title} ${e.path} ${JSON.stringify(e.data || {})}`.toLowerCase().includes(qy));
    for (const f of filters) if (f.key in active) rows = rows.filter(e => f.test(e.data || {}, active[f.key], e));
    const s = sort.value;
    if (s === 'title') rows = [...rows].sort((a, b) => String(a.title).localeCompare(String(b.title)));
    else if (s === 'title-desc') rows = [...rows].sort((a, b) => String(b.title).localeCompare(String(a.title)));
    else if (s.startsWith('date:')) {
      const [, key, dir] = s.split(':');
      rows = [...rows].sort((a, b) => {
        const x = dateKey(getPath(a.data, key)), y = dateKey(getPath(b.data, key));
        if (x === null && y === null) return 0; if (x === null) return 1; if (y === null) return -1;
        return dir === 'asc' ? x - y : y - x;
      });
    } else rows = [...rows].sort((a, b) => b.mtime - a.mtime);
    const nActive = Object.keys(active).length;
    clear.hidden = !nActive && !qy;
    filterBtn.textContent = nActive ? `Filters (${nActive})` : 'Filters';
    filterBtn.classList.toggle('is-on', nActive > 0);
    count.textContent = rows.length === entries.length ? `${entries.length} entries` : `Showing ${rows.length} of ${entries.length}`;
    list.className = viewMode === 'grid' ? 'coll__grid' : 'coll__list';
    const open = e => ({ tabindex: 0, role: 'button', onclick: () => openEntry(item, e.path), onkeydown: ev => { if (ev.key === 'Enter') openEntry(item, e.path); } });
    if (viewMode === 'grid') {
      list.replaceChildren(...rows.map(e => {
        const pic = pictureOf(e);
        const img = h('div', { class: `coll__pic${pic ? '' : ' is-empty'}` });
        if (pic) img.style.backgroundImage = `url("${thumbUrl(pic)}")`;
        return h('div', { class: `coll__card${e.data?.active === 'no' ? ' is-unpublished' : ''}`, ...open(e) },
          img, h('div', { class: 'coll__card-text' }, h('strong', {}, e.title), h('div', { class: 'coll__meta' }, ...rowPills(e))));
      }));
    } else {
      list.replaceChildren(...rows.map(e => h('div', { class: `coll__row${e.data?.active === 'no' ? ' is-unpublished' : ''}`, ...open(e) },
        h('div', { title: `File: ${e.path}` }, h('strong', {}, e.title)),
        h('div', { class: 'coll__meta' }, ...rowPills(e)))));
    }
    if (!rows.length) list.replaceChildren(h('div', { class: 'coll__row coll__row--empty' }, h('small', {}, 'Nothing matches. Try other words, or clear the search and filters.')));
  };
  search.oninput = draw; sort.onchange = draw;
  body.replaceChildren(
    h('div', { class: 'coll__tools' }, search, sort, filters.length ? filterBtn : '', viewBtns.length ? h('span', { class: 'seg', role: 'group', 'aria-label': 'View' }, ...viewBtns) : ''),
    filters.length ? filterBox : '',
    count, list);
  draw();
  search.focus();
}

// Same rule as the studio server, to show the page address before it's created.
const slugify = s => String(s || 'untitled').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'untitled';

// Where a new entry's page appears on the site; entries without pages of their own are left out.
const NEW_ENTRY_ADDRESS = { projects: '/projects/{slug}' };
const NEW_ENTRY_NOTE = {
  projects: 'It starts unpublished, with the standard project sections to fill in. Tick "Published" when it\'s ready.',
  people: 'They appear on the People page once you pick a role and save.',
  openings: 'It appears on the Openings page once you save.',
};

/** Ask for the title of a new entry in a small window. Resolves to the title, or null if cancelled. */
function askNewTitle(item) {
  const noun = (item.label || item.name).replace(/s$/, '').toLowerCase();
  return new Promise(resolve => {
    const dlg = h('dialog', { class: 'pub new-dlg', 'aria-labelledby': 'new-dlg-title' });
    const input = h('input', { type: 'text', id: 'new-dlg-input', class: 'pub__msg', required: true, autocomplete: 'off', placeholder: `e.g. ${item.name === 'projects' ? 'Into the Manhole' : 'A short, clear title'}` });
    const address = h('p', { class: 'new-dlg__addr' });
    const create = h('button', { class: 'btn', type: 'submit', disabled: true }, `Create ${noun}`);
    const sync = () => {
      const t = input.value.trim();
      create.disabled = !t;
      const pattern = NEW_ENTRY_ADDRESS[item.name];
      address.hidden = !pattern || !t;
      if (pattern && t) address.replaceChildren('Web address: ', h('code', {}, `imxd.in${pattern.replace('{slug}', slugify(t))}`));
    };
    input.oninput = sync;
    const form = h('form', { method: 'dialog', class: 'pub__body' },
      h('label', { class: 'field__label', for: 'new-dlg-input' }, 'Title'),
      input, address,
      NEW_ENTRY_NOTE[item.name] ? h('p', { class: 'muted' }, NEW_ENTRY_NOTE[item.name]) : null,
      h('p', { class: 'muted' }, 'Nothing is final until you click Save.'),
      h('div', { class: 'pub__actions' },
        h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => dlg.close('') }, 'Cancel'), create));
    form.onsubmit = e => { e.preventDefault(); if (input.value.trim()) dlg.close(input.value.trim()); };
    dlg.append(h('div', { class: 'pub__head' }, h('strong', { id: 'new-dlg-title' }, `New ${noun}`)), form);
    dlg.addEventListener('close', () => { resolve(dlg.returnValue || null); dlg.remove(); });
    document.body.append(dlg);
    sync();
    dlg.showModal();
    input.focus();
  });
}

async function newEntry(item) {
  const title = await askNewTitle(item);
  if (!title) return;
  try {
    const { path } = await api(`/api/entry?collection=${encodeURIComponent(item.name)}`, { method: 'POST', body: { title } });
    toast(`Created "${title}". It isn't saved until you click Save.`);
    refreshChanges();
    openEntry(item, path);
  } catch (e) { toast(`Couldn't create it: ${e.message}`, true); }
}

async function openEntry(item, path, filter, { quiet = false } = {}) {
  setActiveNav(item.name);
  setHash(`entry=${item.name}:${path}`);
  const back = () => { if (confirmLeave()) openCollection(item); };
  const noun = (item.label || item.name).replace(/s$/, '').toLowerCase();
  // Delete lives at the bottom of the form, away from Save.
  const del = h('div', { class: 'danger-zone' },
    h('div', {}, h('strong', {}, `Delete this ${noun}`), h('small', {}, 'It disappears from the preview. Until you save, Revert all brings it back.')),
    h('button', { class: 'btn btn--danger btn--small', type: 'button', onclick: () => deleteEntry(item, path) }, 'Delete…'));
  const crumbs = [groupOf(item), h('a', { href: '#', onclick: e => { e.preventDefault(); back(); } }, item.label || item.name)];
  const body = editorShell({ title: 'Loading…', subtitle: path, actions: [saveButton()], back, crumbs });
  try {
    const res = await api(`/api/entry?collection=${encodeURIComponent(item.name)}&path=${encodeURIComponent(path)}`);
    state.view = { kind: 'entry', item, path, filter };
    state.data = res.data || {};
    state.body = res.body ?? '';
    state.original = snapshot();
    state.dirty = false;
    $('.ed__title h1').firstChild.textContent = state.data.title || path.split('/').pop();
    const fields = (item.fields || []).filter(f => !f.hidden);
    const bodyField = fields.find(f => f.name === 'body');
    const inBuilder = !!formLayout(item).builder?.body_block;
    state.bodyEditor = bodyField && inBuilder ? renderBodyField(bodyField, { bare: true }) : null;
    const bodyEl = bodyField && !inBuilder ? renderBodyField(bodyField) : '';
    const formEl = h('div');
    const drawForm = () => formEl.replaceChildren(renderForm(item, fields.filter(f => f.name !== 'body'), state.data));
    state.rerender = drawForm;
    drawForm();
    const extras = item.name === 'openings' ? openingPanel() : null;
    body.replaceChildren(extras || '', formEl, bodyEl, unknownFieldsNotice(state.data, item.fields) || '', del);
    renderChanges();
    const previewUrl = COLLECTION_PREVIEW[item.name] === '/people' ? '/people' : res.url;
    if (previewUrl) previewGo(previewUrl);
    else if (!quiet) $('#preview-msg').hidden = true;
  } catch (e) {
    body.replaceChildren(h('div', { class: 'notice' }, `Couldn't open ${path}: ${e.message}`));
  }
}

async function deleteEntry(item, path) {
  const name = state.data?.title || path.split('/').pop();
  if (!confirm(`Delete "${name}"?\n\nIt disappears from the preview now. Until you save, "Revert all" brings it back.`)) return;
  try {
    await api(`/api/entry?collection=${encodeURIComponent(item.name)}&path=${encodeURIComponent(path)}`, { method: 'DELETE' });
    state.dirty = false;
    toast(`Deleted "${name}"`);
    refreshChanges();
    previewActivity.waitForBuild();
    openCollection(item);
  } catch (e) { toast(`Couldn't delete: ${e.message}`, true); }
}

function renderBodyField(f, { bare = false } = {}) {
  const editor = createBodyEditor({
    value: state.body,
    label: labelOf(f),
    onChange: v => { state.body = v; markDirty(); },
    pickImage: (current, done) => openMedia(current, done),
    imageUrl: thumbUrl,
    // Galleries keep their pictures in the page's settings (front matter), by id.
    frontMatter: {
      get: k => clone(state.data[k]),
      set: (k, v) => { state.data[k] = v; markDirty(); },
      has: k => Object.prototype.hasOwnProperty.call(state.data, k),
    },
  });
  if (bare) return h('div', { class: 'field field--body' }, editor);
  return chunk({ key: `${state.view?.item?.name}.__body`, label: labelOf(f), hint: 'Sections, text, images, galleries and videos', open: true, body: h('div', { class: 'field field--body' }, editor), cls: 'chunk--body' });
}

// ---------------------------------------------------------------------------
// Openings: what the website will show, and why
// ---------------------------------------------------------------------------

function parseDmy(s) {
  const m = String(s ?? '').trim().match(/^(\d\d?)[-/.](\d\d?)[-/.](\d{4})$/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  const iso = String(s ?? '').trim().match(/^(\d{4})-(\d\d)-(\d\d)$/);
  return iso ? new Date(+iso[1], +iso[2] - 1, +iso[3]) : null;
}

/** Same rules as _includes/opening-state.html. */
function openingState(d) {
  const applyBy = parseDmy(d.facts?.apply_by);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const deadlinePassed = !!applyBy && today > applyBy;
  const switchedOff = d.open === false || d.open === 'false';
  const closed = switchedOff || deadlinePassed;
  const set = String(d.status ?? '').trim().toLowerCase();
  let key = set;
  if (!set || set === 'accepting') key = deadlinePassed ? 'shortlisting' : closed ? 'closed' : 'accepting';
  if (!OPENING_LABELS[key]) key = 'closed';
  return { key, label: OPENING_LABELS[key], closed, deadlinePassed, switchedOff, set, applyBy, list: closed ? 'Past Openings' : 'Current Openings' };
}

function openingPanel() {
  const box = h('div', { class: 'osp' });
  const fmt = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const fix = (text, fn) => h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: () => { fn(); state.rerender?.(); markDirty(); draw(); } }, text);
  const draw = () => {
    const d = state.data;
    const s = openingState(d);
    const notes = [];
    if (!s.switchedOff && s.deadlinePassed) {
      notes.push(h('li', {}, `The apply-by date (${fmt(s.applyBy)}) has passed, so the opening counts as closed even though "Open" is ticked. To accept applications again, set a new date in Quick facts › Apply by.`));
    }
    if (!s.switchedOff && s.set && s.set !== 'accepting') {
      notes.push(h('li', {}, `Status label is set to "${OPENING_LABELS[s.set] || s.set}", which is shown instead of "Accepting applications"${s.deadlinePassed ? ' (even after you change the date)' : ''}. `,
        fix('Set the status label to Automatic', () => { d.status = null; })));
    }
    if (s.switchedOff && s.set === 'accepting') notes.push(h('li', {}, '"Open" is off, so it shows as closed whatever the status says.'));
    if (!s.closed && s.key === 'accepting' && !d.apply_subject) notes.push(h('li', {}, 'There is no email subject (Apply subject), so the page has no "Apply via Email" button.'));
    box.className = `osp ${s.closed ? 'osp--closed' : 'osp--open'}`;
    box.replaceChildren(
      h('div', { class: 'osp__head' },
        h('span', { class: 'osp__label' }, 'On the website'),
        h('strong', {}, s.label),
        h('span', { class: 'osp__where' }, `listed under ${s.list}`)),
      notes.length ? h('ul', { class: 'osp__notes' }, ...notes) : '');
  };
  state.onChange = draw;
  draw();
  return box;
}

// ---------------------------------------------------------------------------
// Form fields
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Chunks: boxes that open and close. Forms are arranged in them by studio/studio.yml.
// ---------------------------------------------------------------------------

/** A box with a title that opens and closes. Its open/closed state is remembered. */
function chunk({ key, label, hint, open = false, body, extraHead = [], drag = false, cls = '' }) {
  let stored = null;
  try { stored = key ? localStorage.getItem(`studio.chunk.${key}`) : null; } catch { /* private window */ }
  const isOpen = stored === null ? !!open : stored === '1';
  const box = h('section', { class: `chunk${isOpen ? '' : ' is-closed'}${cls ? ' ' + cls : ''}` });
  const btn = h('button', { type: 'button', class: 'chunk__toggle', 'aria-expanded': String(isOpen) },
    h('span', { class: 'chunk__caret', 'aria-hidden': 'true' }, '▾'),
    h('span', { class: 'chunk__title' }, h('strong', {}, label), hint ? h('small', {}, hint) : null));
  btn.onclick = () => {
    const nowOpen = box.classList.toggle('is-closed') === false;
    btn.setAttribute('aria-expanded', String(nowOpen));
    try { if (key) localStorage.setItem(`studio.chunk.${key}`, nowOpen ? '1' : '0'); } catch { /* ignore */ }
  };
  const grip = drag ? h('span', { class: 'chunk__drag', title: 'Drag to move', 'aria-hidden': 'true' }, '⠿') : null;
  box.append(h('div', { class: 'chunk__head' }, grip, btn, ...extraHead), h('div', { class: 'chunk__body' }, body));
  return box;
}

function formLayout(item) { return state.schema?.layout?.forms?.[item.name] || {}; }

/** The form for a file or entry: grouped in chunks, a block builder, or a plain list. */
function renderForm(item, fields, data) {
  const lay = formLayout(item);
  if (lay.builder && !lay.groups?.length) return renderBuilder(item, lay.builder, fields, data);
  if (!lay.groups?.length) return renderFields(fields, data);
  const byName = new Map(fields.map(f => [f.name, f]));
  const used = new Set();
  const wrap = h('div', { class: 'chunks' });
  // With tabs, each box belongs to a tab; the first box of a tab is shown flat, as the tab's panel.
  const tabs = Array.isArray(lay.tabs) && lay.tabs.length ? lay.tabs : null;
  const parts = [];
  const firstInTab = new Set();
  const flat = tab => { if (!tabs || firstInTab.has(tab)) return false; firstInTab.add(tab); return true; };
  for (const g of lay.groups) {
    const list = (g.fields || []).map(n => byName.get(n)).filter(f => f && !f.hidden);
    if (!list.length) continue;
    list.forEach(f => used.add(f.name));
    const isFlat = flat(g.tab);
    const el = chunk({ key: `${item.name}.${g.label}`, label: g.label, hint: g.hint, open: g.open || isFlat, body: markTop(renderFields(list, data)), cls: isFlat ? 'chunk--flat' : '' });
    parts.push({ el, tab: g.tab, only: g.only });
  }
  if (lay.builder) {
    // Groups and a builder: the page's components get their own box, open.
    const lf = byName.get(lay.builder.list);
    used.add(lay.builder.list);
    // Settings edited inside a component (Title, Team names…) are not repeated in "More settings".
    for (const names of Object.values(lay.builder.page_fields || {})) for (const n of names) used.add(n);
    const tab = tabs?.find(t => t.builder)?.label;
    if (lf) parts.push({ el: chunk({ key: `${item.name}.__components`, label: labelOf(lf), hint: 'Add, drag, hide and remove the parts of the page', open: true, body: renderBuilder(item, lay.builder, fields, data), cls: `chunk--builder${tabs ? ' chunk--bare' : ''}` }), tab, builder: true });
  }
  const rest = fields.filter(f => !used.has(f.name) && !f.hidden);
  if (rest.length) parts.push({ el: chunk({ key: `${item.name}.__more`, label: 'More settings', hint: rest.map(labelOf).join(', '), body: markTop(renderFields(rest, data)) }), tab: tabs?.find(t => t.more)?.label });
  // The builder comes first in tabs (its tab is the first), last without them.
  if (tabs) parts.sort((x, y) => tabs.findIndex(t => t.label === x.tab) - tabs.findIndex(t => t.label === y.tab));
  wrap.append(...parts.map(p => p.el));
  if (tabs) renderTabs(item, tabs, parts, wrap, data);
  // A setting shown in two places (the title in "Card and listing" and in the Title
  // component) stays the same in both while typing.
  wrap.addEventListener('input', e => {
    const fld = e.target.closest('.field[data-top]');
    if (!fld || !(e.target.matches('input[type=text], textarea'))) return;
    for (const other of wrap.querySelectorAll(`.field[data-top][data-field="${CSS.escape(fld.dataset.field)}"]`)) {
      if (other === fld) continue;
      const inp = other.querySelector('input[type=text], textarea');
      if (inp && inp.value !== e.target.value) inp.value = e.target.value;
    }
  });
  return wrap;
}

/**
 * Tabs across the top of a form (studio.yml › forms › <name> › tabs): one tab's boxes are
 * shown at a time. A box with "only" (e.g. { type: course }) shows when the page's setting
 * has that value, a tab with "unless" hides when it has; a tab with nothing to show is left
 * out. The open tab is remembered.
 */
function renderTabs(item, tabs, parts, wrap, data) {
  const key = `studio.tab.${item.name}`;
  let active;
  try { active = localStorage.getItem(key); } catch { /* private window */ }
  const matches = cond => Object.entries(cond).every(([k, v]) => String(data[k] ?? '') === String(v));
  // "only" on a box, "unless" on a tab (e.g. no Page tab for course projects, which have their own layout).
  const allowed = p => (!p.only || matches(p.only)) && !(tabs.find(t => t.label === p.tab)?.unless && matches(tabs.find(t => t.label === p.tab).unless));
  const bar = h('div', { class: 'ftabs', role: 'tablist', 'aria-label': 'Parts of this form' });
  const hint = h('p', { class: 'ftabs__hint' });
  const buttons = tabs.map(t => {
    const b = h('button', { type: 'button', role: 'tab', class: 'ftabs__tab', onclick: () => { active = t.label; try { localStorage.setItem(key, active); } catch { /* ignore */ } update(); } }, t.label);
    if (t.builder) b.append(h('small', { class: 'ftabs__count' }));
    return b;
  });
  bar.append(...buttons);
  const update = () => {
    const visible = tabs.map(t => parts.some(p => p.tab === t.label && allowed(p)));
    if (!tabs.some((t, i) => t.label === active && visible[i])) active = tabs[visible.indexOf(true)]?.label;
    tabs.forEach((t, i) => {
      const b = buttons[i], on = t.label === active;
      b.hidden = !visible[i];
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', String(on));
      // A value marked in red in a tab that isn't open: show a dot on that tab.
      b.classList.toggle('has-invalid', parts.some(p => p.tab === t.label && p.el.querySelector('.is-invalid')));
      if (on) { hint.textContent = t.hint || ''; hint.hidden = !t.hint; }
    });
    for (const p of parts) p.el.hidden = !(p.tab === active && allowed(p));
    const b = parts.find(p => p.builder);
    const count = buttons[tabs.findIndex(t => t.builder)]?.querySelector('.ftabs__count');
    if (b && count) count.textContent = String(b.el.querySelectorAll('.builder__list > .list__item').length);
  };
  wrap.prepend(bar, hint);
  wrap.addEventListener('input', () => update());
  wrap.addEventListener('change', () => update());
  const builder = parts.find(p => p.builder);
  if (builder) new MutationObserver(() => update()).observe(builder.el, { childList: true, subtree: true });
  update();
}

const isEmptyValue = v => v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);

/** Mark fields bound to the page's own settings (not to a block), so copies can stay in sync. */
function markTop(el) {
  for (const f of el.querySelectorAll(':scope > .field')) f.dataset.top = '1';
  return el;
}

/**
 * A page made of typed blocks (the homepage). Each block is a row like any other list item:
 * drag it by ⠿ or its title bar, click the title to open its settings, the switch hides it,
 * ✕ removes it. "+ Add block" offers every block type from .pages.yml (homepage › blocks).
 */
function renderBuilder(item, cfg, fields, data) {
  const listField = fields.find(f => f.name === cfg.list) || {};
  const typeKey = cfg.type_key || listField.blockKey || 'type';
  const types = listField.blocks || [];
  const typeOf = b => types.find(t => t.name === b?.[typeKey]);
  const single = new Set(cfg.single || []);
  const openState = builderOpen;
  const wrap = h('div', { class: 'builder' });
  let menuOpen = false;

  const where = cfg.page || 'the homepage';
  const noun = cfg.noun || 'block';
  // With no list yet, a page starts with cfg.start (e.g. just its written text). It is
  // only written to the file once something in the list changes.
  let virtual = null;
  const blocks = () => (Array.isArray(data[cfg.list]) ? data[cfg.list] : (virtual ||= startBlocks()));
  // cfg.start, leaving out entries whose "when" setting is empty on this page.
  const startBlocks = () => clone((cfg.start || [])
    .filter(s => !s.when || !isEmptyValue(data[s.when]))
    .map(({ when, ...rest }) => rest));
  const pageFields = name => (cfg.page_fields?.[name] || []).map(n => fields.find(f => f.name === n)).filter(Boolean);
  const summary = (b, def) => blockSummary(b, def, data);
  const ensure = () => { if (!Array.isArray(data[cfg.list])) data[cfg.list] = blocks(); };
  const setBlocks = a => { data[cfg.list] = a; markDirty(); draw(); };

  const fixed = (c, where) => {
    if (!c) return '';
    const target = c.open ? findSchemaItem(c.open) : null;
    return h('div', { class: `list__item builder__fixed builder__fixed--${where}` },
      h('div', { class: 'list__item-head builder__fixed-head' },
        h('span', { class: 'builder__pin', 'aria-hidden': 'true', title: 'Fixed in place' }, '⊤'),
        h('span', { class: 'summary' }, h('b', {}, c.label), c.hint ? h('small', { class: 'builder__sub' }, c.hint) : null),
        target ? h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: () => { if (confirmLeave()) openFile(target); } }, `Edit ${c.label.toLowerCase()} ›`) : null));
  };

  const row = (b, i, arr) => {
    const def = typeOf(b);
    const label = def ? labelOf(def) : `Unknown block "${b?.[typeKey] ?? '?'}"`;
    const shown = b.hidden !== true;
    const isOpen = openState.get(b) === true;
    const box = h('div', { class: `list__item builder__block${isOpen ? '' : ' is-collapsed'}${shown ? '' : ' is-off'}`, 'data-type': b?.[typeKey] || '' });
    const sub = h('small', { class: 'builder__sub' }, summary(b, def));
    const toggle = () => {
      const now = box.classList.toggle('is-collapsed') === false; openState.set(b, now);
      head.setAttribute('aria-expanded', String(now));
    };
    const sw = h('input', { type: 'checkbox', checked: shown, 'aria-label': `Show ${label} on ${where}` });
    sw.onchange = () => { ensure(); if (sw.checked) b.hidden = false; else b.hidden = true; markDirty(); draw(); };
    const swLabel = h('label', { class: 'switch', title: shown ? `Shown on ${where}. Switch off to hide this ${noun}.` : `Hidden. Switch on to show it on ${where}.`, onclick: e => e.stopPropagation() },
      sw, h('span', { class: 'switch__track', 'aria-hidden': 'true' }), h('span', {}, shown ? 'Shown' : 'Hidden'));
    const remove = h('button', { class: 'icon-btn', type: 'button', title: `Remove this ${noun}`, 'aria-label': `Remove ${label}`, onclick: e => {
      e.stopPropagation();
      const what = `${label}${summary(b, def) && def ? ` (${summary(b, def)})` : ''}`;
      const kept = def ? pageFields(def.name).map(f => labelOf(f)).join(' and ') : '';
      if (!confirm(kept ? `Remove the ${noun} "${what}" from the page? ${kept} stays in the project's settings.` : `Remove the ${noun} "${what}" and its settings?`)) return;
      setBlocks(arr.filter((_, j) => j !== i));
    } }, '✕');
    const head = h('div', { class: 'list__item-head', role: 'button', tabindex: 0, 'aria-expanded': String(isOpen), onclick: toggle,
      onkeydown: e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === head) { e.preventDefault(); toggle(); } } },
      h('span', { class: 'list__grip', title: 'Drag to move', 'aria-hidden': 'true' }, '⠿'),
      h('span', { class: 'caret', 'aria-hidden': 'true' }, '▾'),
      h('span', { class: 'summary' }, h('b', {}, label), sub),
      swLabel, remove);
    const proxy = new Proxy(b, { set(t, k, v) { ensure(); t[k] = v; sub.textContent = summary(t, def); markDirty(); return true; } });
    const isBody = def && def.name === cfg.body_block;
    const own = def ? pageFields(def.name) : [];
    let form;
    if (isBody) form = state.bodyEditor || h('p', { class: 'muted' }, 'This page has no written text.');
    else if (own.length) {
      // Edits the project's own settings: the block itself only stores its place and "hidden".
      form = markTop(renderFields(own, data));
      form.addEventListener('input', () => { sub.textContent = summary(b, def); });
      form.addEventListener('change', () => { sub.textContent = summary(b, def); });
    } else form = renderFields((def?.fields || []).filter(f => f.name !== 'hidden'), proxy);
    const body = def
      ? h('div', {}, def.description ? h('p', { class: 'field__desc' }, def.description) : null, form)
      : h('p', { class: 'field__desc' }, 'The Studio has no form for this block type. Its settings are kept as they are.');
    box.append(head, h('div', { class: 'list__item-body' }, body));
    return box;
  };

  const addMenu = () => {
    const have = new Set(blocks().map(b => b?.[typeKey]));
    const btn = h('button', { class: 'btn btn--ghost btn--small', type: 'button', 'aria-expanded': String(menuOpen), onclick: () => { menuOpen = !menuOpen; draw(); } }, menuOpen ? 'Close' : `+ Add ${noun}`);
    const tpl = cfg.template ? h('button', { class: 'btn btn--ghost btn--small builder__tpl', type: 'button', title: `New ${(item.label || item.name).toLowerCase()} will start with these ${noun}s and their text`, onclick: () => saveAsTemplate(item, cfg, blocks()) }, `Use these ${noun}s for new ${(item.label || item.name).toLowerCase()}…`) : null;
    if (!menuOpen) return h('div', { class: 'builder__add' }, btn, tpl);
    const choices = types.map(t => {
      const taken = single.has(t.name) && have.has(t.name);
      return h('button', { class: 'builder__choice', type: 'button', disabled: taken, onclick: () => {
        // A new block starts with the defaults from .pages.yml (e.g. the heading "Team"),
        // so what the form suggests is what the page shows.
        const fresh = { [typeKey]: t.name };
        for (const f of t.fields || []) if (f.default !== undefined && f.type !== 'boolean' && !f.list) fresh[f.name] = clone(f.default);
        openState.set(fresh, true);
        menuOpen = false;
        setBlocks([...blocks(), fresh]);
        const added = wrap.querySelector('.builder__list > .list__item:last-child');
        added?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        added?.querySelector('.list__item-body input, .list__item-body textarea, .list__item-body select')?.focus({ preventScroll: true });
      } }, h('b', {}, labelOf(t)), h('small', {}, taken ? 'Already on the page (only one is allowed)' : (t.description || '')));
    });
    return h('div', { class: 'builder__add' }, btn, tpl, h('div', { class: 'builder__menu', role: 'group', 'aria-label': `${noun} types` }, ...choices));
  };

  const draw = () => {
    const arr = blocks();
    const list = h('div', { class: 'list builder__list' }, ...arr.map((b, i) => row(b, i, arr)));
    if (arr.length > 1) sortable(list, { item: '.list__item', handle: '.list__grip, .list__item-head', onMove: (from, to) => setBlocks(moveItem(arr, from, to)) });
    wrap.replaceChildren(
      h('p', { class: 'field__desc' }, `${where[0].toUpperCase()}${where.slice(1)}, top to bottom. Drag a ${noun} to move it, click its name to open its settings, and use the switch to hide it. Add ${noun}s with "+ Add ${noun}".`),
      fixed(cfg.fixed_top, 'top'),
      arr.length ? list : h('p', { class: 'muted builder__empty' }, cfg.empty || `No ${noun}s yet.`),
      addMenu(),
      fixed(cfg.fixed_bottom, 'bottom'));
  };
  draw();
  return wrap;
}

/** "Use these components for new projects": write them into studio/templates/<collection>.md. */
async function saveAsTemplate(item, cfg, blocks) {
  const kind = (item.label || item.name).toLowerCase();
  const noun = cfg.noun || 'block';
  const withBody = blocks.some(b => b?.[cfg.type_key || 'type'] === cfg.body_block);
  if (!confirm(`New ${kind} will start with these ${blocks.length} ${noun}s, with their text and pictures as a starting point to replace${withBody ? ', and the written text of this page' : ''}.\n\nThis page itself doesn't change. Continue?`)) return;
  try {
    await api(`/api/template?collection=${encodeURIComponent(item.name)}`, { method: 'PUT', body: { data: { [cfg.list]: clone(blocks) }, body: withBody ? state.body : null } });
    toast(`New ${kind} will start with these ${noun}s.`);
  } catch (e) { toast(`Couldn't change the starting point: ${e.message}`, true); }
}

// Which blocks are open survives redraws (keyed by the block object).
const builderOpen = new WeakMap();

/** One line under a block's name: what is in it. */
function blockSummary(b, def, data = {}) {
  if (!b || !def) return '';
  const n = (x, one, many) => `${x} ${x === 1 ? one : many}`;
  const file = p => String(p || '').split('/').pop();
  switch (def.name) {
    case 'page_text': return 'The written text in Page content';
    case 'title': return String(data.title || '').trim() || 'No title yet';
    case 'team_names': return String(data.team_members || '').split('|').map(x => x.trim()).filter(Boolean).join(' · ') || 'No names yet';
    case 'banner': return data.banner_image1 ? file(data.banner_image1) : 'No picture yet';
    case 'image': return b.image ? [file(b.image), b.caption].filter(Boolean).join(': ') : 'No picture yet';
    case 'gallery': return `${n((b.images || []).length, 'picture', 'pictures')}${b.caption ? `: ${b.caption}` : ''}`;
    case 'pano': return b.image ? file(b.image) : 'No 360° picture yet';
    case 'image_text': return b.title || (b.image ? file(b.image) : 'Empty');
    case 'quote': return b.text ? `“${String(b.text).replace(/\s+/g, ' ').slice(0, 70)}”${b.by ? ` (${b.by})` : ''}` : 'Empty';
    case 'team': return (b.members || []).map(x => x?.name).filter(Boolean).join(' · ') || 'Team members from the settings above';
    case 'awards': return (b.items || []).filter(Boolean).join(' · ') || (data.recognition_label ? `From the Awards tab: ${data.recognition_label}` : 'No awards yet (add them here or in the Awards tab)');
    case 'divider': return 'Line across the page';
    case 'html': return String(b.html || '').trim() ? String(b.html).replace(/\s+/g, ' ').slice(0, 70) : 'Empty';
    case 'banner_360': return n((b.images || []).length, '360° image', '360° images');
    case 'image_banner': return b.image ? file(b.image) : 'No picture yet';
    case 'text': return b.title || String(b.text || '').replace(/\s+/g, ' ').slice(0, 80) || 'Empty';
    case 'focus_blocks': return (b.items || []).map(x => x?.title).filter(Boolean).join(' · ') || 'Empty';
    case 'recognitions': return `From ${b.from_year || 2024} on`;
    case 'video': return b.title || b.caption || (b.id ? `${{ youtube: 'YouTube', vimeo: 'Vimeo', 'google-drive': 'Google Drive' }[b.provider] || 'Video'} ${b.id}` : 'No video yet');
    case 'buttons': return (b.buttons || []).map(x => x?.label).filter(Boolean).join(' · ') || 'No buttons yet';
    case 'featured_projects': return `${b.title || 'Featured Projects'}, ${n((b.buttons || []).length, 'button', 'buttons')}`;
    case 'updates_and_courses': return [b.updates?.enabled !== false && (b.updates?.title || 'Updates'), b.courses?.enabled !== false && (b.courses?.title || 'Courses')].filter(Boolean).join(' · ') || 'Both columns off';
    default: return def.description || '';
  }
}

/** Render a set of fields bound to properties of obj (edited in place). */
function renderFields(fields, obj) {
  const wrap = h('div');
  for (const f of fields) {
    if (f.hidden) continue;
    wrap.append(renderField(f, { get: () => obj[f.name], set: v => { obj[f.name] = v; markDirty(); } }));
  }
  return wrap;
}

// Friendlier wording in the studio for a few fields whose .pages.yml text is written for
// Pages CMS (where you type the raw value). Keyed "collection.field".
const STUDIO_TEXT = {
  'projects.date': { label: 'Sort date', description: 'Newer dates are listed first' },
  'projects.tags': { description: 'Type a tag and press Enter. The first tag is highlighted on the card.' },
  'posts.tags': { description: 'Type a tag and press Enter.' },
};
const fieldKey = f => `${state.view?.item?.name}.${f.name}`;
const withStudioText = f => (STUDIO_TEXT[fieldKey(f)] ? { ...f, ...STUDIO_TEXT[fieldKey(f)] } : f);
const isTagsField = f => f.name === 'tags' && !f.list && ['projects', 'posts'].includes(state.view?.item?.name);
const isSortDate = f => f.name === 'date' && f.type === 'string' && state.view?.item?.name === 'projects';

// Tags already used in a collection, offered as suggestions.
const tagPools = new Map();
function tagPool(collection) {
  if (!tagPools.has(collection)) {
    tagPools.set(collection, api(`/api/collection?name=${encodeURIComponent(collection)}`).then(r => {
      const all = new Map();
      for (const e of r.entries || []) {
        const t = e.data?.tags;
        for (const tag of Array.isArray(t) ? t : String(t ?? '').split(/\s+/)) if (tag) all.set(String(tag), (all.get(String(tag)) || 0) + 1);
      }
      return [...all].sort((a, b) => b[1] - a[1]).map(([t]) => t);
    }).catch(() => []));
  }
  return tagPools.get(collection);
}

/** Tags as chips. Kept in the file the way they were written: one space-separated line, or a list. */
function renderTags(f, bind, id) {
  const v = bind.get();
  const asArray = Array.isArray(v);
  const tags = asArray ? v.map(String) : String(v ?? '').split(/\s+/).filter(Boolean);
  const listId = `${id}-suggest`;
  const box = h('div', { class: 'tags' });
  const dl = h('datalist', { id: listId });
  const inp = h('input', { type: 'text', id, list: listId, class: 'tags__input', autocomplete: 'off' });
  let pool = [];
  const write = () => bind.set(asArray ? [...tags] : tags.join(' '));
  const fillSuggestions = () => dl.replaceChildren(...pool.filter(t => !tags.includes(t)).map(t => h('option', { value: t }, t.replace(/-/g, ' '))));
  const draw = () => {
    inp.placeholder = tags.length ? 'Add a tag…' : 'Type a tag, then press Enter';
    box.replaceChildren(...tags.map((t, i) => h('span', { class: 'tag-chip' }, t.replace(/-/g, ' '),
      h('button', { type: 'button', class: 'tag-chip__x', 'aria-label': `Remove tag ${t}`, title: 'Remove', onclick: () => { tags.splice(i, 1); write(); draw(); inp.focus(); } }, '×'))), inp, dl);
    fillSuggestions();
  };
  // Words typed together make one tag ("VR Film" → VR-Film), the way the site writes them.
  const addTyped = () => {
    const raw = inp.value.trim();
    if (!raw) return;
    for (const part of raw.split(',')) { const t = part.trim().replace(/\s+/g, '-'); if (t && !tags.includes(t)) tags.push(t); }
    inp.value = ''; write(); draw(); inp.focus();
  };
  inp.onkeydown = e => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTyped(); }
    else if (e.key === 'Backspace' && !inp.value && tags.length) { tags.pop(); write(); draw(); inp.focus(); }
  };
  inp.oninput = () => { if (pool.includes(inp.value)) addTyped(); };   // picked from the suggestions
  inp.onblur = () => { if (inp.value.trim()) addTyped(); };
  box.onclick = e => { if (e.target === box) inp.focus(); };
  tagPool(state.view.item.name).then(p => { pool = p; fillSuggestions(); });
  draw();
  return box;
}

/** Projects' sort date is stored as YYYYMMDD; picked with a calendar. Numbers stay numbers. */
function renderSortDate(f, bind, id) {
  const v = bind.get();
  const str = v === null || v === undefined ? '' : String(v).trim();
  const m = str.match(/^(\d{4})(\d\d)(\d\d)$/);
  if (str && !m) {   // not a date the picker understands: keep it editable as text
    const inp = h('input', { type: 'text', id, value: str });
    inp.oninput = () => bind.set(inp.value);
    return inp;
  }
  const inp = h('input', { type: 'date', id, value: m ? `${m[1]}-${m[2]}-${m[3]}` : '' });
  inp.oninput = () => {
    if (!inp.value) { bind.set(null); return; }
    const ymd = inp.value.replace(/-/g, '');
    bind.set(typeof v === 'string' ? ymd : Number(ymd));
  };
  return h('div', { class: 'date-row' }, inp);
}

function renderField(f, bind, depth = 0) {
  f = withStudioText(f);
  const isList = f.list && !(f.type === 'select' && f.options?.multiple);
  if (f.type === 'object' && !isList) {
    let val = bind.get();
    if (!val || typeof val !== 'object' || Array.isArray(val)) { val = {}; }
    const group = h('fieldset', { class: 'group' }, h('legend', { class: 'group__title' }, labelOf(f)));
    if (f.description) group.append(h('p', { class: 'field__desc' }, f.description));
    // Only attach the object to the data once something in it is edited.
    const proxy = new Proxy(val, { set(t, k, v) { t[k] = v; if (bind.get() !== t) bind.set(t); else markDirty(); return true; } });
    group.append(renderFields(f.fields || [], proxy));
    return group;
  }
  const field = h('div', { class: `field${isList ? ' field--list' : ''}`, 'data-field': f.name });
  const id = `f-${Math.random().toString(36).slice(2, 9)}`;
  if (f.type !== 'boolean') field.append(h(isList ? 'div' : 'label', { for: isList ? undefined : id, class: isList ? 'field__label' : undefined }, labelOf(f)));
  if (f.description && f.type !== 'boolean') field.append(h('p', { class: 'field__desc' }, f.description));
  field.append(isList ? renderList(f, bind) : renderInput(f, bind, id));
  if (f.type === 'boolean' && f.description) field.append(h('p', { class: 'field__desc', style: { marginTop: '4px' } }, f.description));
  return field;
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Date fields store text in the format the site expects (default YYYY-MM-DD). */
function dateFormat(f) {
  const fmt = f.options?.format || 'yyyy-MM-dd';
  const sep = (fmt.match(/[^a-zA-Z]/) || ['-'])[0];
  const dayFirst = /^d/i.test(fmt);
  return {
    toInput(v) {
      const s = String(v ?? '').trim();
      if (/^\d{4}-\d\d-\d\d$/.test(s)) return s;
      const m = s.match(/^(\d\d?)[-/.](\d\d?)[-/.](\d{4})$/);
      return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
    },
    fromInput(iso) {
      if (!iso) return null;
      const [y, mo, d] = iso.split('-');
      return dayFirst ? [d, mo, y].join(sep) : [y, mo, d].join(sep);
    },
  };
}

function renderInput(f, bind, id) {
  const v = bind.get();
  switch (f.type) {
    case 'boolean': {
      const isOn = v === undefined || v === null ? f.default === true : v === true || v === 'true';
      const cb = h('input', { type: 'checkbox', id, checked: isOn });
      // Older files write "true" / "false" as text: keep that style in them.
      cb.onchange = () => bind.set(typeof v === 'string' ? String(cb.checked) : cb.checked);
      return h('label', { class: 'check' }, cb, labelOf(f));
    }
    case 'number': {
      const inp = h('input', { type: 'number', id, value: v ?? '', placeholder: defaultHint(f) });
      inp.oninput = () => bind.set(inp.value === '' ? null : Number(inp.value));
      return inp;
    }
    case 'text': case 'rich-text': case 'code': {
      const ta = h('textarea', { id, placeholder: defaultHint(f) });
      ta.value = v ?? '';
      ta.oninput = () => bind.set(ta.value);
      return ta;
    }
    case 'date': {
      const fmt = dateFormat(f);
      const str = v === null || v === undefined ? '' : String(v);
      const iso = fmt.toInput(str);
      if (str && iso === null) {
        // Not a date the picker understands: keep it editable as text.
        const inp = h('input', { type: 'text', id, value: str });
        inp.oninput = () => bind.set(inp.value);
        return inp;
      }
      const inp = h('input', { type: 'date', id, value: iso || '' });
      const shown = h('span', { class: 'date-row__hint' });
      const sync = () => { shown.textContent = inp.value ? `Saved as ${fmt.fromInput(inp.value)}` : 'No date'; };
      inp.oninput = () => { bind.set(fmt.fromInput(inp.value)); sync(); };
      sync();
      return h('div', { class: 'date-row' }, inp, shown);
    }
    case 'select': return renderSelect(f, bind, id);
    case 'image': case 'file': return renderImage(f, bind, id);
    default: {
      if (isTagsField(f)) return renderTags(f, bind, id);
      if (isSortDate(f)) return renderSortDate(f, bind, id);
      const str = v === null || v === undefined ? '' : String(v);
      const inp = h('input', { type: 'text', id, value: str, placeholder: defaultHint(f) });
      const fallback = typeof f.default === 'string' && HEX.test(f.default) ? f.default : null;
      if (HEX.test(str) || fallback || /colou?r/i.test(f.name) || /colou?r/i.test(f.label || '')) {
        // Blank means "use the standard colour": show it in the swatch and as a hint.
        const pick = h('input', { type: 'color', 'aria-label': `${labelOf(f)} colour picker` });
        const hint = h('span', { class: 'color-row__hint' });
        const reset = fallback ? h('button', { class: 'btn btn--ghost btn--small', type: 'button', title: `Use the standard colour (${fallback})`, onclick: () => { inp.value = ''; bind.set(''); sync(); } }, 'Standard') : null;
        if (fallback) inp.placeholder = `Standard: ${fallback}`;
        const sync = () => {
          const val = inp.value.trim();
          const valid = !val || (window.CSS?.supports ? CSS.supports('color', val) : HEX.test(val));
          inp.classList.toggle('is-invalid', !valid);
          hint.textContent = !valid ? 'Not a colour the site can use. Try a hex value like #008055.' : '';
          hint.classList.toggle('is-error', !valid);
          pick.value = HEX.test(val) ? expandHex(val) : fallback ? expandHex(fallback) : '#000000';
          if (reset) reset.disabled = !val;
        };
        pick.oninput = () => { inp.value = pick.value; bind.set(pick.value); sync(); };
        inp.oninput = () => { bind.set(inp.value); sync(); };
        sync();
        return h('div', {}, h('div', { class: 'color-row' }, pick, inp, reset), hint);
      }
      if (typeof v !== 'number' && str.length > 60) {
        // Long text (venues, excerpts, …) wraps instead of being cut off. It stays one line in the file.
        const ta = h('textarea', { id, class: 'oneline', rows: 1, placeholder: defaultHint(f) });
        ta.value = str;
        const fit = () => { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight + 2}px`; };
        ta.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
        ta.oninput = () => { const one = ta.value.replace(/\s*[\r\n]+\s*/g, ' '); if (one !== ta.value) ta.value = one; bind.set(one); fit(); };
        requestAnimationFrame(fit);
        return f.required ? requiredBox(ta) : ta;
      }
      inp.oninput = () => bind.set(typeof v === 'number' && /^-?\d+(\.\d+)?$/.test(inp.value) ? Number(inp.value) : inp.value);
      if (f.required) return requiredBox(inp);
      return inp;
    }
  }
}

/** A box that must not be left empty: red with a short message while it is. */
function requiredBox(box) {
  const msg = h('span', { class: 'color-row__hint is-error', role: 'status' });
  const check = () => {
    const empty = !box.value.trim();
    box.classList.toggle('is-invalid', empty);
    box.setAttribute('aria-invalid', String(empty));
    msg.textContent = empty ? 'This can\'t be left empty.' : '';
  };
  box.addEventListener('input', check);
  check();
  return h('div', {}, box, msg);
}

/** "menu items" → "menu item", "Updates (newest first)" → "update"; falls back to "item". */
function addName(f) {
  if (f.list && typeof f.list === 'object' && f.list.add_label) return f.list.add_label;
  const base = labelOf(f).replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+(under|in|on|for|from|at|shown)\s.*$/i, '').trim().toLowerCase();
  if (!base || / and |,/.test(base)) return 'item';
  if (/ies$/.test(base)) return base.replace(/ies$/, 'y');
  if (/(ss|us)$/.test(base) || !/s$/.test(base)) return base;
  return base.replace(/s$/, '');
}

/** Placeholder for a blank field: what the site uses when it's left empty. */
function defaultHint(f) {
  const d = f.default;
  if (d === undefined || d === null || d === '' || typeof d === 'object' || f.hidden) return '';
  return `Default: ${d}`;
}

function expandHex(s) {
  return s.length === 4 ? '#' + [...s.slice(1)].map(c => c + c).join('') : s.toLowerCase();
}

function selectValues(f) {
  return (f.options?.values || []).map(x => (typeof x === 'object' ? { value: String(x.value), label: x.label || String(x.value) } : { value: String(x), label: String(x) }));
}

function renderSelect(f, bind, id) {
  const values = selectValues(f);
  const cur = bind.get();
  if (f.options?.multiple) {
    const start = Array.isArray(cur) ? cur : typeof cur === 'string' && cur ? [cur] : Array.isArray(f.default) ? f.default : [];
    const set = new Set(start.map(String));
    const box = h('div', {}, ...values.map(o => {
      const cb = h('input', { type: 'checkbox', checked: set.has(o.value) });
      cb.onchange = () => { cb.checked ? set.add(o.value) : set.delete(o.value); bind.set(values.map(x => x.value).filter(x => set.has(x))); };
      return h('label', { class: 'check', style: { marginRight: '14px' } }, cb, o.label);
    }));
    return box;
  }
  const defLabel = f.default !== undefined && f.default !== null && typeof f.default !== 'object'
    ? (values.find(o => o.value === String(f.default))?.label || String(f.default)) : null;
  // An opening's status left empty is worked out by the site (see the openings panel).
  const emptyLabel = f.name === 'status' && state.view?.item?.name === 'openings' ? 'Automatic' : (defLabel ? `— (default: ${defLabel})` : '—');
  const sel = h('select', { id }, h('option', { value: '' }, emptyLabel));
  const curStr = cur === null || cur === undefined ? '' : String(cur);
  for (const o of values) sel.append(h('option', { value: o.value }, o.label));
  if (curStr && !values.some(o => o.value === curStr)) sel.append(h('option', { value: curStr }, `${curStr} (current)`));
  sel.value = curStr;
  sel.onchange = () => bind.set(sel.value === '' ? null : sel.value);
  return sel;
}

export function thumbUrl(p) {
  if (!p) return '';
  if (/^https?:\/\//.test(p)) return p;
  return '/__studio/repo/' + String(p).replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
}

function renderImage(f, bind, id) {
  const v = bind.get();
  const thumb = h('div', { class: 'image-row__thumb' });
  const inp = h('input', { type: 'text', id, value: v ?? '', placeholder: f.default ? `Default: ${f.default}` : '/assets/img/…' });
  const showThumb = () => {
    const p = inp.value.trim() || (typeof f.default === 'string' ? f.default : '');
    const isImg = /\.(jpe?g|png|gif|webp|svg|avif)$/i.test(p);
    thumb.classList.toggle('is-empty', !p || !isImg);
    thumb.style.backgroundImage = p && isImg ? `url("${thumbUrl(p)}")` : '';
  };
  inp.oninput = () => { bind.set(inp.value); showThumb(); };
  const browse = h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: () => {
    openMedia(inp.value, picked => { inp.value = picked; bind.set(picked); showThumb(); }, { imagesOnly: f.type === 'image' });
  } }, 'Choose…');
  const clear = h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: () => { inp.value = ''; bind.set(''); showThumb(); } }, 'Clear');
  showThumb();
  return h('div', { class: 'image-row' }, thumb, h('div', { class: 'image-row__main' }, inp, h('div', { class: 'btns' }, browse, clear)));
}

function summaryFor(f, item, index) {
  const tpl = f.list?.collapsible?.summary;
  if (tpl) return tpl.replace(/\{(\w+)\}/g, (_, k) => (k === 'index' ? index + 1 : item?.[k] ?? ''));
  if (item && typeof item === 'object') {
    const first = (f.fields || []).find(x => ['string', 'text', undefined].includes(x.type) && item[x.name]);
    return first ? String(item[first.name]) : `Item ${index + 1}`;
  }
  return String(item ?? '');
}

function emptyItem(f) {
  if (f.type === 'object') {
    const o = {};
    for (const sub of f.fields || []) if (sub.default !== undefined) o[sub.name] = clone(sub.default);
    return o;
  }
  if (f.type === 'number') return null;
  if (f.type === 'boolean') return false;
  return '';
}

function renderList(f, bind) {
  const wrap = h('div');
  const openState = new WeakMap();

  const draw = () => {
    let arr = bind.get();
    const unset = !Array.isArray(arr) || !arr.length;
    if (!Array.isArray(arr)) arr = [];
    // Lists of more than three start folded to one line per item, so you can find the one you want.
    // .pages.yml can still say collapsed: true / false for a list.
    const setting = f.list?.collapsible?.collapsed;
    const startCollapsed = setting === true || (setting !== false && arr.length > 3);
    const list = h('div', { class: 'list' });
    if (unset && Array.isArray(f.default) && f.default.length) {
      const names = f.default.map(x => (typeof x === 'object' ? summaryFor(f, x, 0) : selectValues(f).find(o => o.value === String(x))?.label || x));
      list.append(h('p', { class: 'field__desc' }, `Empty, so the site uses the default: ${names.join(', ')}. `,
        h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: () => { bind.set(clone(f.default)); draw(); } }, 'Start from the default')));
    }
    arr.forEach((item, i) => {
      const remove = () => {
        if (f.type === 'object' && !confirm(`Remove "${summaryFor(f, item, i)}"?`)) return;
        const a = arr.filter((_, j) => j !== i); bind.set(a); draw();
      };
      // Drag by the grip (or the title bar) to move an item; Alt+↑ / Alt+↓ from the keyboard.
      const grip = h('span', { class: 'list__grip', title: 'Drag to move', 'aria-hidden': 'true' }, '⠿');
      const ctrls = [
        h('button', { class: 'icon-btn', type: 'button', title: 'Remove', 'aria-label': 'Remove', onclick: e => { e.stopPropagation(); remove(); } }, '✕'),
      ];
      if (f.type === 'object') {
        const obj = item && typeof item === 'object' ? item : {};
        if (obj !== item) { arr[i] = obj; }
        const box = h('div', { class: 'list__item' });
        const isOpen = openState.has(obj) ? openState.get(obj) : !startCollapsed;
        box.classList.toggle('is-collapsed', !isOpen);
        const summary = h('span', { class: 'summary' }, summaryFor(f, obj, i));
        const subCount = (f.fields || []).filter(x => x.list && Array.isArray(obj[x.name]) && obj[x.name].length).map(x => h('span', { class: 'pill' }, `${obj[x.name].length} ${labelOf(x).toLowerCase()}`));
        const toggle = () => {
          const nowOpen = box.classList.toggle('is-collapsed') === false; openState.set(obj, nowOpen);
          head.setAttribute('aria-expanded', String(nowOpen));
        };
        const head = h('div', { class: 'list__item-head', role: 'button', tabindex: 0, 'aria-expanded': String(isOpen), onclick: toggle,
          onkeydown: e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === head) { e.preventDefault(); toggle(); } },
        }, grip, h('span', { class: 'caret', 'aria-hidden': 'true' }, '▾'), h('span', { class: 'list__num' }, i + 1), summary, ...subCount, ...ctrls);
        const proxy = new Proxy(obj, { set(t, k, v) { t[k] = v; summary.textContent = summaryFor(f, t, i); markDirty(); return true; } });
        box.append(head, h('div', { class: 'list__item-body' }, renderFields(f.fields || [], proxy)));
        list.append(box);
      } else {
        const itemBind = { get: () => arr[i], set: v => { arr[i] = v; markDirty(); } };
        const sub = { ...f, list: false };
        list.append(h('div', { class: 'list__item list__item--simple' }, grip, renderInput(sub, itemBind, `f-${Math.random().toString(36).slice(2, 9)}`), ...ctrls));
      }
    });
    if (arr.length > 1) sortable(list, { item: '.list__item', handle: '.list__grip, .list__item-head', onMove: (from, to) => { bind.set(moveItem(arr, from, to)); draw(); } });
    const max = typeof f.list === 'object' ? f.list.max : undefined;
    const add = h('button', { class: 'btn btn--ghost btn--small', type: 'button', disabled: max !== undefined && arr.length >= max, onclick: () => {
      const fresh = emptyItem(f);
      if (fresh && typeof fresh === 'object') openState.set(fresh, true);   // a new item opens, ready to fill in
      const a = [...arr, fresh]; bind.set(a); draw();
      wrap.querySelector('.list__item:last-child input, .list__item:last-child textarea')?.focus();
    } }, `+ Add ${addName(f)}`);
    wrap.replaceChildren(list, add);
  };
  draw();
  return wrap;
}

// ---------------------------------------------------------------------------
// Media picker
// ---------------------------------------------------------------------------

const media = { dir: null, onPick: null, files: [] };

function openMedia(current, onPick, { imagesOnly = true } = {}) {
  media.onPick = onPick;
  media.imagesOnly = imagesOnly;
  const dlg = $('#media-dialog');
  let startDir = null;
  if (current && current.startsWith('/') && !/^https?:/.test(current)) startDir = current.slice(1).split('/').slice(0, -1).join('/');
  $('#media-filter').value = '';
  if (!dlg.open) dlg.showModal();
  return loadMediaDir(startDir || media.dir);
}

async function loadMediaDir(dir) {
  const grid = $('#media-grid');
  grid.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
  let res;
  try { res = await api(`/api/media${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`); }
  catch (e) {
    if (dir) return loadMediaDir(null);
    grid.replaceChildren(h('p', {}, e.message)); return;
  }
  media.dir = res.dir;
  media.data = res;
  // Breadcrumbs, starting from the media root that contains this folder
  const root = res.roots.find(r => res.dir === r || res.dir.startsWith(r + '/')) || res.roots[0];
  const parts = res.dir.slice(root.length).split('/').filter(Boolean);
  const crumbs = $('#media-crumbs');
  crumbs.replaceChildren();
  res.roots.forEach((r, i) => {
    if (i) crumbs.append(' · ');
    crumbs.append(h('button', { type: 'button', onclick: () => loadMediaDir(r), style: r === root ? { fontWeight: 700 } : undefined }, r));
  });
  parts.forEach((p, i) => {
    crumbs.append(' / ', h('button', { type: 'button', onclick: () => loadMediaDir([root, ...parts.slice(0, i + 1)].join('/')) }, p));
  });
  drawMedia();
}

function drawMedia() {
  const res = media.data; if (!res) return;
  const qy = $('#media-filter').value.trim().toLowerCase();
  const grid = $('#media-grid');
  const tiles = [];
  if (!qy) {
    const root = res.roots.find(r => res.dir === r || res.dir.startsWith(r + '/'));
    if (res.dir !== root) tiles.push(h('button', { class: 'tile', type: 'button', onclick: () => loadMediaDir(res.dir.split('/').slice(0, -1).join('/')) },
      h('div', { class: 'tile__img' }, '↰'), h('div', { class: 'tile__name' }, 'Up one folder')));
  }
  for (const d of res.dirs) {
    if (qy && !d.toLowerCase().includes(qy)) continue;
    tiles.push(h('button', { class: 'tile', type: 'button', onclick: () => loadMediaDir(`${res.dir}/${d}`) },
      h('div', { class: 'tile__img' }, '📁'), h('div', { class: 'tile__name', title: d }, d)));
  }
  for (const f of res.files) {
    if (qy && !f.name.toLowerCase().includes(qy)) continue;
    if (media.imagesOnly && !f.image) continue; // e.g. .psd working files can't go on the site
    const img = h('div', { class: 'tile__img' }, f.image ? '' : '📄');
    if (f.image) img.style.backgroundImage = `url("${thumbUrl(f.path)}")`;
    tiles.push(h('button', { class: 'tile', type: 'button', title: f.path, onclick: () => {
      $('#media-dialog').close(); media.onPick?.(f.path);
    } }, img, h('div', { class: 'tile__name' }, f.name)));
  }
  if (!tiles.length) tiles.push(h('p', { class: 'muted' }, 'Empty folder. Use Upload to add images here.'));
  grid.replaceChildren(...tiles);
}

function setupMedia() {
  $('#media-filter').oninput = drawMedia;
  $('#media-upload').onchange = async e => {
    const files = [...e.target.files];
    e.target.value = '';
    let last = null;
    for (const file of files) {
      try {
        const data = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result).split(',')[1]);
          r.onerror = () => reject(r.error);
          r.readAsDataURL(file);
        });
        last = (await api('/api/media', { method: 'POST', body: { dir: media.dir, name: file.name, data } })).path;
        toast(`Uploaded ${last}`);
      } catch (err) { toast(`Upload failed: ${err.message}`, true); }
    }
    refreshChanges();
    await loadMediaDir(media.dir);
    if (files.length === 1 && last) { $('#media-dialog').close(); media.onPick?.(last); }
  };
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

(async function init() {
  setupPreview();
  setupMedia();
  try {
    state.schema = await api('/api/schema');
    renderNav();
  } catch (e) {
    $('#nav').replaceChildren(h('p', { class: 'muted', style: { padding: '12px' } }, `Couldn't read .pages.yml: ${e.message}`));
  }
  if (!openFromHash()) previewGo('/');
  refreshChanges();
  pollStatus();
})();
