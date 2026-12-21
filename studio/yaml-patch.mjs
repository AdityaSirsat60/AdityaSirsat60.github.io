// Minimal-diff YAML editing for the Site Studio.
//
// patchYaml(src, oldData, newData) returns the new YAML text, or null if nothing changed.
// Only the changed values are rewritten in the text. Comments, quoting, indentation and
// every untouched line stay exactly as they were. Keys missing from newData are kept.
// The result is parsed again and checked; if a text patch can't be verified, it falls
// back to letting the YAML library write the document (correct, but reformatted).

import YAML from 'yaml';

export const YAML_OPTS = { version: '1.1' };
const STR_OPTS = { version: '1.1', lineWidth: 0 };

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isEmpty = v => v === null || v === undefined || v === '';
const pad = n => String(n).padStart(2, '0');

/** Plain JSON: Dates become "YYYY-MM-DD" (or "YYYY-MM-DD HH:MM:SS"). */
export function toPlain(v) {
  if (v instanceof Date) {
    const iso = `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
    const hasTime = v.getUTCHours() || v.getUTCMinutes() || v.getUTCSeconds();
    return hasTime ? `${iso} ${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}` : iso;
  }
  if (Array.isArray(v)) return v.map(toPlain);
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toPlain(x)]));
  return v;
}

/** "" == null; 20170101 == "20170101"; booleans compare strictly. */
export function looselyEqual(a, b) {
  if (isEmpty(a) && isEmpty(b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => looselyEqual(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every(k => looselyEqual(a[k], b[k]));
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') return a === b;
  if (isObj(a) || isObj(b) || Array.isArray(a) || Array.isArray(b)) return false;
  return String(a) === String(b);
}

/** Keep numbers numbers when the old value was a number and the new one is numeric text. */
function coerce(newV, oldV) {
  if (typeof oldV === 'number' && typeof newV === 'string' && /^-?\d+(\.\d+)?$/.test(newV.trim())) return Number(newV);
  // A cleared field is written as "no value" (`key:`), not as an empty string, so
  // templates treat it as missing and their defaults apply.
  if (newV === '' && oldV !== '') return null;
  return newV;
}

/** List of {path, value, old} for what differs. Keys only in oldV are left alone. */
function diff(oldV, newV, path = [], ops = []) {
  if (looselyEqual(oldV, newV)) return ops;
  if (isObj(oldV) && isObj(newV)) {
    for (const k of Object.keys(newV)) diff(oldV[k], newV[k], [...path, k], ops);
    return ops;
  }
  // Same number of objects: change them one by one, unless an item lost a setting.
  // That means items were moved or swapped (the Studio always sends whole items), and
  // merging position by position would keep the old item's settings on the new one.
  const lostKey = (o, n) => Object.keys(o).some(k => !(k in n) && !isEmpty(o[k]));
  if (Array.isArray(oldV) && Array.isArray(newV) && oldV.length === newV.length && oldV.every(isObj) && newV.every(isObj)
    && !newV.some((x, i) => lostKey(oldV[i], x))) {
    newV.forEach((x, i) => diff(oldV[i], x, [...path, i], ops));
    return ops;
  }
  if (Array.isArray(oldV) && Array.isArray(newV)) {
    // Items added or removed: keep the unchanged items at the start and end
    // as they are, and only rewrite the part in between.
    let pre = 0;
    while (pre < oldV.length && pre < newV.length && looselyEqual(oldV[pre], newV[pre])) pre++;
    let suf = 0;
    while (suf < oldV.length - pre && suf < newV.length - pre && looselyEqual(oldV[oldV.length - 1 - suf], newV[newV.length - 1 - suf])) suf++;
    ops.push({ path, value: newV, old: oldV, splice: { index: pre, remove: oldV.length - pre - suf, insert: newV.slice(pre, newV.length - suf) } });
    return ops;
  }
  ops.push({ path, value: Array.isArray(newV) || isObj(newV) ? newV : coerce(newV, oldV), old: oldV });
  return ops;
}

/** What the data should be after the change (old data with the new values merged in). */
function applyOps(data, ops) {
  const out = structuredClone(data ?? {});
  for (const { path, value } of ops) {
    if (!path.length) return structuredClone(value);
    let cur = out;
    for (const k of path.slice(0, -1)) cur = cur[k];
    cur[path[path.length - 1]] = structuredClone(value);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Text rendering of values
// ---------------------------------------------------------------------------

function scalarText(v, styleHint) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  const s = String(v);
  if (s.includes('\n')) return JSON.stringify(s);
  if (styleHint === 'QUOTE_DOUBLE') return JSON.stringify(s);
  if (styleHint === 'QUOTE_SINGLE') return `'${s.replace(/'/g, "''")}'`;
  // A date written without quotes is a date to Jekyll; keep new/unquoted dates that
  // way so they sort together with the existing ones.
  if (/^\d{4}-\d\d-\d\d$/.test(s) && (!styleHint || styleHint === 'PLAIN')) return s;
  return YAML.stringify(s, STR_OPTS).replace(/\n$/, '');
}

/** Block YAML for a collection. The first line is not indented; later lines get `indent` spaces. */
function blockText(value, indent) {
  // Dates ("YYYY-MM-DD") are written without quotes, like the existing ones (see scalarText).
  const marked = JSON.parse(JSON.stringify(value), (k, v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? `__studio_date_${v}__` : v));
  const s = YAML.stringify(marked, STR_OPTS).replace(/\n$/, '').replace(/__studio_date_(\d{4}-\d\d-\d\d)__/g, '$1');
  return s.split('\n').map((line, i) => (i === 0 || !line ? line : ' '.repeat(indent) + line)).join('\n');
}

function flowText(arr) {
  return `[${arr.map(x => scalarText(x)).join(', ')}]`;
}

const columnAt = (src, pos) => pos - (src.lastIndexOf('\n', pos - 1) + 1);
const lineStart = (src, pos) => src.lastIndexOf('\n', pos - 1) + 1;
const lineEnd = (src, pos) => { const i = src.indexOf('\n', pos); return i === -1 ? src.length : i; };
/** Move an end position back over trailing blank lines and spaces, so they stay in place. */
const trimEnd = (src, start, end) => { while (end > start && /\s/.test(src[end - 1])) end--; return end; };

/** One list item as text: "- key: value\n  key2: value2", indented for a dash at column `dashCol`. */
function itemText(item, dashCol) {
  const body = (isObj(item) || Array.isArray(item)) ? blockText(item, dashCol + 2) : scalarText(item);
  return ' '.repeat(dashCol) + '- ' + body;
}

/** Text edit for adding/removing items in a block list, leaving the other items untouched. */
function spliceEdit(src, seq, { index, remove, insert }) {
  const items = seq.items;
  const dashPos = n => lineStart(src, n.range[0]) + (src.slice(lineStart(src, n.range[0]), n.range[0]).indexOf('-'));
  const firstDash = dashPos(items[0]);
  const dashCol = columnAt(src, firstDash);
  if (src.slice(lineStart(src, firstDash), firstDash).trim() !== '') throw new Error('item not at line start');
  const added = insert.map(x => itemText(x, dashCol) + '\n').join('');
  if (index < items.length) {
    // Replace from the start of item `index` up to the start of the first kept item after it.
    const start = lineStart(src, items[index].range[0]);
    const end = index + remove < items.length ? lineStart(src, items[index + remove].range[0]) : lineEnd(src, trimEnd(src, start, items[items.length - 1].range[2])) + 1;
    return { start, end: Math.min(end, src.length), text: added };
  }
  // Appending after the last item.
  const at = lineEnd(src, trimEnd(src, 0, items[items.length - 1].range[2]));
  return { start: at, end: at, text: '\n' + added.replace(/\n$/, '') };
}

// ---------------------------------------------------------------------------
// Patching
// ---------------------------------------------------------------------------

function pairFor(doc, path) {
  const parent = path.length > 1 ? doc.getIn(path.slice(0, -1), true) : doc.contents;
  const key = path[path.length - 1];
  if (!parent || !YAML.isMap(parent)) return { parent, pair: null };
  const pair = parent.items.find(p => (YAML.isScalar(p.key) ? p.key.value : p.key) === key) || null;
  return { parent, pair };
}

/** Turn one change into a text edit {start, end, text}, or throw if it can't. */
function editFor(src, doc, op) {
  const { path, value } = op;
  if (!path.length) throw new Error('root replace');
  const isColl = Array.isArray(value) || isObj(value);
  const { parent, pair } = pairFor(doc, path);
  const node = doc.getIn(path, true);
  const key = path[path.length - 1];

  // Existing value in the text
  if (node && node.range && (pair || typeof key === 'number')) {
    const [start, end] = node.range;
    if (!isColl) {
      if (YAML.isCollection(node)) throw new Error('collection -> scalar');
      let text = scalarText(value, node.type);
      // `key:` with nothing after it: make sure there's a space after the colon.
      if (start === end && src[start - 1] === ':' && text) text = ' ' + text;
      return { start, end, text };
    }
    if (YAML.isCollection(node)) {
      if (node.flow) {
        if (Array.isArray(value) && value.every(x => !isObj(x) && !Array.isArray(x))) return { start, end, text: flowText(value) };
        throw new Error('flow collection');
      }
      if (op.splice && YAML.isSeq(node) && node.items.length && node.items.every(n => n.range)) return spliceEdit(src, node, op.splice);
      return { start, end: trimEnd(src, start, end), text: blockText(value, columnAt(src, start)) };
    }
    // Scalar (often empty) becoming a list/object: put it on the following lines.
    if (!pair) throw new Error('scalar -> collection in list');
    const keyCol = columnAt(src, pair.key.range[0]);
    const colon = src.indexOf(':', pair.key.range[1]);
    if (colon === -1 || colon > Math.max(start, colon)) throw new Error('no colon');
    const emptyish = (Array.isArray(value) && !value.length) || (isObj(value) && !Object.keys(value).length);
    if (emptyish) return { start: colon + 1, end: Math.max(end, colon + 1), text: Array.isArray(value) ? ' []' : ' {}' };
    return { start: colon + 1, end: Math.max(end, colon + 1), text: '\n' + ' '.repeat(keyCol + 2) + blockText(value, keyCol + 2) };
  }

  // New key in an existing block map: add it as a new line after the map's last entry.
  if (typeof key === 'string' && parent && YAML.isMap(parent) && !parent.flow && parent.items.length) {
    const first = parent.items[0];
    const indent = columnAt(src, first.key.range[0]);
    const last = parent.items[parent.items.length - 1];
    const lastEnd = (last.value && last.value.range) ? last.value.range[1] : last.key.range[1];
    // Block collections end after their final newline, scalars before the end of their line.
    const at = src[lastEnd - 1] === '\n' ? lastEnd - 1 : lineEnd(src, lastEnd);
    const keyText = scalarText(key);
    const valueText = isColl
      ? ((Array.isArray(value) && !value.length) ? ' []' : (isObj(value) && !Object.keys(value).length) ? ' {}' : '\n' + ' '.repeat(indent + 2) + blockText(value, indent + 2))
      : (value === null || value === undefined ? '' : ' ' + scalarText(value));
    return { start: at, end: at, text: `\n${' '.repeat(indent)}${keyText}:${valueText}` };
  }
  throw new Error('unsupported insert');
}

function fullRewrite(src, oldData, ops) {
  const doc = YAML.parseDocument(src, YAML_OPTS);
  for (const { path, value } of ops) {
    if (!path.length) doc.contents = doc.createNode(value);
    else doc.setIn(path, doc.createNode(value));
  }
  return doc.toString({ lineWidth: 0 });
}

export function patchYaml(src, oldData, newData) {
  const ops = diff(oldData ?? {}, newData ?? {});
  if (!ops.length) return null;
  const expected = applyOps(oldData, ops);
  try {
    const doc = YAML.parseDocument(src, YAML_OPTS);
    if (doc.errors.length) throw new Error('parse');
    const edits = ops.map(op => editFor(src, doc, op));
    // Apply from the end of the text backwards so earlier positions stay valid.
    edits.sort((a, b) => b.start - a.start || b.end - a.end);
    for (let i = 1; i < edits.length; i++) if (edits[i].end > edits[i - 1].start) throw new Error('overlap');
    let out = src;
    for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
    const check = YAML.parseDocument(out, YAML_OPTS);
    if (check.errors.length) throw new Error('patched text does not parse');
    if (!looselyEqual(toPlain(check.toJS()), toPlain(expected))) throw new Error('patched data differs');
    return out;
  } catch {
    return fullRewrite(src, oldData, ops);
  }
}
