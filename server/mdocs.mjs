const INLINE = /(\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\))/g;

function inline(src) {
  let out = '', last = 0; const spans = [];
  for (const m of src.matchAll(INLINE)) {
    out += src.slice(last, m.index);
    const [, , bold1, bold2, it1, it2, code, ltext, url] = m;
    const text = bold1 ?? bold2 ?? it1 ?? it2 ?? code ?? ltext;
    const start = out.length; out += text;
    spans.push({ start, end: out.length, style: bold1 || bold2 ? { bold: true } : it1 || it2 ? { italic: true } : code ? { weightedFontFamily: { fontFamily: 'Roboto Mono' } } : { link: { url } } });
    last = m.index + m[0].length;
  }
  return { text: out + src.slice(last), spans };
}

export function markdownToDocsRequests(markdown, index, tabId) {
  const loc = tabId ? { tabId } : {};
  const paras = [];
  for (const raw of String(markdown).replace(/\r\n?/g, '\n').split('\n')) {
    if (!raw.trim()) continue;
    const h = raw.match(/^(#{1,6})\s+(.*)$/);
    const li = raw.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (h) paras.push({ kind: 'h', level: h[1].length, ...inline(h[2]) });
    else if (li) paras.push({ kind: /\d/.test(li[2]) ? 'ol' : 'ul', depth: Math.min(Math.floor(li[1].replace(/\t/g, '  ').length / 2), 8), ...inline(li[3]) });
    else paras.push({ kind: 'p', ...inline(raw.trim()) });
  }
  if (!paras.length) return [];

  let text = '', at = index;
  for (const p of paras) {
    const tabs = p.kind === 'ul' || p.kind === 'ol' ? '\t'.repeat(p.depth) : '';
    p.start = at; p.textStart = at + tabs.length;
    text += tabs + p.text + '\n';
    at += tabs.length + p.text.length + 1;
    p.end = at;
  }
  const range = (s, e) => ({ startIndex: s, endIndex: e, ...loc });
  const reqs = [{ insertText: { location: { index, ...loc }, text } }];

  reqs.push({ deleteParagraphBullets: { range: range(index, at) } });
  reqs.push({ updateParagraphStyle: { range: range(index, at), paragraphStyle: { namedStyleType: 'NORMAL_TEXT' }, fields: 'namedStyleType' } });
  reqs.push({ updateTextStyle: { range: range(index, at - 1), textStyle: {}, fields: 'bold,italic,link,weightedFontFamily' } });
  for (const p of paras) {
    if (p.kind === 'h') reqs.push({ updateParagraphStyle: { range: range(p.start, p.end), paragraphStyle: { namedStyleType: `HEADING_${p.level}` }, fields: 'namedStyleType' } });
    for (const s of p.spans) reqs.push({ updateTextStyle: { range: range(p.textStart + s.start, p.textStart + s.end), textStyle: s.style, fields: Object.keys(s.style).join(',') } });
  }

  const runs = [];
  for (const p of paras) {
    const kind = p.kind === 'ul' || p.kind === 'ol' ? p.kind : null;
    const prev = runs[runs.length - 1];
    if (kind && prev && prev.kind === kind && prev.end === p.start) prev.end = p.end;
    else if (kind) runs.push({ kind, start: p.start, end: p.end });
  }
  for (const r of runs.reverse()) reqs.push({ createParagraphBullets: { range: range(r.start, r.end), bulletPreset: r.kind === 'ol' ? 'NUMBERED_DECIMAL_ALPHA_ROMAN' : 'BULLET_DISC_CIRCLE_SQUARE' } });
  return reqs;
}
