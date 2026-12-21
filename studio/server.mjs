// IMXD Site Studio: a local editor for the IMXD Lab website.
//
//   Start:  double-click "Start Studio.bat", or run `npm start` in this folder.
//   Opens:  http://localhost:4000/__studio/  (editor, with the site preview beside it)
//
// The forms come from ../.pages.yml (the same file the online Pages CMS uses).
// Saving writes straight into the project files. Comments in the files and any
// fields the forms don't show are kept; only the values you changed are rewritten.
// It listens on this computer only (127.0.0.1), so nobody else on the network can reach it.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn, exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { patchYaml, toPlain, YAML_OPTS } from './yaml-patch.mjs';
import { createDrafts, changedFiles, branchInfo, publish } from './changes.mjs';

const STUDIO_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(STUDIO_DIR, '..');
const PORT = Number(process.env.STUDIO_PORT || 4001);
const SITE_PORT = Number(process.env.SITE_PORT || 4000);
const args = new Set(process.argv.slice(2));
const RUN_JEKYLL = !args.has('--no-jekyll');
const OPEN_BROWSER = !args.has('--no-open');

// Jekyll reads YAML 1.1, where a bare yes/no/on/off is a boolean. Everything here
// reads and writes in 1.1 mode, so the text "yes" is written quoted and stays text.
const STRINGIFY_OPTS = { lineWidth: 0 };

// Unsaved changes: copies of files as they were at the last save (see changes.mjs).
const drafts = createDrafts(ROOT, path.join(STUDIO_DIR, '.drafts'));

// ---------------------------------------------------------------------------
// Paths and safety
// ---------------------------------------------------------------------------

/** Resolve a repo-relative path and refuse anything outside the allowed roots. */
function safePath(rel, allowedRoots) {
  if (typeof rel !== 'string' || !rel) throw httpError(400, 'Missing path');
  const abs = path.resolve(ROOT, rel);
  const relNorm = path.relative(ROOT, abs).split(path.sep).join('/');
  if (relNorm.startsWith('..') || path.isAbsolute(relNorm)) throw httpError(403, 'Path outside the website folder');
  if (allowedRoots && !allowedRoots.some(r => relNorm === r || relNorm.startsWith(r + '/'))) {
    throw httpError(403, `Not an editable location: ${relNorm}`);
  }
  return { abs, rel: relNorm };
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// ---------------------------------------------------------------------------
// Schema (.pages.yml)
// ---------------------------------------------------------------------------

function loadSchema() {
  const src = fs.readFileSync(path.join(ROOT, '.pages.yml'), 'utf8');
  const cfg = YAML.parse(src, { merge: true }) || {};
  const flat = [];
  const walk = (items, group) => {
    for (const item of items || []) {
      if (item.type === 'group') walk(item.items, item.label || item.name);
      else flat.push({ ...item, group: group || null });
    }
  };
  walk(cfg.content);
  const media = Array.isArray(cfg.media) ? cfg.media : cfg.media ? [cfg.media] : [];
  return { content: cfg.content || [], flat, media };
}

/** How the studio arranges forms (studio/studio.yml): field groups and page builders. */
function loadLayout() {
  try { return YAML.parse(fs.readFileSync(path.join(STUDIO_DIR, 'studio.yml'), 'utf8')) || {}; }
  catch (e) { console.log(`studio/studio.yml could not be read (${e.message}). Forms are shown without groups.`); return {}; }
}

/** A starting page for new entries of a collection: studio/templates/<name>.md (optional). */
function loadTemplate(name) {
  const file = path.join(STUDIO_DIR, 'templates', `${name}.md`);
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  return m ? { data: YAML.parse(m[1]) || {}, body: m[2] } : { data: {}, body: text };
}

function findItem(name, type) {
  const item = loadSchema().flat.find(i => i.name === name);
  if (!item || (type && item.type !== type)) throw httpError(404, `Unknown ${type || 'item'}: ${name}`);
  return item;
}

function editableRoots() {
  const { flat, media } = loadSchema();
  return [...flat.map(i => i.path), ...media.map(m => m.input)].filter(Boolean);
}

// ---------------------------------------------------------------------------
// YAML helpers (see yaml-patch.mjs)
// ---------------------------------------------------------------------------

function pad(n) { return String(n).padStart(2, '0'); }
function eolOf(text) { return text.includes('\r\n') ? '\r\n' : '\n'; }
function withEol(text, eol) { return eol === '\n' ? text : text.replace(/\r?\n/g, eol); }

// ---------------------------------------------------------------------------
// Data files (_data/*.yml)
// ---------------------------------------------------------------------------

async function readDataFile(item) {
  const { abs } = safePath(item.path);
  const src = (await fsp.readFile(abs, 'utf8')).replace(/\r\n/g, '\n');
  const doc = YAML.parseDocument(src, YAML_OPTS);
  if (doc.errors.length) throw httpError(422, `YAML problem in ${item.path}: ${doc.errors[0].message}`);
  return { src, doc, data: toPlain(doc.toJS()) ?? {} };
}

async function writeDataFile(item, newData) {
  const { abs } = safePath(item.path);
  const raw = await fsp.readFile(abs, 'utf8');
  const { src, data } = await readDataFile(item);
  const out = patchYaml(src, data, newData);
  if (out === null) return false;
  await drafts.remember(abs);
  await fsp.writeFile(abs, withEol(out, eolOf(raw)), 'utf8');
  return true;
}

// ---------------------------------------------------------------------------
// Collection entries (front matter + body)
// ---------------------------------------------------------------------------

function splitFrontMatter(text) {
  const m = text.match(/^---[ \t]*\n([\s\S]*?\n)?---[ \t]*(?:\n|$)([\s\S]*)$/);
  if (!m) return { fm: '', body: text, hasFm: false };
  return { fm: m[1] || '', body: m[2], hasFm: true };
}

async function readEntry(rel, roots) {
  const { abs, rel: relNorm } = safePath(rel, roots);
  const raw = await fsp.readFile(abs, 'utf8');
  const text = raw.replace(/\r\n/g, '\n');
  const { fm, body } = splitFrontMatter(text);
  const doc = YAML.parseDocument(fm, YAML_OPTS);
  if (doc.errors.length) throw httpError(422, `Front matter problem in ${relNorm}: ${doc.errors[0].message}`);
  const data = toPlain(doc.toJS()) || {};
  return { abs, rel: relNorm, raw, fm, doc, data, body };
}

async function writeEntry(rel, newData, newBody, roots) {
  const entry = await readEntry(rel, roots);
  const fmOut = patchYaml(entry.fm, entry.data, newData);
  const body = typeof newBody === 'string' ? newBody : entry.body;
  if (fmOut === null && body === entry.body) return false;
  let fm = fmOut ?? entry.fm;
  if (fm && !fm.endsWith('\n')) fm += '\n';
  await drafts.remember(entry.abs);
  await fsp.writeFile(entry.abs, withEol(`---\n${fm}---\n${body}`, eolOf(entry.raw)), 'utf8');
  return true;
}

async function listEntries(item) {
  const { abs } = safePath(item.path);
  const exclude = new Set(item.exclude || []);
  const subfolders = item.subfolders !== false;
  const out = [];
  async function walk(dir) {
    for (const d of await fsp.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) { if (subfolders) await walk(p); continue; }
      if (!/\.(md|markdown|html)$/i.test(d.name) || exclude.has(d.name)) continue;
      const rel = path.relative(ROOT, p).split(path.sep).join('/');
      try {
        const text = (await fsp.readFile(p, 'utf8')).replace(/\r\n/g, '\n');
        const data = toPlain(YAML.parse(splitFrontMatter(text).fm, YAML_OPTS)) || {};
        const view = {};
        for (const f of item.view?.fields || []) view[f] = data[f];
        out.push({ path: rel, folder: path.relative(abs, dir).split(path.sep).join('/'), title: data.title || d.name, view, data: brief(data), mtime: (await fsp.stat(p)).mtimeMs });
      } catch (e) {
        out.push({ path: rel, folder: '', title: d.name, view: {}, error: e.message });
      }
    }
  }
  await walk(abs);
  out.sort((a, b) => b.mtime - a.mtime);
  return out;
}

/** Front matter for sorting and filtering the list: long texts are cut short. */
function brief(v, depth = 0) {
  if (typeof v === 'string') return v.length > 160 ? v.slice(0, 160) : v;
  if (Array.isArray(v)) return depth > 2 ? [] : v.slice(0, 20).map(x => brief(x, depth + 1));
  if (v && typeof v === 'object') return depth > 2 ? {} : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, brief(x, depth + 1)]));
  return v;
}

function slugify(s) {
  return String(s || 'untitled').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'untitled';
}

function defaultsFor(fields) {
  const out = {};
  for (const f of fields || []) {
    if (f.name === 'body') continue;
    if (f.default !== undefined) out[f.name] = f.default;
    else if (f.type === 'object' && !f.list) {
      const d = defaultsFor(f.fields);
      if (Object.keys(d).length) out[f.name] = d;
    }
  }
  return out;
}

async function createEntry(item, title, folder) {
  const base = safePath(path.posix.join(item.path, folder || ''), [item.path]);
  const today = new Date();
  const ymd = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  let name = slugify(title);
  if (item.path === '_posts') name = `${ymd}-${name}`;
  let rel = `${base.rel}/${name}.md`;
  for (let i = 2; fs.existsSync(path.join(ROOT, rel)); i++) rel = `${base.rel}/${name}-${i}.md`;
  // A starting page (studio/templates/<collection>.md) gives new entries settings and sections.
  const template = loadTemplate(item.name);
  const data = { ...defaultsFor(item.fields), ...(template?.data || {}), title };
  if (typeof data.permalink === 'string') data.permalink = data.permalink.replace('{slug}', path.basename(rel, '.md'));
  const doc = new YAML.Document(data, YAML_OPTS);
  await drafts.remember(path.join(ROOT, rel));
  await fsp.mkdir(path.dirname(path.join(ROOT, rel)), { recursive: true });
  const body = template ? template.body.replace(/^\n+/, '') : '';
  await fsp.writeFile(path.join(ROOT, rel), `---\n${doc.toString(STRINGIFY_OPTS)}---\n\n${body}`, 'utf8');
  return rel;
}

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|svg|avif)$/i;

async function listMedia(dirRel) {
  const roots = loadSchema().media.map(m => m.input);
  const { abs, rel } = safePath(dirRel || roots[0], roots);
  const dirs = [], files = [];
  for (const d of await fsp.readdir(abs, { withFileTypes: true })) {
    if (d.name.startsWith('.')) continue;
    if (d.isDirectory()) dirs.push(d.name);
    else files.push({ name: d.name, path: `/${rel}/${d.name}`, image: IMAGE_EXT.test(d.name) });
  }
  dirs.sort((a, b) => a.localeCompare(b));
  files.sort((a, b) => a.name.localeCompare(b.name));
  return { dir: rel, roots, dirs, files };
}

async function uploadMedia(dirRel, fileName, base64) {
  const roots = loadSchema().media.map(m => m.input);
  const dir = safePath(dirRel, roots);
  const clean = fileName.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '');
  if (!clean) throw httpError(400, 'Bad file name');
  let target = path.join(dir.abs, clean);
  const ext = path.extname(clean), stem = path.basename(clean, ext);
  for (let i = 2; fs.existsSync(target); i++) target = path.join(dir.abs, `${stem}-${i}${ext}`);
  await drafts.remember(target);
  await fsp.mkdir(dir.abs, { recursive: true });
  await fsp.writeFile(target, Buffer.from(base64, 'base64'));
  return '/' + path.relative(ROOT, target).split(path.sep).join('/');
}

// ---------------------------------------------------------------------------
// Site preview
//
// studio/builder.rb keeps Jekyll loaded in one Ruby process and rebuilds _site
// on request, about 2 seconds per rebuild. The studio serves _site itself, on the
// same address as the editor, so the editor can reload the preview in place
// (same page, same scroll position).
//
// Why not `jekyll serve`: on Windows with Ruby 3.3 its watcher/server threads crash
// with "method `inspect' called on hidden T_STRING object (NotImplementedError)".
// The builder is single-threaded. If it ever fails to start, the studio falls back
// to one-off `jekyll build` runs.
// ---------------------------------------------------------------------------

const jekyll = { state: RUN_JEKYLL ? 'starting' : 'external', message: '', log: [], at: Date.now(), proc: null, lastSeconds: null, buildId: 0 };
const build = { running: false, pending: false, reload: false, timer: null, retries: 0, first: true };
const builder = { proc: null, ready: false, failures: 0, waiting: null, buffer: '' };

function setJekyll(state, message = '') {
  jekyll.state = state; jekyll.message = message; jekyll.at = Date.now();
}

function logLine(line) {
  const clean = line.replace(/\x1b\[[0-9;]*m/g, '').trimEnd();
  if (!clean.trim()) return null;
  jekyll.log.push(clean); if (jekyll.log.length > 300) jekyll.log.shift();
  return clean;
}

function rubyEnv() {
  const env = { ...process.env };
  const rubyBin = 'C:\\Ruby33-x64\\bin';
  if (process.platform === 'win32' && fs.existsSync(rubyBin) && !(env.PATH || env.Path || '').includes(rubyBin)) {
    env.PATH = `${rubyBin};${env.PATH || env.Path || ''}`;
  }
  return env;
}

function startBuilder() {
  builder.ready = false;
  builder.buffer = '';
  const proc = spawn('bundle exec ruby studio/builder.rb', { cwd: ROOT, env: rubyEnv(), shell: true });
  builder.proc = proc;
  const onLine = line => {
    const clean = logLine(line);
    if (!clean) return;
    if (clean.startsWith('@@STUDIO_READY@@')) {
      builder.ready = true;
      if (build.pending || build.first) requestBuild(0);
      return;
    }
    const done = clean.match(/^@@STUDIO_DONE@@ ([\d.]+)/);
    const err = clean.match(/^@@STUDIO_ERROR@@ (.*)$/);
    if ((done || err) && builder.waiting) {
      const finish = builder.waiting; builder.waiting = null;
      let message = '';
      if (err) { try { message = JSON.parse(err[1]); } catch { message = err[1]; } }
      finish(done ? { ok: true, seconds: Number(done[1]) } : { ok: false, message });
    } else if (err && !builder.ready) {
      // The site couldn't even be set up (e.g. a broken _config.yml).
      let message = err[1]; try { message = JSON.parse(err[1]); } catch { /* keep */ }
      setJekyll('error', message);
    }
  };
  const feed = chunk => { builder.buffer += chunk.toString(); const lines = builder.buffer.split(/\r?\n/); builder.buffer = lines.pop(); lines.forEach(onLine); };
  proc.stdout.on('data', feed);
  proc.stderr.on('data', chunk => String(chunk).split(/\r?\n/).forEach(logLine));
  proc.on('exit', code => {
    if (builder.proc !== proc) return;
    builder.proc = null; builder.ready = false;
    if (builder.waiting) { const finish = builder.waiting; builder.waiting = null; finish({ ok: false, message: 'crashed', crashed: true }); }
    builder.failures++;
    console.log(`Preview builder stopped (exit code ${code}).${builder.failures < 4 ? ' Restarting it.' : ' Using one-off builds from now on.'}`);
    if (builder.failures < 4) setTimeout(startBuilder, 500);
    else if (build.pending || build.first) requestBuild(0);
  });
}

/** Ask for a rebuild. Requests close together become one build. */
function requestBuild(delay = 150, { reload = false } = {}) {
  if (!RUN_JEKYLL) return;
  if (reload) build.reload = true;
  build.pending = true;
  clearTimeout(build.timer);
  build.timer = setTimeout(() => { if (!build.running) runBuild(); }, delay);
}

function runBuild() {
  const useBuilder = builder.failures < 4;
  if (useBuilder && !builder.ready) return; // starts as soon as the builder is ready
  build.running = true;
  build.pending = false;
  const reload = build.reload; build.reload = false;
  if (!build.first) setJekyll('building');
  const started = Date.now();
  const finished = result => {
    build.running = false;
    if (result.ok) {
      build.first = false; build.retries = 0;
      jekyll.lastSeconds = result.seconds ?? (Date.now() - started) / 1000;
      jekyll.buildId++;
      setJekyll('ready');
    } else if ((result.crashed || /hidden T_STRING|NotImplementedError/.test(result.message || '')) && build.retries < 2) {
      build.retries++; build.pending = true; // the Ruby bug: just try again
    } else {
      build.first = false; build.retries = 0;
      setJekyll('error', tidyError(result.message));
    }
    if (build.pending) requestBuild(0);
  };
  if (useBuilder) {
    builder.waiting = finished;
    builder.proc.stdin.write(reload ? 'reload\n' : 'build\n');
  } else {
    oneOffBuild(finished);
  }
}

function tidyError(message) {
  return String(message || 'The site build stopped. See the studio window.')
    .replace(/^Jekyll::Converters::Scss::SyntaxError: /, 'Stylesheet problem: ')
    .replace(/^Liquid::\w+Error: /, 'Template problem: ')
    .split('\n').slice(0, 6).join('\n');
}

function oneOffBuild(done) {
  const proc = spawn('bundle exec jekyll build --config _config.yml,studio/_config.studio.yml', { cwd: ROOT, env: rubyEnv(), shell: true });
  jekyll.proc = proc;
  const errors = [];
  let rest = '';
  const onLine = line => {
    const clean = logLine(line);
    if (!clean || /deprecat|^\s*(from|on line|More info|Recommendation|WARNING|Run in verbose|╷|│|╵|\d+ │)/i.test(clean)) return;
    if (/(Liquid Exception|Error|error:|Conversion error|could not|NotImplementedError)/.test(clean)) errors.push(clean.trim());
  };
  const feed = chunk => { rest += chunk.toString(); const lines = rest.split(/\r?\n/); rest = lines.pop(); lines.forEach(onLine); };
  proc.stdout.on('data', feed); proc.stderr.on('data', feed);
  proc.on('exit', code => { jekyll.proc = null; done(code === 0 ? { ok: true } : { ok: false, message: errors.join('\n') || `exit code ${code}` }); });
}

function stopJekyll() {
  clearTimeout(build.timer);
  for (const p of [builder.proc, jekyll.proc]) {
    if (!p || p.exitCode !== null) continue;
    if (process.platform === 'win32') exec(`taskkill /pid ${p.pid} /T /F`);
    else p.kill('SIGTERM');
  }
}

// Rebuild when files change outside the studio too (e.g. edited in VS Code, git pull).
const IGNORE_CHANGES = /^(_site|\.git|\.jekyll-cache|\.sass-cache|studio|node_modules|\.vscode|\.idea)([\\/]|$)|(~|\.swp|\.tmp)$/i;
function watchSource() {
  if (!RUN_JEKYLL) return;
  try {
    fs.watch(ROOT, { recursive: true }, (event, file) => {
      if (!file || IGNORE_CHANGES.test(file) || path.basename(file).startsWith('.')) return;
      requestBuild(600, { reload: /^_config\.yml$/.test(file) });
    });
  } catch (e) {
    console.log(`Not watching for outside changes (${e.message}). Use "Rebuild preview" after editing files elsewhere.`);
  }
}

// Serve the built site (_site) like GitHub Pages does:
// /page -> page.html (even if a folder called "page" exists), /dir/ -> dir/index.html
const SITE_DIR = path.join(ROOT, '_site');
async function serveSite(req, res, p) {
  const base = path.resolve(SITE_DIR, '.' + p);
  if (!base.startsWith(SITE_DIR)) { res.writeHead(403); res.end(); return; }
  const tryFile = async f => { try { return (await fsp.stat(f)).isFile() ? f : null; } catch { return null; } };
  let file = null;
  // /page/ also serves page.html: an earlier studio version sent browsers a remembered
  // (301) redirect from /page to /page/.
  if (p.endsWith('/')) file = await tryFile(path.join(base, 'index.html')) || (p.length > 1 ? await tryFile(base + '.html') : null);
  else {
    file = await tryFile(base) || await tryFile(base + '.html');
    if (!file && await tryFile(path.join(base, 'index.html'))) { res.writeHead(302, { Location: p + '/' }); res.end(); return; }
  }
  if (file) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
    return;
  }
  try {
    const page = await fsp.readFile(path.join(SITE_DIR, '404.html'));
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(build.first ? 'The preview is being built. It appears here in a few seconds.' : 'Not found');
  }
}

async function urlMap() {
  try { return JSON.parse(await fsp.readFile(path.join(ROOT, '_site', 'studio-urls.json'), 'utf8')); }
  catch { return {}; }
}

// ---------------------------------------------------------------------------
// Unsaved and unpublished changes
// ---------------------------------------------------------------------------

/** A readable name for a changed file: its title, or the form's label. */
async function describe(rel) {
  const { flat } = loadSchema();
  const fileItem = flat.find(i => i.type === 'file' && i.path === rel);
  if (fileItem) return fileItem.label || fileItem.name;
  const coll = flat.find(i => i.type === 'collection' && rel.startsWith(i.path + '/'));
  let title = null;
  if (/\.(md|markdown|html)$/i.test(rel)) {
    try {
      const text = (await fsp.readFile(path.join(ROOT, rel), 'utf8')).replace(/\r\n/g, '\n');
      title = (YAML.parse(splitFrontMatter(text).fm, YAML_OPTS) || {}).title || null;
    } catch { /* deleted or unreadable */ }
  }
  const where = coll ? (coll.label || coll.name) : rel.startsWith('assets/') ? 'Media' : null;
  return [where, title || path.posix.basename(rel)].filter(Boolean).join(': ');
}

/** The folders the studio edits; publishing only ever touches these. */
function publishRoots() {
  return [...new Set(editableRoots())];
}

async function changesReport() {
  const draftPaths = drafts.list();
  let unpublished = [], git = { branch: null, liveBranch: 'master', unsent: 0 }, gitError = null;
  try {
    git = await branchInfo(ROOT);
    unpublished = await changedFiles(ROOT, publishRoots());
  } catch (e) { gitError = e.message; }
  const name = async rel => ({ path: rel, name: await describe(rel) });
  const canPublish = !gitError && git.branch === git.liveBranch && !draftPaths.length && (unpublished.length > 0 || git.unsent > 0);
  let reason = null;
  if (gitError) reason = `Git isn't working here: ${gitError}`;
  else if (git.branch !== git.liveBranch) reason = `This copy of the website is on the "${git.branch}" branch, but imxd.in is built from "${git.liveBranch}". Publishing is only possible on "${git.liveBranch}".`;
  else if (draftPaths.length) reason = 'Save or revert your unsaved changes first.';
  return {
    drafts: await Promise.all(draftPaths.map(name)),
    unpublished: await Promise.all(unpublished.map(async u => ({ ...u, name: await describe(u.path), unsaved: drafts.has(u.path) }))),
    branch: git.branch, liveBranch: git.liveBranch, unsent: git.unsent,
    canPublish, reason,
  };
}

let publishing = false;
async function publishChanges(body) {
  if (publishing) throw httpError(409, 'Already publishing');
  const report = await changesReport();
  if (!report.canPublish) throw httpError(409, report.reason || 'Nothing to publish');
  const allowed = new Set(report.unpublished.map(u => u.path));
  const paths = Array.isArray(body.paths) ? body.paths.filter(p => allowed.has(p)) : [...allowed];
  if (!paths.length && !report.unsent) throw httpError(400, 'Pick at least one change to publish');
  const message = String(body.message || '').trim() || `Update the website (${paths.length} file${paths.length === 1 ? '' : 's'}) from Site Studio`;
  publishing = true;
  try { return await publish(ROOT, { paths, message, liveBranch: report.liveBranch }); }
  finally { publishing = false; }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.pdf': 'application/pdf' };

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

async function readBody(req, limit = 60 * 1024 * 1024) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw httpError(413, 'Upload too large (60 MB max)'); chunks.push(c); }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

async function serveFile(res, abs) {
  try {
    const data = await fsp.readFile(abs);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  } catch { send(res, 404, { error: 'Not found' }); }
}

// One address for everything (so the editor can control the preview):
//   http://localhost:4000/__studio/       the editor
//   http://localhost:4000/__studio/api/   its API
//   http://localhost:4000/                 the site preview
const STUDIO_BASE = '/__studio';

async function handleApi(req, res, p, url) {
  const q = k => url.searchParams.get(k);
  if (req.method !== 'GET' && req.headers['x-studio'] !== '1') return send(res, 403, { error: 'Missing studio header' });

  if (p === '/api/schema') {
    const { content, media } = loadSchema();
    return send(res, 200, { content, media, layout: loadLayout() });
  }
  if (p === '/api/status') return send(res, 200, { state: jekyll.state, message: jekyll.message, at: jekyll.at, seconds: jekyll.lastSeconds, buildId: jekyll.buildId, queued: build.pending || build.running });
  if (p === '/api/changes') return send(res, 200, await changesReport());
  if (p === '/api/save' && req.method === 'POST') { await drafts.accept(); return send(res, 200, { ok: true }); }
  if (p === '/api/revert' && req.method === 'POST') { const reverted = await drafts.revert(); requestBuild(0); return send(res, 200, { ok: true, reverted }); }
  if (p === '/api/publish' && req.method === 'POST') return send(res, 200, await publishChanges(await readBody(req)));
  if (p === '/api/log') return send(res, 200, { log: jekyll.log });
  if (p === '/api/build' && req.method === 'POST') { requestBuild(0); return send(res, 200, { ok: true }); }
  if (p === '/api/urls') return send(res, 200, await urlMap());

  if (p === '/api/file') {
    const item = findItem(q('name'), 'file');
    if (req.method === 'GET') return send(res, 200, { path: item.path, data: (await readDataFile(item)).data });
    if (req.method === 'PUT') { const body = await readBody(req); const changed = await writeDataFile(item, body.data); if (changed) requestBuild(); return send(res, 200, { ok: true, changed }); }
  }
  if (p === '/api/template' && req.method === 'PUT') {
    // "Use these components for new projects": the starting page's settings (and text) change.
    const item = findItem(q('collection'), 'collection');
    const { data, body } = await readBody(req);
    const file = path.join(STUDIO_DIR, 'templates', `${item.name}.md`);
    const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '---\n---\n';
    const m = old.match(/^---\n([\s\S]*?)\n?---\n?([\s\S]*)$/) || [null, '', old];
    const src = m[1] ? m[1] + '\n' : '';
    const oldData = YAML.parse(src, YAML_OPTS) || {};
    const fm = patchYaml(src, oldData, { ...oldData, ...data }) ?? src;
    const rest = typeof body === 'string' ? '\n' + body.replace(/^\n+/, '') : m[2];
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, `---\n${fm.replace(/\n*$/, '\n')}---\n${rest}`, 'utf8');
    return send(res, 200, { ok: true });
  }
  if (p === '/api/collection') {
    const item = findItem(q('name'), 'collection');
    return send(res, 200, { entries: await listEntries(item) });
  }
  if (p === '/api/entry') {
    const item = findItem(q('collection'), 'collection');
    const roots = [item.path];
    if (req.method === 'GET') {
      const e = await readEntry(q('path'), roots);
      return send(res, 200, { path: e.rel, data: e.data, body: e.body, url: (await urlMap())[e.rel] || null });
    }
    if (req.method === 'PUT') {
      const body = await readBody(req);
      const changed = await writeEntry(q('path'), body.data, body.body, roots);
      if (changed) requestBuild();
      return send(res, 200, { ok: true, changed });
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      if (!body.title) throw httpError(400, 'A title is needed');
      const created = await createEntry(item, body.title, body.folder);
      requestBuild();
      return send(res, 200, { path: created });
    }
    if (req.method === 'DELETE') {
      const { abs } = safePath(q('path'), roots);
      await drafts.remember(abs);
      await fsp.unlink(abs);
      requestBuild();
      return send(res, 200, { ok: true });
    }
  }
  if (p === '/api/media') {
    if (req.method === 'GET') return send(res, 200, await listMedia(q('dir')));
    if (req.method === 'POST') {
      const body = await readBody(req);
      const uploaded = await uploadMedia(body.dir, body.name, body.data);
      requestBuild();
      return send(res, 200, { path: uploaded });
    }
  }
  return send(res, 404, { error: 'Not found' });
}

async function handle(req, res) {
  // Only answer requests addressed to this machine (blocks DNS-rebinding tricks).
  const host = (req.headers.host || '').split(':')[0];
  if (!['localhost', '127.0.0.1'].includes(host)) return send(res, 403, { error: 'Forbidden host' });

  const url = new URL(req.url, `http://${req.headers.host}`);
  let p;
  try { p = decodeURIComponent(url.pathname); } catch { return send(res, 400, { error: 'Bad address' }); }

  if (p === STUDIO_BASE) { res.writeHead(302, { Location: STUDIO_BASE + '/' }); return res.end(); }
  if (p.startsWith(STUDIO_BASE + '/')) {
    const sub = p.slice(STUDIO_BASE.length);
    if (sub.startsWith('/api/')) return handleApi(req, res, sub, url);
    // Thumbnails: files under the media folders and assets
    if (sub.startsWith('/repo/')) {
      const { abs } = safePath(sub.slice('/repo/'.length), ['assets', ...editableRoots()]);
      return serveFile(res, abs);
    }
    // The editor's own files
    const rel = sub === '/' ? 'index.html' : sub.slice(1);
    const abs = path.resolve(STUDIO_DIR, 'public', rel);
    if (!abs.startsWith(path.join(STUDIO_DIR, 'public'))) return send(res, 403, { error: 'Forbidden' });
    return serveFile(res, abs);
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Read only' });
  return serveSite(req, res, p);
}

const studioUrl = `http://localhost:${SITE_PORT}${STUDIO_BASE}/`;

const server = http.createServer((req, res) => {
  handle(req, res).catch(err => {
    if (!err.status) console.error(err);
    if (!res.headersSent) send(res, err.status || 500, { error: err.message || String(err) });
  });
});

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\nPort ${SITE_PORT} is busy: the studio (or another preview, like jekyll serve) is already running.\nOpen ${studioUrl} or close the other one first.\n`);
    process.exit(1);
  }
  throw err;
});

server.listen(SITE_PORT, '127.0.0.1', () => {
  console.log(`\n  IMXD Site Studio:  ${studioUrl}`);
  console.log(`  Site preview:      http://localhost:${SITE_PORT}/  ${RUN_JEKYLL ? '(first build takes about 15 seconds)' : '(not building: --no-jekyll)'}`);
  console.log('  Keep this window open while you edit. Close it (or press Ctrl+C) to stop.\n');
  if (RUN_JEKYLL) { startBuilder(); watchSource(); }
  if (OPEN_BROWSER) {
    const opener = process.platform === 'win32' ? `start "" "${studioUrl}"` : process.platform === 'darwin' ? `open ${studioUrl}` : `xdg-open ${studioUrl}`;
    exec(opener);
  }
});

// The old editor address (port 4001) forwards to the new one.
http.createServer((req, res) => { res.writeHead(302, { Location: studioUrl }); res.end(); })
  .on('error', () => { /* port taken: not needed */ })
  .listen(PORT, '127.0.0.1');

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { stopJekyll(); process.exit(0); });
process.on('exit', stopJekyll);
