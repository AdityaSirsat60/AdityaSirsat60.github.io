// Visual editor for page content (the text under the front matter): sections that
// open, close and move, and modules for galleries, videos, images and 360° views.
//
// The content is split into blocks: paragraphs, headings, lists, images, and
// "code" blocks (HTML layouts, embedded videos, site code like {% include %}).
// Paragraphs, headings, lists and images are edited visually. Everything else
// is shown as code, exactly as written.
//
// Safety: a block is only edited visually if turning it into the visual form and
// back gives exactly the same text. Otherwise it stays a code block. Blocks you
// don't touch are written back unchanged, character for character.

import { sortable, moveItem } from "./sortable.js";

const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
};

// ---------------------------------------------------------------------------
// Splitting the text into blocks
// ---------------------------------------------------------------------------

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const LIQUID_BLOCK = /^\s*\{%-?\s*(if|unless|for|case|capture|raw|comment|highlight|tablerow)\b/;

function blockEnd(lines, i) {
  const n = lines.length;
  const first = lines[i];
  const untilBlank = from => { let j = from; while (j < n && lines[j].trim() !== '') j++; return j; };

  const fence = first.match(/^\s*(```|~~~)/);
  if (fence) {
    for (let j = i + 1; j < n; j++) if (lines[j].trim().startsWith(fence[1])) return j + 1;
    return n;
  }
  if (/^\s*<!--/.test(first)) {
    for (let j = i; j < n; j++) if (lines[j].includes('-->')) return Math.max(j + 1, untilBlank(j));
    return n;
  }
  const liquid = first.match(LIQUID_BLOCK);
  if (liquid) {
    const tag = liquid[1];
    const open = new RegExp(`\\{%-?\\s*${tag}\\b`, 'g'), close = new RegExp(`\\{%-?\\s*end${tag}\\b`, 'g');
    let depth = 0;
    for (let j = i; j < n; j++) {
      depth += (lines[j].match(open) || []).length - (lines[j].match(close) || []).length;
      if (depth <= 0) return Math.max(j + 1, untilBlank(j));
    }
    return n;
  }
  const html = first.match(/^\s*<([a-zA-Z][\w-]*)/);
  if (html && !VOID.has(html[1].toLowerCase())) {
    const tag = html[1];
    const open = new RegExp(`<${tag}(?=[\\s>/])`, 'gi'), close = new RegExp(`</${tag}\\s*>`, 'gi');
    let depth = 0;
    for (let j = i; j < n; j++) {
      depth += (lines[j].match(open) || []).length - (lines[j].match(close) || []).length;
      if (depth <= 0) {
        // Several HTML elements on consecutive lines (<h2>…</h2> then <p>…</p>):
        // each one is its own block, so each can be edited on its own.
        if (j + 1 < n && /^\s*<[a-zA-Z]/.test(lines[j + 1]) && /<\/[a-zA-Z][\w-]*\s*>\s*$/.test(lines[j])) return j + 1;
        return Math.max(j + 1, untilBlank(j));
      }
    }
    return untilBlank(i);
  }
  // A heading is always one line of its own.
  if (/^#{1,6}\s/.test(first)) return i + 1;
  let j = i + 1;
  while (j < n && lines[j].trim() !== '' && !/^#{1,6}\s/.test(lines[j])) j++;
  return j;
}

/** text = blocks.map(b => b.before + b.src).join('') + trail */
export function splitBlocks(text) {
  const lines = text.split('\n');
  const n = lines.length;
  const blocks = [];
  let sep = '';
  for (let i = 0; i < n;) {
    if (lines[i].trim() === '') { sep += lines[i] + (i < n - 1 ? '\n' : ''); i++; continue; }
    const j = blockEnd(lines, i);
    blocks.push({ before: sep, src: lines.slice(i, j).join('\n') });
    sep = j < n ? '\n' : '';
    i = j;
  }
  return { blocks, trail: sep };
}

// ---------------------------------------------------------------------------
// Inline Markdown <-> editable HTML
// ---------------------------------------------------------------------------

const RAW = [
  /^\{\{[\s\S]*?\}\}/,            // {{ liquid output }}
  /^\{%[\s\S]*?%\}/,              // {% liquid tag %}
  /^\{:[^}\n]*\}/,                // {: .kramdown-attributes }
  /^<!--[\s\S]*?-->/,             // HTML comment
  /^<\/?[a-zA-Z][^<>]*>/,         // inline HTML tag
  /^!\[[^\]]*\]\([^)]*\)(\{:[^}]*\})?/, // inline image
];

function chip(raw) {
  const label = raw.length > 40 ? raw.slice(0, 37) + '…' : raw;
  return el('span', { class: 'be-chip', contenteditable: 'false', 'data-raw': raw, title: 'Site code, kept as it is. Edit it in Source view.' }, label);
}

const isWord = c => !!c && /[\p{L}\p{N}]/u.test(c);

/** Parse inline Markdown into nodes. Unknown syntax stays text, so it comes back unchanged. */
function mdInline(src) {
  const frag = document.createDocumentFragment();
  let text = '';
  const flush = () => { if (text) { frag.append(document.createTextNode(text)); text = ''; } };
  let i = 0;
  while (i < src.length) {
    const rest = src.slice(i);
    const c = src[i];
    // hard and soft line breaks
    let m = rest.match(/^( {2,})\n/);
    if (m) { flush(); frag.append(el('br', { 'data-md': m[0] })); i += m[0].length; continue; }
    if (c === '\n') { flush(); frag.append(el('br', { 'data-md': '\n' })); i++; continue; }
    if (c === '\\' && i + 1 < src.length) { text += src.slice(i, i + 2); i += 2; continue; }
    if (c === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1) { flush(); frag.append(el('code', {}, src.slice(i + 1, end))); i = end + 1; continue; }
    }
    if (c === '{' || c === '<' || c === '!') {
      const r = RAW.map(re => rest.match(re)).find(Boolean);
      if (r) { flush(); frag.append(chip(r[0])); i += r[0].length; continue; }
    }
    if (c === '[') {
      m = rest.match(/^\[((?:[^\[\]\\]|\\.|\[[^\]]*\])*)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?: "([^"]*)")?\)/);
      if (m) {
        flush();
        const a = el('a', { href: m[2] });
        if (m[3] !== undefined) a.dataset.title = m[3];
        a.append(mdInline(m[1]));
        frag.append(a);
        i += m[0].length; continue;
      }
    }
    if ((c === '*' || c === '_') && src.startsWith(c.repeat(3), i) && src[i + 3] && !/\s/.test(src[i + 3])) {
      // ***bold italic***: bold around italic, written back the same way
      const end = src.indexOf(c.repeat(3), i + 4);
      if (end !== -1 && !/\s/.test(src[end - 1]) && src[end + 3] !== c) {
        flush();
        const strong = el('strong', { 'data-md': c + c });
        const em = el('em', { 'data-md': c });
        em.append(mdInline(src.slice(i + 3, end)));
        strong.append(em);
        frag.append(strong);
        i = end + 3; continue;
      }
    }
    if (c === '*' || c === '_') {
      const dbl = src[i + 1] === c;
      const d = dbl ? c + c : c;
      const prev = src[i - 1];
      const after = src[i + d.length];
      const canOpen = after && !/\s/.test(after) && !(c === '_' && isWord(prev));
      if (canOpen) {
        let j = i + d.length, found = -1;
        while ((j = src.indexOf(d, j)) !== -1) {
          const before = src[j - 1], next = src[j + d.length];
          const okClose = before && !/\s/.test(before) && !(c === '_' && isWord(next)) && (dbl || next !== c) && j > i + d.length;
          if (okClose) { found = j; break; }
          j += d.length;
        }
        if (found !== -1) {
          flush();
          const node = el(dbl ? 'strong' : 'em', { 'data-md': d });
          node.append(mdInline(src.slice(i + d.length, found)));
          frag.append(node);
          i = found + d.length; continue;
        }
      }
    }
    text += c; i++;
  }
  flush();
  return frag;
}

/** Editable nodes back to inline Markdown. */
function mdFromNodes(parent) {
  let out = '';
  for (const n of parent.childNodes) {
    if (n.nodeType === 3) { out += n.nodeValue.replace(/\u00a0/g, ' '); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName.toLowerCase();
    if (n.classList.contains('be-chip')) { out += n.dataset.raw; continue; }
    if (tag === 'br') { out += n.dataset.md ?? '  \n'; continue; }
    const inner = mdFromNodes(n);
    if (tag === 'strong' || tag === 'b') { const d = n.dataset.md || '**'; out += inner.trim() ? d + inner + d : inner; }
    else if (tag === 'em' || tag === 'i') { const d = n.dataset.md || '*'; out += inner.trim() ? d + inner + d : inner; }
    else if (tag === 'code') out += '`' + n.textContent + '`';
    else if (tag === 'a') out += `[${inner}](${n.getAttribute('href') || ''}${n.dataset.title !== undefined ? ` "${n.dataset.title}"` : ''})`;
    else if (tag === 'div' || tag === 'p') out += (out && !out.endsWith('\n') ? '  \n' : '') + inner;
    else out += inner;
  }
  return out;
}

/** Remove the line break browsers leave at the end of an edited line. */
const trimEndBreak = s => s.replace(/( {2,}\n|\n)+$/, '');

// ---------------------------------------------------------------------------
// HTML blocks (e.g. <p class="...">, <h2>, <ul class="...">)
// ---------------------------------------------------------------------------

const INLINE_OK = new Set(['a', 'strong', 'b', 'em', 'i', 'u', 'code', 'br', 'span', 'sup', 'sub', 'small', 'mark', 's']);
const TEXT_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

const escText = s => s.replace(/\u00a0/g, '&nbsp;').replace(/</g, '&lt;');
const quote = v => v.replace(/"/g, '&quot;');
const attrsText = e => [...e.attributes].filter(a => !a.name.startsWith('data-be')).map(a => ` ${a.name}="${quote(a.value)}"`).join('');

/** A copy of an element's tag and attributes (in their original order), for editing. */
function shellOf(orig, { edit = false, cls = '' } = {}) {
  const e = document.createElement(orig.tagName.toLowerCase());
  for (const a of orig.attributes) e.setAttribute(a.name, a.value);
  if (orig.hasAttribute('class')) e.setAttribute('data-be-class', orig.getAttribute('class'));
  if (edit) { e.setAttribute('contenteditable', 'true'); e.setAttribute('spellcheck', 'true'); }
  e.classList.add(edit ? 'be-edit' : cls);
  return e;
}

/** The element's own attributes as written in the file (the editor's additions left out). */
function htmlAttrs(node) {
  let out = '';
  for (const a of node.attributes) {
    if (a.name === 'contenteditable' || a.name === 'spellcheck' || a.name.startsWith('data-be')) continue;
    if (a.name === 'class') { if (node.hasAttribute('data-be-class')) out += ` class="${quote(node.getAttribute('data-be-class'))}"`; continue; }
    out += ` ${a.name}="${quote(a.value)}"`;
  }
  return out;
}

function htmlFromNodes(parent) {
  let out = '';
  for (const n of parent.childNodes) {
    if (n.nodeType === 3) { out += escText(n.nodeValue); continue; }
    if (n.nodeType !== 1) continue;
    if (n.classList.contains('be-chip')) { out += n.dataset.raw; continue; }
    const tag = n.tagName.toLowerCase();
    if (tag === 'br') { out += '<br>'; continue; }
    if (INLINE_OK.has(tag)) out += `<${tag}${attrsText(n)}>${htmlFromNodes(n)}</${tag}>`;
    else out += htmlFromNodes(n);
  }
  return out;
}

function inlineOnly(node) {
  for (const n of node.childNodes) {
    if (n.nodeType === 3) continue;
    if (n.nodeType !== 1 || !INLINE_OK.has(n.tagName.toLowerCase()) || !inlineOnly(n)) return false;
  }
  return true;
}

function parseHtml(src) {
  const t = document.createElement('template');
  t.innerHTML = src;
  return t.content;
}

// ---------------------------------------------------------------------------
// Block kinds. Each returns { kind, flavor, node, serialize(), editables() } or null.
// ---------------------------------------------------------------------------

function editable(tag, attrs = {}) {
  return el(tag, { ...attrs, contenteditable: 'true', spellcheck: 'true', class: `be-edit ${attrs.class || ''}`.trim() });
}

const KINDS = {
  mdHeading(src) {
    const m = src.match(/^(#{1,6}) ([^\n]*)$/);
    if (!m) return null;
    const level = m[1].length;
    const node = editable(`h${Math.min(level, 6)}`);
    node.append(mdInline(m[2]));
    return { kind: 'heading', flavor: 'md', level, node, editables: () => [node], serialize: () => `${'#'.repeat(level)} ${trimEndBreak(mdFromNodes(node)).replace(/\n/g, ' ')}` };
  },

  mdList(src) {
    const lines = src.split('\n');
    const first = lines[0].match(/^([-*+]|(\d+)[.)])( +)/);
    if (!first) return null;
    const ordered = !!first[2];
    const gap = first[3];
    const items = [];
    for (const line of lines) {
      const m = line.match(/^([-*+]|(\d+)([.)]))( +)(.*)$/);
      if (!m || !!m[2] !== ordered || m[4] !== gap) return null;
      items.push({ marker: m[1], num: m[2] ? +m[2] : null, text: m[5] });
    }
    const bullet = items[0].marker;
    const nums = items.map(x => x.num);
    const numbering = !ordered ? null : nums.every(x => x === nums[0]) && nums.length > 1 ? 'same' : 'seq';
    const delim = ordered ? (items[0].marker.endsWith(')') ? ')' : '.') : null;
    const node = el(ordered ? 'ol' : 'ul', { class: 'be-list' });
    for (const it of items) { const li = editable('li'); li.append(mdInline(it.text)); node.append(li); }
    return {
      kind: ordered ? 'ol' : 'ul', flavor: 'md', node,
      editables: () => [...node.children],
      serialize: () => [...node.children].map((li, i) => {
        const marker = !ordered ? bullet : `${numbering === 'same' ? nums[0] : nums[0] + i}${delim}`;
        return `${marker}${gap}${trimEndBreak(mdFromNodes(li)).replace(/\n/g, ' ')}`;
      }).join('\n'),
    };
  },

  mdImage(src) {
    const m = src.match(/^!\[([^\]]*)\]\(([^()\s]+)(?: "([^"]*)")?\)(\{:[^}]*\})?$/);
    if (!m) return null;
    const st = { alt: m[1], url: m[2], title: m[3], ial: m[4] || '' };
    const node = el('div', { class: 'be-image' });
    return {
      kind: 'image', flavor: 'md', node, st,
      editables: () => [],
      serialize: () => `![${st.alt}](${st.url}${st.title !== undefined ? ` "${st.title}"` : ''})${st.ial}`,
    };
  },

  mdPara(src) {
    const first = src.split('\n')[0];
    if (/^\s*([-*+]\s|>|\||\d+[.)]\s|#|<|\{%|```|~~~)|^( {4}|\t)|^\s*(-{3,}|\*{3,}|_{3,}|={3,})\s*$/.test(first)) return null;
    const node = editable('p');
    node.append(mdInline(src));
    return { kind: 'p', flavor: 'md', node, editables: () => [node], serialize: () => trimEndBreak(mdFromNodes(node)) };
  },

  htmlBlock(src) {
    const indent = src.match(/^\s*/)[0];
    const frag = parseHtml(src.trim());
    const elems = [...frag.childNodes].filter(n => !(n.nodeType === 3 && !n.nodeValue.trim()));
    if (elems.length !== 1 || elems[0].nodeType !== 1) return null;
    const orig = elems[0];
    const tag = orig.tagName.toLowerCase();
    if (TEXT_TAGS.has(tag)) {
      if (!inlineOnly(orig)) return null;
      const node = shellOf(orig, { edit: true });
      node.append(...orig.childNodes);
      return {
        kind: tag === 'p' ? 'p' : 'heading', level: tag === 'p' ? 0 : +tag[1], flavor: 'html', node, editables: () => [node],
        serialize: () => `${indent}<${tag}${htmlAttrs(node)}>${trimHtmlBreak(htmlFromNodes(node))}</${tag}>`,
      };
    }
    if (tag === 'ul' || tag === 'ol') {
      const kids = [...orig.childNodes];
      const lis = kids.filter(n => n.nodeType === 1);
      if (!lis.length || lis.some(n => n.tagName.toLowerCase() !== 'li' || !inlineOnly(n))) return null;
      const ws = kids.filter(n => n.nodeType === 3);
      if (ws.some(n => n.nodeValue.trim())) return null;
      const gap = kids[0].nodeType === 3 ? kids[0].nodeValue : '';
      const endGap = kids[kids.length - 1].nodeType === 3 ? kids[kids.length - 1].nodeValue : '';
      const node = shellOf(orig, { cls: 'be-list' });
      for (const li of lis) {
        const e = shellOf(li, { edit: true });
        e.append(...li.childNodes);
        node.append(e);
      }
      return {
        kind: tag, flavor: 'html', node, editables: () => [...node.children],
        serialize: () => `${indent}<${tag}${htmlAttrs(node)}>${[...node.children].map(li => `${gap}<li${htmlAttrs(li)}>${trimHtmlBreak(htmlFromNodes(li))}</li>`).join('')}${endGap}</${tag}>`,
      };
    }
    return null;
  },
};

const trimHtmlBreak = s => s.replace(/(<br>)+$/, '');

function sourceLabel(src) {
  const s = src.trim();
  if (/^\{%-?\s*include\s+([\w./-]+)/.test(s)) return `Embedded: ${s.match(/^\{%-?\s*include\s+([\w./-]+)/)[1].replace(/\.html$/, '')}`;
  if (/^\{%/.test(s)) return 'Site code (Liquid)';
  if (/^<(iframe|video)/i.test(s)) return 'Embedded video';
  if (/^<img/i.test(s)) return 'Image (HTML)';
  if (/^<(figure)/i.test(s)) return 'Figure (HTML)';
  if (/^</.test(s)) return 'HTML';
  if (/^\|/.test(s)) return 'Table';
  if (/^(```|~~~)/.test(s)) return 'Code';
  if (/^>/.test(s)) return 'Quote';
  return 'Markdown';
}

/** Build the visual form of a block, if it round-trips exactly; otherwise null. */
function visualFor(src) {
  const order = src.trim().startsWith('<') ? ['htmlBlock'] : ['mdHeading', 'mdImage', 'mdList', 'mdPara'];
  for (const k of order) {
    let b = null;
    try { b = KINDS[k](src); } catch { b = null; }
    if (b && b.serialize() === src) return b;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Caret helpers
// ---------------------------------------------------------------------------

function caretAtStart(node) {
  const sel = getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return false;
  const r = document.createRange();
  r.selectNodeContents(node);
  r.setEnd(sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset);
  return r.toString() === '' && !r.cloneContents().querySelector?.('img,.be-chip');
}

function placeCaret(node, atEnd = false) {
  node.focus();
  const r = document.createRange();
  r.selectNodeContents(node);
  r.collapse(!atEnd);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
}

/** Cut everything after the caret out of node, as a fragment. */
function extractAfterCaret(node) {
  const sel = getSelection();
  const r = sel.getRangeAt(0).cloneRange();
  r.deleteContents();
  const tail = document.createRange();
  tail.setStart(r.endContainer, r.endOffset);
  tail.setEnd(node, node.childNodes.length);
  return tail.extractContents();
}

const isEmptyEditable = n => !n.textContent.trim() && !n.querySelector('.be-chip,img');

// ---------------------------------------------------------------------------
// Modules: site code shown as forms (galleries, videos, images with captions,
// 360° views). Editing one changes only the value you edit; everything else in
// its text stays exactly as written.
// ---------------------------------------------------------------------------

/** Replace capture group 1 of re (which needs the d flag) with value. null if no match. */
function replaceGroup(text, re, value) {
  const m = re.exec(text);
  if (!m || !m.indices || !m.indices[1]) return null;
  const [s, e] = m.indices[1];
  return text.slice(0, s) + value + text.slice(e);
}
const groupIn = (text, re) => { const m = re.exec(text); return m ? m[1] : null; };
const attrEsc = v => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const LIQ_PREFIX = /^(?:\{\{[^}]*\}\}\s*)*/;   // {{ site.url }}{{ site.baseurl }} in front of a path

// {% include name a="b" c="d" %} on one line, every value in double quotes
const INCLUDE_RE = /^\s*\{%-?\s*include\s+([\w./-]+)([^%]*?)\s*-?%\}\s*$/;
const ATTR_RE = /([\w-]+)\s*=\s*"([^"]*)"/g;
function includeOf(src) {
  if (src.trim().includes('\n')) return null;
  const m = src.match(INCLUDE_RE);
  if (!m || m[2].replace(ATTR_RE, '').trim()) return null;
  const attrs = {};
  for (const a of m[2].matchAll(ATTR_RE)) attrs[a[1]] = a[2];
  return { name: m[1], attrs };
}
function setIncludeAttr(src, name, value) {
  const v = String(value).replace(/"/g, '&quot;');
  const r = replaceGroup(src, new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'd'), v);
  return r !== null ? r : src.replace(/(\s*-?%\})/, ` ${name}="${v}"$1`);
}
const removeIncludeAttr = (src, name) => src.replace(new RegExp(`\\s+${name}\\s*=\\s*"[^"]*"`), '');

const FIG = {
  src: /<img\b[^>]*?\ssrc\s*=\s*"([^"]*)"/di,
  alt: /<img\b[^>]*?\salt\s*=\s*"([^"]*)"/di,
  caption: /<figcaption[^>]*>([\s\S]*?)<\/figcaption>/di,
  width: /<figure\b[^>]*?\sstyle\s*=\s*"[^"]*?width\s*:\s*([^;"]*)/di,
  style: /<figure\b[^>]*?\sstyle\s*=\s*"([^"]*)"/di,
  cls: /<figure\b[^>]*?\sclass\s*=\s*"([^"]*)"/di,
};
const SKY_SRC = /<a-sky\b[^>]*?\ssrc\s*=\s*"([^"]*)"/di;

function figureOf(src) {
  const t = src.trim();
  if (!/^<figure\b/i.test(t) || !/<\/figure>$/i.test(t) || (t.match(/<img\b/gi) || []).length !== 1 || !FIG.src.test(t)) return false;
  const nodes = [...parseHtml(t).childNodes].filter(n => !(n.nodeType === 3 && !n.nodeValue.trim()));
  if (nodes.length !== 1 || nodes[0].nodeType !== 1 || nodes[0].tagName.toLowerCase() !== 'figure') return false;
  const kids = [...nodes[0].childNodes].filter(n => !(n.nodeType === 3 && !n.nodeValue.trim())).map(n => (n.nodeType === 1 ? n.tagName.toLowerCase() : '#'));
  return kids.join() === 'img' || kids.join() === 'img,figcaption';
}
const panoOf = src => /vr_single/.test(src) && (src.match(/<a-sky\b/gi) || []).length === 1 && SKY_SRC.test(src);

function parseVideo(input) {
  const s = input.trim();
  let m;
  if ((m = s.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/))([\w-]{6,})/))) return { provider: 'youtube', id: m[1] };
  if ((m = s.match(/vimeo\.com\/(?:video\/)?(\d+)/))) return { provider: 'vimeo', id: m[1] };
  if ((m = s.match(/drive\.google\.com\/file\/d\/([\w-]+)/))) return { provider: 'google-drive', id: m[1] };
  return null;
}

const FIGURE_TEMPLATE = p => `<figure class="align-center" style="width:100%;">\n  <img src="${attrEsc(p)}" alt="">\n  <figcaption></figcaption>\n</figure>`;
const PANO_TEMPLATE = p => `<div class="vr_single">
  <a-scene loading-screen="dotsColor: white; backgroundColor: #008055;" embedded style="margin:0px; padding:0px;" vr-mode-ui="enabled: false">
    <a-entity rotation="0 0 0" animation="property: rotation; to: 0 360 0; loop: true; dur: 500000; easing: linear">
      <a-sky radius="100" rotation="0 -90 0" src="${attrEsc(p)}"></a-sky>
    </a-entity>
  </a-scene>
  <div class="vr_overlay"><img src="/assets/img/360/360_icon.png" alt=""></div>
</div>
<figcaption></figcaption>`;

const modHead = (icon, title, sub) => el('div', { class: 'be-mod__head' },
  el('span', { class: 'be-mod__icon', 'aria-hidden': 'true' }, icon), el('strong', {}, title), sub ? el('small', {}, sub) : null);
const miniBtn = (text, title, disabled, fn, cls = '') => el('button', { type: 'button', class: `be-mini ${cls}`.trim(), title, 'aria-label': title, disabled, onclick: fn }, text);
const field = (labelText, input, hint) => el('label', { class: 'be-field' }, el('span', {}, labelText), input, hint ? el('small', {}, hint) : null);

function galleryUi(b, ctx) {
  const node = el('div', { class: 'be-mod be-mod--gallery' });
  const names = { gallery: 'Gallery', gallery_captions: 'Gallery with captions', flexgallery: 'Picture row' };
  const draw = () => {
    const inc = includeOf(b.src);
    const id = inc.attrs.id || 'gallery';
    const flex = inc.name === 'flexgallery';
    const list = () => (Array.isArray(ctx.fm.get(id)) ? ctx.fm.get(id) : []);
    const items = list();
    const save = (arr, redraw = true) => { ctx.fm.set(id, arr); if (redraw) draw(); };
    const newItem = p => (flex ? { aspect: '1.5', url: p, image_path: p, alt: '', title: '' } : { url: p, image_path: p, alt: '', title: '' });

    const tiles = items.map((it, i) => {
      const p = it.image_path || it.url || '';
      const img = el('div', { class: 'be-gal__img', title: p });
      if (p) img.style.backgroundImage = `url("${ctx.imageUrl(p)}")`;
      const cap = el('textarea', { rows: '2', placeholder: 'Caption' });
      cap.value = it.title ?? '';
      cap.addEventListener('input', () => {
        const arr = list(); const x = arr[i];
        if (!x.alt || x.alt === x.title) x.alt = cap.value;
        x.title = cap.value; save(arr, false);
      });
      const parts = [img, cap];
      if (flex) {
        const w = el('input', { type: 'number', min: '0.3', step: '0.1', value: it.aspect ?? '1.5' });
        w.addEventListener('input', () => { const arr = list(); arr[i].aspect = w.value; save(arr, false); });
        parts.push(el('label', { class: 'be-gal__w', title: 'A bigger number makes this picture wider in the row (use its width ÷ height).' }, 'Width share', w));
      }
      parts.push(el('div', { class: 'be-gal__btns' },
        miniBtn('←', 'Move left', i === 0, () => save(moveItem(list(), i, i - 1))),
        miniBtn('→', 'Move right', i === items.length - 1, () => save(moveItem(list(), i, i + 1))),
        miniBtn('Change', 'Change this picture', false, () => ctx.pickImage(p, np => { const arr = list(); const x = arr[i]; if (!x.url || x.url === x.image_path) x.url = np; x.image_path = np; save(arr); }), 'be-mini--text'),
        miniBtn('✕', 'Remove this picture', false, () => { if (confirm('Remove this picture from the gallery?')) save(list().filter((_, j) => j !== i)); }, 'be-mini--del')));
      return el('div', { class: 'be-gal__tile' }, ...parts);
    });
    const add = el('button', { type: 'button', class: 'be-gal__add', onclick: () => ctx.pickImage('', p => save([...list(), newItem(p)])) }, el('span', {}, '+'), 'Add a picture');

    const caption = el('input', { type: 'text', value: inc.attrs.caption ?? '', placeholder: 'Caption under the whole gallery (optional)' });
    caption.addEventListener('input', () => ctx.setSrc(b, setIncludeAttr(b.src, 'caption', caption.value)));
    const rows = [field('Gallery caption', caption)];
    if (inc.name === 'gallery') {
      const sel = el('select', {}, ...[['', 'Automatic (2 or 3 per row)'], ['full', 'One per row'], ['half', 'Two per row'], ['third', 'Three per row']].map(([v, t]) => el('option', { value: v }, t)));
      sel.value = inc.attrs.layout ?? '';
      if (sel.value !== (inc.attrs.layout ?? '')) { sel.append(el('option', { value: inc.attrs.layout }, inc.attrs.layout)); sel.value = inc.attrs.layout; }
      sel.addEventListener('change', () => ctx.setSrc(b, sel.value ? setIncludeAttr(b.src, 'layout', sel.value) : removeIncludeAttr(b.src, 'layout')));
      rows.push(field('Layout', sel));
    }
    node.replaceChildren(
      modHead('▦', names[inc.name] || 'Gallery', `${items.length} picture${items.length === 1 ? '' : 's'}`),
      el('div', { class: 'be-gal' }, ...tiles, add),
      el('div', { class: 'be-mod__fields' }, ...rows));
  };
  draw();
  return node;
}

/** A video include, optionally with a <figcaption> line under it. */
function videoOf(src) {
  const [first, ...rest] = src.replace(/^\n+|\s+$/g, '').split('\n');
  const inc = includeOf(first);
  if (inc?.name !== 'video') return null;
  const tail = rest.join('\n').trim();
  return !tail || /^<figcaption[^>]*>[\s\S]*<\/figcaption>$/i.test(tail) ? inc : null;
}
function videoUi(b, ctx) {
  const inc = videoOf(b.src);
  const prov = el('select', {}, ...[['youtube', 'YouTube'], ['vimeo', 'Vimeo'], ['google-drive', 'Google Drive']].map(([v, t]) => el('option', { value: v }, t)));
  prov.value = inc.attrs.provider || 'youtube';
  const link = el('input', { type: 'text', value: inc.attrs.id || '', placeholder: 'Paste the video link, e.g. https://youtu.be/…' });
  const thumb = el('div', { class: 'be-vid__thumb' });
  const showThumb = () => {
    const a = videoOf(b.src)?.attrs || {};
    const yt = a.provider === 'youtube' && a.id;
    thumb.style.backgroundImage = yt ? `url("https://i.ytimg.com/vi/${encodeURIComponent(a.id)}/hqdefault.jpg")` : '';
    thumb.textContent = yt ? '' : a.id ? '▶' : 'No video yet';
  };
  link.addEventListener('input', () => {
    const v = parseVideo(link.value);
    let s = b.src;
    if (v) { s = setIncludeAttr(setIncludeAttr(s, 'provider', v.provider), 'id', v.id); prov.value = v.provider; link.value = v.id; }
    else s = setIncludeAttr(s, 'id', link.value.trim());
    ctx.setSrc(b, s); showThumb();
  });
  prov.addEventListener('change', () => { ctx.setSrc(b, setIncludeAttr(b.src, 'provider', prov.value)); showThumb(); });
  showThumb();
  return el('div', { class: 'be-mod be-mod--video' },
    modHead('▶', 'Video', 'Plays on the page'),
    el('div', { class: 'be-mod__row' }, thumb,
      el('div', { class: 'be-mod__fields' }, field('Video link or ID', link, 'A YouTube, Vimeo or Google Drive link works.'), field('Hosted on', prov),
        captionField(b, ctx, (s, v) => (v ? `${s.replace(/\s+$/, '')}\n<figcaption>${v}</figcaption>` : s)))));
}

/** Image path fields keep the {{ site… }} part in front of the path. */
function pathParts(v) { const pre = (v || '').match(LIQ_PREFIX)[0]; return { pre, path: (v || '').slice(pre.length) }; }

function captionField(b, ctx, makeCaption) {
  const cap = el('textarea', { rows: '2', placeholder: 'Caption (optional). HTML links work.' });
  cap.value = groupIn(b.src, FIG.caption) ?? '';
  cap.addEventListener('input', () => {
    const r = replaceGroup(b.src, FIG.caption, cap.value);
    ctx.setSrc(b, r !== null ? r : makeCaption(b.src, cap.value));
  });
  return field('Caption', cap);
}

function figureUi(b, ctx) {
  const node = el('div', { class: 'be-mod be-mod--figure' });
  const img = el('img', { alt: '' });
  const showImg = () => { img.src = ctx.imageUrl(pathParts(groupIn(b.src, FIG.src)).path); };
  const change = el('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: () => {
    const { pre, path } = pathParts(groupIn(b.src, FIG.src));
    ctx.pickImage(path, p => { ctx.setSrc(b, replaceGroup(b.src, FIG.src, pre + attrEsc(p))); showImg(); pathNote.textContent = p; });
  } }, 'Change image…');
  const pathNote = el('small', { class: 'be-mod__path' }, pathParts(groupIn(b.src, FIG.src)).path);

  const alt = el('input', { type: 'text', value: groupIn(b.src, FIG.alt) ?? '', placeholder: 'What the image shows (for screen readers)' });
  alt.addEventListener('input', () => {
    const r = replaceGroup(b.src, FIG.alt, attrEsc(alt.value));
    ctx.setSrc(b, r !== null ? r : b.src.replace(/(<img\b[^>]*?\ssrc\s*=\s*"[^"]*")/i, `$1 alt="${attrEsc(alt.value)}"`));
  });

  const widths = ['100%', '75%', '50%', '33%'];
  const curW = (groupIn(b.src, FIG.width) || '').trim();
  const width = el('select', {}, el('option', { value: '' }, 'Natural size'), ...widths.map(w => el('option', { value: w }, w === '100%' ? 'Full width' : `${w} of the width`)));
  if (curW && !widths.includes(curW)) width.append(el('option', { value: curW }, curW));
  width.value = curW;
  width.addEventListener('change', () => {
    const v = width.value;
    let s = b.src;
    if (FIG.width.test(s)) s = v ? replaceGroup(s, FIG.width, v) : s.replace(/width\s*:\s*[^;"]*;?\s*/i, '');
    else if (v && FIG.style.test(s)) s = replaceGroup(s, FIG.style, `width:${v}; ${groupIn(s, FIG.style)}`.trim());
    else if (v) s = s.replace(/<figure\b/i, `<figure style="width:${v};"`);
    ctx.setSrc(b, s);
  });

  const curCls = groupIn(b.src, FIG.cls) ?? '';
  const align = el('select', {}, ...[['align-center', 'Centred'], ['align-left', 'Left, text wraps around'], ['align-right', 'Right, text wraps around']].map(([v, t]) => el('option', { value: v }, t)));
  align.value = (curCls.match(/\balign-(center|left|right)\b/) || ['align-center'])[0];
  align.addEventListener('change', () => {
    const c = groupIn(b.src, FIG.cls);
    let s;
    if (c === null) s = b.src.replace(/<figure\b/i, `<figure class="${align.value}"`);
    else s = replaceGroup(b.src, FIG.cls, /\balign-(center|left|right)\b/.test(c) ? c.replace(/\balign-(center|left|right)\b/, align.value) : `${align.value} ${c}`.trim());
    ctx.setSrc(b, s);
  });

  showImg();
  node.append(modHead('🖼', 'Image with caption', null),
    el('div', { class: 'be-mod__row' },
      el('div', { class: 'be-mod__pic' }, img, change, pathNote),
      el('div', { class: 'be-mod__fields' },
        captionField(b, ctx, (s, v) => s.replace(/\s*<\/figure>\s*$/i, m => `\n  <figcaption>${v}</figcaption>${m.startsWith('\n') ? m : '\n' + m.trimStart()}`)),
        field('Description', alt),
        el('div', { class: 'be-mod__pair' }, field('Size', width), field('Position', align)))));
  return node;
}

function panoUi(b, ctx) {
  const thumb = el('div', { class: 'be-pano__thumb' });
  const show = () => { thumb.style.backgroundImage = `url("${ctx.imageUrl(pathParts(groupIn(b.src, SKY_SRC)).path)}")`; };
  const pathNote = el('small', { class: 'be-mod__path' }, pathParts(groupIn(b.src, SKY_SRC)).path);
  const change = el('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: () => {
    const { pre, path } = pathParts(groupIn(b.src, SKY_SRC));
    ctx.pickImage(path, p => { ctx.setSrc(b, replaceGroup(b.src, SKY_SRC, pre + attrEsc(p))); show(); pathNote.textContent = p; });
  } }, 'Change 360° image…');
  show();
  return el('div', { class: 'be-mod be-mod--pano' },
    modHead('◎', '360° view', 'Turns slowly; visitors can drag to look around'),
    thumb,
    el('div', { class: 'be-mod__row be-mod__row--tight' }, change, pathNote),
    el('div', { class: 'be-mod__fields' }, captionField(b, ctx, (s, v) => `${s.replace(/\s+$/, '')}\n<figcaption>${v}</figcaption>`)),
    el('p', { class: 'be-mod__hint' }, 'Use an equirectangular image (twice as wide as it is high).'));
}

const SPACE_RE = /^\s*(?:<br\s*\/?>\s*)+$/i;
function spaceUi(b, ctx) {
  const n = (b.src.match(/<br/gi) || []).length;
  const sel = el('select', {}, ...[1, 2, 3, 4, 5, 6].map(k => el('option', { value: String(k) }, `${k} line${k === 1 ? '' : 's'}`)));
  if (n > 6) sel.append(el('option', { value: String(n) }, `${n} lines`));
  sel.value = String(n);
  sel.addEventListener('change', () => ctx.setSrc(b, Array(+sel.value).fill('<br>').join('\n')));
  return el('div', { class: 'be-mod be-mod--small' }, modHead('↕', 'Space', 'Empty lines between parts'), field('Height', sel));
}

const DIVIDER_RE = /^\s*<hr\b[^>]*>\s*$/i;
function dividerUi(b) {
  const style = /lightgrey/i.test(b.src) ? 'Thin grey line' : /#fcd5ce/i.test(b.src) ? 'Thin pink line' : /light-horizontal-rule/.test(b.src) ? 'Light line' : 'Line';
  return el('div', { class: 'be-mod be-mod--small be-mod--divider' }, modHead('—', 'Divider', style), el('hr'));
}

// <a href="…" class="btn btn--primary">Label</a> on a line of its own
const BUTTON_RE = /^\s*<a\b(?=[^>]*\sclass\s*=\s*"btn\b)[^>]*>([^<]*)<\/a>\s*$/i;
const BTN = { href: /<a\b[^>]*?\shref\s*=\s*"([^"]*)"/di, label: /<a\b[^>]*>([^<]*)<\/a>/di };
const BUTTON_TEMPLATE = '<a href="" class="btn btn--primary">Button text</a>';
function buttonUi(b, ctx) {
  const label = el('input', { type: 'text', value: groupIn(b.src, BTN.label) ?? '', placeholder: 'e.g. Visit the website' });
  label.addEventListener('input', () => ctx.setSrc(b, replaceGroup(b.src, BTN.label, label.value.replace(/</g, '&lt;')) ?? b.src));
  const link = el('input', { type: 'text', value: groupIn(b.src, BTN.href) ?? '', placeholder: 'https://… or /projects/…' });
  link.addEventListener('input', () => ctx.setSrc(b, replaceGroup(b.src, BTN.href, attrEsc(link.value.trim())) ?? b.src));
  return el('div', { class: 'be-mod be-mod--small' }, modHead('⬚', 'Button', 'A green button that links somewhere'),
    el('div', { class: 'be-mod__pair' }, field('Text on the button', label), field('Link', link, 'Another site, or a page here such as /projects/dragonfly')));
}

const MODULES = [
  { kind: 'button', test: s => BUTTON_RE.test(s), ui: buttonUi },
  { kind: 'space', test: s => SPACE_RE.test(s), ui: spaceUi },
  { kind: 'divider', test: s => DIVIDER_RE.test(s), ui: dividerUi },
  { kind: 'gallery', test: s => ['gallery', 'gallery_captions', 'flexgallery'].includes(includeOf(s)?.name), ui: galleryUi },
  { kind: 'video', test: s => !!videoOf(s), ui: videoUi },
  { kind: 'figure', test: s => figureOf(s), ui: figureUi },
  { kind: 'pano', test: s => panoOf(s), ui: panoUi },
];
function moduleFor(src) {
  for (const m of MODULES) { try { if (m.test(src)) return m; } catch { /* not this one */ } }
  return null;
}

// ---------------------------------------------------------------------------
// The editor
//
// The page is shown as sections. A section starts at a heading (## in Markdown,
// <h2> in HTML) and runs to the next one; the text before the first heading is
// the top of the page. Sections open and close, and move as a whole (drag ⠿).
// Inside a section, each part (paragraph, list, image, gallery…) can be dragged too.
// ---------------------------------------------------------------------------

/** Put parent's children in this order, moving only the nodes that are out of place. */
function syncChildren(parent, wanted) {
  wanted.forEach((node, i) => { if (parent.children[i] !== node) parent.insertBefore(node, parent.children[i] || null); });
  while (parent.children.length > wanted.length) parent.lastElementChild.remove();
}

export function createBodyEditor({ value, label, onChange, pickImage, imageUrl, frontMatter }) {
  let mode = localStorage.getItem('studio.bodyMode') === 'source' ? 'source' : 'visual';
  let doc = null;          // { blocks: [{before, src, ui, mod, wrap}], trail, flavor }
  let current = null;      // the focused editable element
  let text = value ?? '';
  const fm = frontMatter || { get: () => undefined, set: () => {}, has: () => false };
  const ctx = { pickImage, imageUrl, fm, setSrc: (b, s) => { b.src = s; emit(); } };

  const root = el('div', { class: 'be' });
  const tabVisual = el('button', { type: 'button', class: 'be-tab', onclick: () => setMode('visual') }, 'Visual');
  const tabSource = el('button', { type: 'button', class: 'be-tab', onclick: () => setMode('source') }, 'Source (Markdown / HTML)');
  const head = el('div', { class: 'be-head' }, el('span', { class: 'be-tabs' }, tabVisual, tabSource));

  // Toolbar
  const typeSel = el('select', { class: 'be-type', title: 'Paragraph style', 'aria-label': 'Paragraph style' },
    el('option', { value: 'p' }, 'Paragraph'),
    el('option', { value: 'h2' }, 'Section heading'),
    el('option', { value: 'h3' }, 'Subheading'),
    el('option', { value: 'h4' }, 'Small heading'),
    el('option', { value: 'ul' }, '• Bulleted list'),
    el('option', { value: 'ol' }, '1. Numbered list'));
  const tbtn = (txt, title, fn, cls = '') => el('button', { type: 'button', class: `be-tbtn ${cls}`, title, 'aria-label': title, onmousedown: e => e.preventDefault(), onclick: fn }, txt);
  const toolbar = el('div', { class: 'be-toolbar' },
    typeSel,
    el('span', { class: 'be-sep' }),
    tbtn('B', 'Bold (Ctrl+B)', () => format('bold'), 'is-b'),
    tbtn('I', 'Italic (Ctrl+I)', () => format('italic'), 'is-i'),
    tbtn('Link', 'Add or change a link (Ctrl+K)', () => linkCmd()),
    el('span', { class: 'be-grow' }),
    tbtn('Collapse all', 'Close every section', () => setAllOpen(false), 'is-text'),
    tbtn('Expand all', 'Open every section', () => setAllOpen(true), 'is-text'),
  );
  typeSel.addEventListener('mousedown', () => { typeSel.dataset.keep = '1'; });
  typeSel.onchange = () => { changeType(typeSel.value); typeSel.dataset.keep = ''; };

  const area = el('div', { class: 'be-area' });
  const addBar = el('div', { class: 'be-add' },
    el('button', { type: 'button', class: 'btn btn--small', onclick: () => addSection() }, '+ New section'),
    el('small', {}, 'A section starts with a heading. Drag sections by ⠿ to change their order.'));
  const source = el('textarea', { class: 'is-body be-source', spellcheck: 'true' });
  const sourceHint = el('p', { class: 'field__desc' }, 'Markdown: **bold**, *italic*, [link text](https://…), ## Section heading, a blank line between paragraphs. HTML works too.');
  const visualNote = el('p', { class: 'field__desc be-note' });
  root.append(head, toolbar, visualNote, area, addBar, sourceHint, source);

  source.addEventListener('input', () => { text = source.value; onChange(text); });

  // ---- sections ----
  const introKey = { intro: true };
  let secUi = new WeakMap();
  sortable(area, {
    item: '.be-sec', handle: '.be-sec__drag',
    canDrop: to => !(sectionsOf()[0]?.key === introKey && to === 0), // the top of the page stays first
    onMove: (from, to) => moveSection(from, to),
  });

  function isSectionHead(b) {
    if (b.ui) return b.ui.kind === 'heading' && b.ui.level === 2;
    return /^\s*(##(?!#)\s|<h2[\s>])/i.test(b.src);
  }
  function headText(b) {
    const t = b.ui ? b.ui.node.textContent : b.src.replace(/<[^>]+>/g, '').replace(/^\s*##\s*/, '').split('\n')[0];
    return t.trim() || 'Untitled section';
  }
  function sectionsOf() {
    const out = [];
    let cur = null;
    for (const b of doc.blocks) {
      if (isSectionHead(b)) { cur = { key: b, blocks: [b] }; out.push(cur); }
      else { if (!cur) { cur = { key: introKey, blocks: [] }; out.push(cur); } cur.blocks.push(b); }
    }
    return out;
  }

  function sectionUi(key) {
    let s = secUi.get(key);
    if (s) return s;
    const isIntro = key === introKey;
    const box = el('section', { class: `be-sec${isIntro ? ' be-sec--intro' : ''}` });
    const labelEl = el('span', { class: 'be-sec__label' });
    const info = el('small', { class: 'be-sec__info' });
    const toggle = el('button', { type: 'button', class: 'be-sec__toggle', 'aria-expanded': 'true', onclick: () => setOpen(key, box.classList.contains('is-closed')) },
      el('span', { class: 'be-sec__caret', 'aria-hidden': 'true' }, '▾'), labelEl, info);
    const del = isIntro ? null : miniBtn('✕', 'Delete this section', false, () => deleteSection(key), 'be-mini--del');
    const grip = isIntro ? null : el('span', { class: 'be-sec__drag', title: 'Drag to move this section', 'aria-hidden': 'true' }, '⠿');
    const body = el('div', { class: 'be-sec__body' });
    const add = addMenu(() => lastIndexOf(key), isIntro ? '+ Add at the top' : '+ Add to this section');
    box.append(el('div', { class: 'be-sec__head' }, grip, toggle, el('span', { class: 'be-sec__tools' }, del)), body);
    sortable(body, {
      item: '.be-block', handle: '.be-block__drag',
      canDrop: to => isIntro || to > 0, // the heading stays first
      onMove: (from, to) => {
        const sec = sectionsOf().find(x => x.key === key);
        if (!sec) return;
        reorder(moveItem(doc.blocks, doc.blocks.indexOf(sec.blocks[from]), doc.blocks.indexOf(sec.blocks[to])));
      },
    });
    s = { box, labelEl, info, toggle, body, add };
    secUi.set(key, s);
    return s;
  }

  function setOpen(key, open) {
    const s = secUi.get(key);
    if (!s) return;
    s.box.classList.toggle('is-closed', !open);
    s.toggle.setAttribute('aria-expanded', String(open));
  }
  function setAllOpen(open) { for (const sec of sectionsOf()) setOpen(sec.key, open); }
  function lastIndexOf(key) {
    const sec = sectionsOf().find(x => x.key === key);
    return sec ? doc.blocks.indexOf(sec.blocks[sec.blocks.length - 1]) : doc.blocks.length - 1;
  }

  function layout() {
    if (!doc) return;
    const secs = sectionsOf();
    syncChildren(area, secs.map(sec => sectionUi(sec.key).box));
    secs.forEach(sec => {
      const s = sectionUi(sec.key);
      s.labelEl.textContent = sec.key === introKey ? 'Top of the page' : headText(sec.key);
      const parts = sec.blocks.length - (sec.key === introKey ? 0 : 1);
      s.info.textContent = `${parts} part${parts === 1 ? '' : 's'}`;
      syncChildren(s.body, [...sec.blocks.map(b => b.wrap), s.add]);
    });
  }

  function moveSection(from, to) {
    const secs = sectionsOf();
    const fixedTop = secs[0]?.key === introKey ? 1 : 0;
    if (from < fixedTop || to < fixedTop || to >= secs.length || from === to) return;
    reorder(moveItem(secs, from, to).flatMap(x => x.blocks));
  }
  function deleteSection(key) {
    const sec = sectionsOf().find(x => x.key === key);
    if (!sec || !confirm(`Delete the section "${headText(key)}" and everything in it?`)) return;
    const gone = new Set(sec.blocks);
    gone.forEach(b => b.wrap.remove());
    const flat = doc.blocks.filter(b => !gone.has(b));
    if (!flat.length) { const nb = { before: doc.blocks[0].before, src: '' }; renderBlock(nb); flat.push(nb); }
    reorder(flat);
  }
  function addSection() {
    const nb = placeBlock({ src: newBlockSrc('h2', doc.flavor || 'md', 'New section') }, doc.blocks.length);
    placeBlock({ src: '' }, doc.blocks.length);
    emit();
    const ed = nb.ui?.editables()[0];
    if (ed) {
      nb.wrap.scrollIntoView({ block: 'center', behavior: 'smooth' });
      ed.focus();
      const r = document.createRange(); r.selectNodeContents(ed);
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    }
  }

  /** Put the blocks in a new order. Text between parts moves with them; a moved part always gets a blank line before it. */
  function reorder(flat) {
    const oldFirst = doc.blocks[0];
    const prevOf = new Map(doc.blocks.map((b, i) => [b, doc.blocks[i - 1] || null]));
    if (flat[0] && flat[0] !== oldFirst) { const lead = oldFirst.before; oldFirst.before = flat[0].before; flat[0].before = lead; }
    flat.forEach((b, i) => { if (i > 0 && prevOf.get(b) !== flat[i - 1] && !/\n[ \t]*\n/.test(b.before)) b.before = '\n\n'; });
    doc.blocks = flat;
    emit();
  }

  function addMenu(getIndex, labelText) {
    const menu = el('div', { class: 'be-addmenu', hidden: true });
    const kinds = [['p', '¶ Text'], ['h3', 'Subheading'], ['ul', '• List'], ['figure', '🖼 Image with caption'], ['gallery', '▦ Gallery'], ['video', '▶ Video'], ['pano', '◎ 360° view'], ['button', '⬚ Button'], ['divider', '— Divider'], ['space', '↕ Space'], ['source', '</> HTML / code']];
    for (const [k, t] of kinds) menu.append(el('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: () => { menu.hidden = true; insertBlock(k, getIndex()); } }, t));
    const btn = el('button', { type: 'button', class: 'be-addbtn', onclick: () => { menu.hidden = !menu.hidden; } }, labelText);
    return el('div', { class: 'be-addrow' }, btn, menu);
  }

  function emit() {
    const kept = doc.blocks.filter(b => b.src !== '' || doc.blocks.length === 1);
    text = kept.map((b, i) => (i === 0 ? doc.blocks[0].before : b.before) + b.src).join('') + doc.trail;
    layout();
    onChange(text);
  }

  function setMode(m) {
    mode = m;
    localStorage.setItem('studio.bodyMode', m);
    tabVisual.classList.toggle('is-on', m === 'visual');
    tabSource.classList.toggle('is-on', m === 'source');
    const vis = m === 'visual';
    toolbar.hidden = area.hidden = addBar.hidden = visualNote.hidden = !vis;
    source.hidden = sourceHint.hidden = vis;
    if (vis) build(); else source.value = text;
  }

  function build() {
    const parsed = splitBlocks(text);
    doc = { blocks: parsed.blocks.map(b => ({ ...b })), trail: parsed.trail };
    if (!doc.blocks.length) doc.blocks.push({ before: '', src: '' });
    area.replaceChildren();
    secUi = new WeakMap();
    for (const b of doc.blocks) renderBlock(b);
    const flavorHtml = doc.blocks.filter(b => b.ui?.flavor === 'html').length > doc.blocks.filter(b => b.ui?.flavor === 'md').length;
    doc.flavor = flavorHtml ? 'html' : 'md';
    layout();
    const code = doc.blocks.filter(b => !b.ui && !b.mod).length;
    visualNote.textContent = code
      ? `${code} part${code === 1 ? ' is' : 's are'} shown as code (layouts or site code the visual editor doesn't know). They're kept exactly as written.`
      : '';
    visualNote.hidden = !code || mode !== 'visual';
  }

  /** (Re)draw one block: a visual form, a module form, or a code box. */
  function renderBlock(b, { forceSource = false } = {}) {
    const ui = forceSource || (b.src === '' && b.forceSource) ? null : (b.src === '' ? KINDS.mdPara('') : visualFor(b.src));
    const mod = !ui && !forceSource && !(b.src === '' && b.forceSource) ? moduleFor(b.src) : null;
    b.ui = ui; b.mod = mod;
    const wrap = b.wrap || el('div', { class: 'be-block' });
    b.wrap = wrap;
    wrap.replaceChildren();
    wrap.className = `be-block${ui ? '' : mod ? ' be-block--mod' : ' be-block--code'}${isSectionHead(b) ? ' be-block--head' : ''}`;
    const canShowForm = !ui && !mod && (visualFor(b.src) || moduleFor(b.src));
    const tools = el('div', { class: 'be-block__tools' },
      ui || mod ? miniBtn('</>', 'Edit this part as code', false, () => renderBlock(b, { forceSource: true })) : null,
      canShowForm ? miniBtn('Aa', 'Edit this part visually', false, () => renderBlock(b)) : null,
      miniBtn('✕', 'Delete this part', false, () => remove(b), 'be-mini--del'));
    const grip = isSectionHead(b) ? null : el('span', { class: 'be-block__drag', title: 'Drag to move', 'aria-hidden': 'true' }, '⠿');
    if (mod) { wrap.append(...[grip, mod.ui(b, ctx), tools].filter(Boolean)); return; }
    if (!ui) {
      const ta = el('textarea', { class: 'be-code', spellcheck: 'false', rows: Math.min(14, b.src.split('\n').length + 1) });
      ta.value = b.src;
      ta.addEventListener('input', () => { b.src = ta.value; emit(); });
      ta.addEventListener('focus', () => { current = null; syncToolbar(); });
      wrap.append(...[grip, el('div', { class: 'be-code__label' }, sourceLabel(b.src)), ta, tools].filter(Boolean));
      return;
    }
    if (ui.kind === 'image') {
      const img = el('img', { alt: '', src: imageUrl(ui.st.url) });
      const alt = el('input', { type: 'text', value: ui.st.alt, placeholder: 'Describe the image (for screen readers)' });
      alt.addEventListener('input', () => { ui.st.alt = alt.value; b.src = ui.serialize(); emit(); });
      const change = el('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: () => pickImage(ui.st.url, p => { ui.st.url = p; img.src = imageUrl(p); b.src = ui.serialize(); emit(); }) }, 'Change image…');
      ui.node.replaceChildren(img, el('div', { class: 'be-image__side' }, el('label', {}, 'Image description'), alt, change, el('small', {}, ui.st.url)));
      wrap.append(...[grip, ui.node, tools].filter(Boolean));
      return;
    }
    wrap.append(...[grip, ui.node, tools].filter(Boolean));
    for (const ed of ui.editables()) wire(b, ed);
  }

  function wire(b, ed) {
    ed.addEventListener('focus', () => { current = ed; syncToolbar(); });
    ed.addEventListener('input', () => { b.src = b.ui.serialize(); emit(); });
    ed.addEventListener('paste', e => {
      e.preventDefault();
      const t = (e.clipboardData.getData('text/plain') || '').replace(/\r\n/g, '\n');
      const lines = t.split('\n');
      lines.forEach((line, i) => {
        if (i) document.execCommand('insertLineBreak');
        if (line) document.execCommand('insertText', false, line);
      });
    });
    ed.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); linkCmd(); return; }
      if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); document.execCommand('insertLineBreak'); return; }
      if (e.key === 'Enter') { e.preventDefault(); splitAtCaret(b, ed); return; }
      if (e.key === 'Backspace' && caretAtStart(ed) && getSelection().isCollapsed) {
        if (joinWithPrevious(b, ed)) e.preventDefault();
      }
    });
  }

  function syncToolbar() {
    const b = doc?.blocks.find(x => x.ui && current && x.ui.editables().includes(current));
    if (!b) { typeSel.disabled = true; return; }
    typeSel.disabled = false;
    if (typeSel.dataset.keep) return;
    const k = b.ui.kind;
    typeSel.value = k === 'heading' ? `h${Math.min(Math.max(b.ui.level, 2), 4)}` : k;
  }

  function format(cmd) {
    if (!current) return;
    document.execCommand('styleWithCSS', false, false);
    document.execCommand(cmd);
    current.dispatchEvent(new Event('input'));
  }

  function linkCmd() {
    if (!current) return;
    const sel = getSelection();
    const a = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest('a');
    const range = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    const url = prompt(a ? 'Link address (leave empty to remove the link):' : 'Link address (e.g. https://… or /projects/…):', a ? a.getAttribute('href') : 'https://');
    if (url === null) return;
    current.focus();
    if (range) { sel.removeAllRanges(); sel.addRange(range); }
    if (a) {
      if (!url.trim()) { const r = document.createRange(); r.selectNodeContents(a); sel.removeAllRanges(); sel.addRange(r); document.execCommand('unlink'); }
      else a.setAttribute('href', url.trim());
    } else if (url.trim() && url.trim() !== 'https://') {
      if (sel.isCollapsed) document.execCommand('insertHTML', false, `<a href="${url.trim().replace(/"/g, '&quot;')}">${url.trim().replace(/</g, '&lt;')}</a>`);
      else document.execCommand('createLink', false, url.trim());
    }
    current.dispatchEvent(new Event('input'));
  }

  // ---- blocks: create, move, delete, split, join, change type ----

  function newBlockSrc(kind, flavor, inner = '') {
    if (kind === 'image') return null;
    if (kind === 'source') return flavor === 'html' ? '<p></p>' : '';
    if (flavor === 'html') {
      if (kind === 'ul' || kind === 'ol') return `<${kind}>\n  <li>${inner}</li>\n</${kind}>`;
      return `<${kind}>${inner}</${kind}>`;
    }
    if (kind === 'ul') return `- ${inner}`;
    if (kind === 'ol') return `1. ${inner}`;
    if (/^h\d$/.test(kind)) return `${'#'.repeat(+kind[1])} ${inner}`;
    return inner;
  }

  function indexOf(b) { return doc.blocks.indexOf(b); }

  function placeBlock(nb, at) {
    // `before` texts belong to positions: the first block keeps the text's leading part.
    if (at === 0 && doc.blocks.length) { nb.before = doc.blocks[0].before; doc.blocks[0].before = '\n\n'; }
    else nb.before = '\n\n';
    doc.blocks.splice(at, 0, nb);
    renderBlock(nb);
    layout();
    return nb;
  }

  function reveal(nb) {
    const sec = sectionsOf().find(x => x.blocks.includes(nb));
    if (sec) setOpen(sec.key, true);
    nb.wrap.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function nextGalleryId() {
    for (let n = 1; ; n++) { const id = `gallery${n}`; if (!fm.has(id) && !text.includes(`id="${id}"`)) return id; }
  }

  function insertBlock(kind, afterIndex) {
    const cur = afterIndex ?? (doc.blocks.findIndex(b => b.ui && current && b.ui.editables().includes(current)));
    const at = (cur === -1 || cur === undefined ? doc.blocks.length - 1 : cur) + 1;
    const flavor = doc.flavor || 'md';
    if (kind === 'image' || kind === 'figure' || kind === 'pano') {
      pickImage('', p => {
        const src = kind === 'image' ? `![](${p})` : kind === 'figure' ? FIGURE_TEMPLATE(p) : PANO_TEMPLATE(p);
        const nb = placeBlock({ src }, at);
        emit(); reveal(nb);
        nb.wrap.querySelector('textarea, input')?.focus();
      });
      return;
    }
    if (kind === 'gallery') {
      const id = nextGalleryId();
      fm.set(id, []);
      const nb = placeBlock({ src: `{% include gallery id="${id}" caption="" %}` }, at);
      emit(); reveal(nb);
      nb.wrap.querySelector('.be-gal__add')?.click();
      return;
    }
    if (kind === 'button') {
      const nb = placeBlock({ src: BUTTON_TEMPLATE }, at);
      emit(); reveal(nb);
      const inp = nb.wrap.querySelector('input'); if (inp) { inp.focus(); inp.select(); }
      return;
    }
    if (kind === 'divider' || kind === 'space') {
      const nb = placeBlock({ src: kind === 'divider' ? '<hr style="height:1px;border-width:0;background-color:lightgrey">' : '<br>' }, at);
      emit(); reveal(nb);
      return;
    }
    if (kind === 'video') {
      const nb = placeBlock({ src: '{% include video id="" provider="youtube" %}' }, at);
      emit(); reveal(nb);
      nb.wrap.querySelector('input')?.focus();
      return;
    }
    if (kind === 'source') {
      const nb = placeBlock({ src: '', forceSource: true }, at);
      nb.src = ''; renderBlock(nb, { forceSource: true }); layout(); reveal(nb);
      nb.wrap.querySelector('textarea')?.focus();
      return;
    }
    // An empty Markdown paragraph is the "blank" block; it takes its real form when you type.
    const src = newBlockSrc(kind, flavor);
    const nb = placeBlock({ src }, at);
    if (!nb.ui) { nb.src = ''; renderBlock(nb); }
    emit(); reveal(nb);
    const ed = nb.ui?.editables()[0];
    if (ed) placeCaret(ed);
  }

  function remove(b) {
    if (b.src.trim() && !confirm('Delete this part of the page?')) return;
    if (doc.blocks.length === 1) { b.src = ''; renderBlock(b); emit(); return; }
    b.wrap.remove();
    reorder(doc.blocks.filter(x => x !== b));
  }

  function changeType(kind) {
    const b = doc.blocks.find(x => x.ui && current && x.ui.editables().includes(current));
    if (!b) return;
    const flavor = b.ui.flavor;
    const parts = b.ui.editables().map(e => flavor === 'html' ? trimHtmlBreak(htmlFromNodes(e)) : trimEndBreak(mdFromNodes(e)).replace(/\n/g, ' '));
    let src;
    if (kind === 'ul' || kind === 'ol') {
      src = flavor === 'html'
        ? `<${kind}>\n${parts.map(p => `  <li>${p}</li>`).join('\n')}\n</${kind}>`
        : parts.map((p, i) => (kind === 'ul' ? `- ${p}` : `${i + 1}. ${p}`)).join('\n');
    } else {
      src = flavor === 'html' ? `<${kind}>${parts.join(' ')}</${kind}>` : (kind === 'p' ? parts.join(' ') : `${'#'.repeat(+kind[1])} ${parts.join(' ')}`);
    }
    b.src = src;
    renderBlock(b);
    emit();
    const ed = b.ui?.editables()[0];
    if (ed) placeCaret(ed, true);
  }

  function splitAtCaret(b, ed) {
    const isList = b.ui.kind === 'ul' || b.ui.kind === 'ol';
    if (isList) {
      if (isEmptyEditable(ed)) {
        // Enter on an empty item ends the list.
        const items = b.ui.editables();
        if (items.length > 1) ed.remove();
        b.src = items.length > 1 ? b.ui.serialize() : '';
        if (items.length === 1) renderBlock(b);
        insertBlock('p', indexOf(b));
        return;
      }
      const tail = extractAfterCaret(ed);
      const li = ed.cloneNode(false);
      li.replaceChildren(tail);
      ed.after(li);
      wire(b, li);
      b.src = b.ui.serialize(); emit();
      placeCaret(li);
      return;
    }
    const tail = extractAfterCaret(ed);
    b.src = b.ui.serialize();
    const flavor = b.ui.flavor;
    const inner = el('div'); inner.append(tail);
    const tailText = flavor === 'html' ? trimHtmlBreak(htmlFromNodes(inner)) : trimEndBreak(mdFromNodes(inner));
    const nb = placeBlock({ src: newBlockSrc('p', flavor, tailText) }, indexOf(b) + 1);
    if (!nb.ui) { nb.src = tailText; renderBlock(nb); }
    emit();
    const ned = nb.ui?.editables()[0];
    if (ned) placeCaret(ned);
  }

  function joinWithPrevious(b, ed) {
    const isList = b.ui.kind === 'ul' || b.ui.kind === 'ol';
    if (isList) {
      const prevLi = ed.previousElementSibling;
      if (prevLi) {
        const frag = document.createDocumentFragment(); frag.append(...ed.childNodes);
        placeCaret(prevLi, true);
        prevLi.append(frag); ed.remove();
        b.src = b.ui.serialize(); emit();
        return true;
      }
    }
    const i = indexOf(b);
    const prev = doc.blocks[i - 1];
    const prevEd = prev?.ui?.editables().slice(-1)[0];
    if (prevEd && prev.ui.flavor === b.ui.flavor) {
      const frag = document.createDocumentFragment(); frag.append(...ed.childNodes);
      placeCaret(prevEd, true);
      prevEd.append(frag);
      if (isList && b.ui.editables().length > 1) { ed.remove(); b.src = b.ui.serialize(); }
      else { b.wrap.remove(); doc.blocks.splice(i, 1); }
      prev.src = prev.ui.serialize();
      emit();
      return true;
    }
    if (isEmptyEditable(ed) && doc.blocks.length > 1) { remove(b); if (prevEd) placeCaret(prevEd, true); return true; }
    return false;
  }

  root.addEventListener('focusout', () => setTimeout(() => { if (!root.contains(document.activeElement)) { current = null; syncToolbar(); } }, 0));
  setMode(mode);
  return root;
}

/** For tests: how a text splits into visual, module and code blocks, and whether it comes back unchanged. */
export function checkRoundTrip(text) {
  const { blocks, trail } = splitBlocks(text);
  let back = '', visual = 0, modules = 0, code = 0;
  const codeSamples = [];
  for (const b of blocks) {
    const ui = visualFor(b.src);
    if (ui) visual++;
    else if (moduleFor(b.src)) modules++;
    else { code++; if (codeSamples.length < 3) codeSamples.push(b.src.slice(0, 80)); }
    back += b.before + (ui ? ui.serialize() : b.src);
  }
  back += trail;
  return { same: back === text, visual, modules, code, codeSamples };
}
