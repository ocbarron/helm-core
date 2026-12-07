(function (root) {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const b64 = o => btoa(unescape(encodeURIComponent(JSON.stringify(o))));
  const unb64 = s => JSON.parse(decodeURIComponent(escape(atob(s))));
  const safeHref = u => /^(https?:|mailto:)/i.test(String(u || '')) ? String(u) : '';

  function atom(node, label, block, opts) {
    const tag = block ? 'div' : 'span';
    let inner = esc(label);
    if (node.type === 'mediaSingle' || node.type === 'mediaGroup' || node.type === 'media') {
      const media = node.type === 'media' ? [node] : (node.content || []).filter(n => n.type === 'media');
      inner = media.map(m => {
        const a = (opts.attachments || []).find(x => x.filename === m.attrs?.alt);
        return a && /^image\//.test(a.mimeType || '')
          ? `<img src="/jira/attachment?id=${encodeURIComponent(a.id)}" alt="${esc(a.filename)}">`
          : `<span class="adf-file">📎 ${esc(m.attrs?.alt || 'Attachment')}</span>`;
      }).join('') || '📎 Attachment';
    }
    return `<${tag} class="adf-atom${block ? ' block' : ''}" contenteditable="false" data-adf="${b64(node)}">${inner}</${tag}>`;
  }

  function marks(text, ms = []) {
    let h = esc(text);
    for (const m of ms) {
      if (m.type === 'strong') h = `<strong>${h}</strong>`;
      else if (m.type === 'em') h = `<em>${h}</em>`;
      else if (m.type === 'code') h = `<code>${h}</code>`;
      else if (m.type === 'strike') h = `<s>${h}</s>`;
      else if (m.type === 'underline') h = `<u>${h}</u>`;
      else if (m.type === 'link' && safeHref(m.attrs?.href)) h = `<a href="${esc(m.attrs.href)}" target="_blank" rel="noopener">${h}</a>`;
    }
    return h;
  }

  function html(n, opts) {
    const kids = () => (n.content || []).map(c => html(c, opts)).join('');
    switch (n.type) {
      case 'doc': return kids();

      case 'paragraph': { const k = n.content || []; return `<p>${kids()}${!k.length || k[k.length - 1].type === 'hardBreak' ? '<br>' : ''}</p>`; }
      case 'heading': { const l = Math.min(6, Math.max(1, n.attrs?.level || 2)); return `<h${l}>${kids()}</h${l}>`; }
      case 'bulletList': return `<ul>${kids()}</ul>`;
      case 'orderedList': return `<ol${n.attrs?.order > 1 ? ` start="${+n.attrs.order}"` : ''}>${kids()}</ol>`;
      case 'listItem': return `<li>${kids()}</li>`;
      case 'blockquote': return `<blockquote>${kids()}</blockquote>`;
      case 'codeBlock': return `<pre><code>${esc((n.content || []).map(c => c.text || '').join(''))}</code></pre>`;
      case 'rule': return '<hr>';
      case 'hardBreak': return '<br>';
      case 'text': return marks(n.text, n.marks);
      case 'table': return `<table>${kids()}</table>`;
      case 'tableRow': return `<tr>${kids()}</tr>`;
      case 'tableHeader': return `<th>${kids()}</th>`;
      case 'tableCell': return `<td>${kids()}</td>`;
      case 'inlineCard': {
        const u = safeHref(n.attrs?.url); if (!u) return atom(n, 'link', false, opts);
        const k = u.match(/\/browse\/([A-Z][A-Z0-9]+-\d+)/);
        const label = k ? k[1] : u.replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').slice(0, 60);
        return atom(n, '', false, opts).replace('class="adf-atom"', 'class="adf-atom card"').replace('"></span>', `"><a href="${esc(u)}" target="_blank" rel="noopener">${esc(label)}</a></span>`);
      }
      case 'mention': return atom(n, n.attrs?.text || '@someone', false, opts);
      case 'emoji': return atom(n, n.attrs?.text || n.attrs?.shortName || '', false, opts);
      case 'date': return atom(n, n.attrs?.timestamp ? new Date(+n.attrs.timestamp).toISOString().slice(0, 10) : 'date', false, opts);
      case 'status': return atom(n, n.attrs?.text || 'status', false, opts);
      case 'mediaSingle': case 'mediaGroup': return atom(n, '', true, opts);
      default: {
        const t = JSON.stringify(n).match(/"text":"([^"]{0,80})/);
        const inline = ['inlineExtension', 'placeholder', 'mediaInline'].includes(n.type);
        return atom(n, `[${n.type}${t ? ': ' + t[1] : ''}]`, !inline, opts);
      }
    }
  }

  function adfToHtml(doc, opts = {}) {
    if (!doc || !Array.isArray(doc.content)) return '';
    return html(doc, opts);
  }

  const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'HR', 'TABLE', 'TBODY', 'THEAD', 'TR', 'TD', 'TH']);
  const MARK = { STRONG: 'strong', B: 'strong', EM: 'em', I: 'em', CODE: 'code', S: 'strike', DEL: 'strike', STRIKE: 'strike', U: 'underline' };
  const isAtom = el => el.nodeType === 1 && el.getAttribute('data-adf');
  const isBlockEl = el => el.nodeType === 1 && (BLOCK.has(el.nodeName) || (isAtom(el) && el.classList?.contains('block')));
  const sameMarks = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);

  function inline(el, ms, out) {
    for (const c of el.childNodes) {
      if (c.nodeType === 3) {
        const text = c.nodeValue;
        if (!text) continue;
        const prev = out[out.length - 1];
        if (prev && prev.type === 'text' && sameMarks(prev.marks, ms)) prev.text += text;
        else out.push(ms.length ? { type: 'text', text, marks: ms.map(m => ({ ...m })) } : { type: 'text', text });
      } else if (c.nodeType === 1) {
        if (isAtom(c)) { try { out.push(unb64(c.getAttribute('data-adf'))); } catch {} continue; }
        if (c.nodeName === 'BR') { out.push({ type: 'hardBreak' }); continue; }
        if (c.nodeName === 'IMG') continue;
        let m = ms;
        const t = MARK[c.nodeName];
        if (t && !ms.some(x => x.type === t)) m = [...ms, { type: t }];
        if (c.nodeName === 'A' && safeHref(c.getAttribute('href'))) m = [...ms.filter(x => x.type !== 'link'), { type: 'link', attrs: { href: c.getAttribute('href') } }];
        const st = c.getAttribute('style') || '';
        if (c.nodeName === 'SPAN' && /font-weight:\s*(bold|[6-9]00)/.test(st) && !m.some(x => x.type === 'strong')) m = [...m, { type: 'strong' }];
        if (c.nodeName === 'SPAN' && /font-style:\s*italic/.test(st) && !m.some(x => x.type === 'em')) m = [...m, { type: 'em' }];
        inline(c, m, out);
      }
    }
    return out;
  }

  function tidy(content) {
    if (content.length && content[content.length - 1].type === 'hardBreak') content.pop();

    for (const n of content) if (n.type === 'text' && n.marks?.some(m => m.type === 'code')) n.marks = n.marks.filter(m => m.type === 'code' || m.type === 'link');
    return content.filter(n => n.type !== 'text' || n.text);
  }
  const para = content => ({ type: 'paragraph', content: tidy(content) });

  function blocks(el) {
    const out = [];
    let run = null;
    const flush = () => { if (run) { const p = para(inline(run, [], [])); if (p.content.length) out.push(p); run = null; } };
    for (const c of [...el.childNodes]) {
      if (c.nodeType === 3 && !c.nodeValue.trim() && /\n/.test(c.nodeValue)) continue;
      if (isBlockEl(c)) { flush(); out.push(...block(c)); }
      else { (run ||= document.createElement('span')).appendChild(c.cloneNode(true)); }
    }
    flush();
    return out;
  }

  function block(el) {
    if (isAtom(el)) { try { return [unb64(el.getAttribute('data-adf'))]; } catch { return []; } }
    const n = el.nodeName;
    if (n === 'P') return [para(inline(el, [], []))];
    if (n === 'DIV') return el.querySelector && [...el.childNodes].some(isBlockEl) ? blocks(el) : [para(inline(el, [], []))];
    if (/^H[1-6]$/.test(n)) return [{ type: 'heading', attrs: { level: +n[1] }, content: tidy(inline(el, [], [])) }];
    if (n === 'UL' || n === 'OL') {
      const items = [...el.childNodes].filter(c => c.nodeType === 1).flatMap(c => c.nodeName === 'LI' ? [listItem(c)]
        : (c.nodeName === 'UL' || c.nodeName === 'OL') ? [] : [{ type: 'listItem', content: [para(inline(c, [], []))] }]);

      [...el.childNodes].forEach((c, i) => { if (c.nodeType === 1 && (c.nodeName === 'UL' || c.nodeName === 'OL')) { const prev = items[Math.max(0, [...el.childNodes].slice(0, i).filter(x => x.nodeName === 'LI').length - 1)]; prev?.content.push(...block(c)); } });
      if (!items.length) return [];
      const start = +el.getAttribute('start') || 1;
      return [n === 'UL' ? { type: 'bulletList', content: items } : { type: 'orderedList', ...(start > 1 ? { attrs: { order: start } } : {}), content: items }];
    }
    if (n === 'LI') return [{ type: 'bulletList', content: [listItem(el)] }];
    if (n === 'BLOCKQUOTE') { const b = blocks(el); return [{ type: 'blockquote', content: b.length ? b : [para([])] }]; }
    if (n === 'PRE') { const t = el.textContent; return [{ type: 'codeBlock', content: t ? [{ type: 'text', text: t }] : [] }]; }
    if (n === 'HR') return [{ type: 'rule' }];
    if (n === 'TABLE' || n === 'TBODY' || n === 'THEAD') {
      const rows = [...el.querySelectorAll('tr')].filter(r => r.closest('table') === (n === 'TABLE' ? el : el.closest('table')));
      return n === 'TABLE' ? [{ type: 'table', content: rows.map(r => ({ type: 'tableRow', content: [...r.children].filter(c => c.nodeName === 'TD' || c.nodeName === 'TH').map(cell) })) }] : [];
    }
    return blocks(el);
  }
  function listItem(li) {
    const b = blocks(li);
    if (!b.length) b.push(para([]));
    return { type: 'listItem', content: b };
  }
  function cell(td) {
    const b = blocks(td);
    return { type: td.nodeName === 'TH' ? 'tableHeader' : 'tableCell', content: b.length ? b : [para([])] };
  }

  function domToAdf(rootEl) {
    const content = blocks(rootEl).filter((b, i, a) => !(b.type === 'paragraph' && !b.content.length && (i === a.length - 1 || i === 0)));
    return { type: 'doc', version: 1, content };
  }

  function normalize(n) {
    if (Array.isArray(n)) {
      const out = [];
      for (const x of n.map(normalize)) {
        const p = out[out.length - 1];
        if (p && p.type === 'text' && x.type === 'text' && JSON.stringify(p.marks || []) === JSON.stringify(x.marks || [])) p.text += x.text;
        else out.push(x);
      }
      return out;
    }
    if (!n || typeof n !== 'object') return n;
    const o = {};
    for (const [k, v] of Object.entries(n)) {
      if (k === 'localId' || (k === 'attrs' && n.type === 'listItem')) continue;
      if (k === 'attrs' && ['bulletList', 'orderedList', 'table', 'tableRow', 'tableCell', 'tableHeader', 'paragraph', 'codeBlock', 'blockquote'].includes(n.type)) continue;
      if (k === 'marks' && Array.isArray(v)) { o.marks = v.map(m => m.type === 'link' ? { type: 'link', attrs: { href: m.attrs?.href } } : { type: m.type }).sort((a, b) => a.type.localeCompare(b.type)); continue; }
      o[k] = normalize(v);
    }
    if (['paragraph', 'heading'].includes(o.type) && !o.content) o.content = [];
    if (o.marks && !o.marks.length) delete o.marks;
    if (o.attrs && !Object.keys(o.attrs).length) delete o.attrs;
    return o;
  }

  function mdInline(nodes = []) {
    return nodes.map(n => {
      if (n.type === 'hardBreak') return '  \n';
      if (n.type !== 'text') return n.attrs?.text || n.attrs?.url || '';
      let t = n.text;
      const ms = n.marks || [];
      if (ms.some(m => m.type === 'code')) t = '`' + t + '`';
      if (ms.some(m => m.type === 'em')) t = '*' + t + '*';
      if (ms.some(m => m.type === 'strong')) t = '**' + t + '**';
      if (ms.some(m => m.type === 'strike')) t = '~~' + t + '~~';
      const l = ms.find(m => m.type === 'link'); if (l) t = `[${t}](${l.attrs?.href || ''})`;
      return t;
    }).join('');
  }
  function mdBlock(n, ind = '') {
    switch (n.type) {
      case 'paragraph': return ind + mdInline(n.content);
      case 'heading': return '#'.repeat(n.attrs?.level || 2) + ' ' + mdInline(n.content);
      case 'bulletList': case 'orderedList': return (n.content || []).map((li, i) => {
        const [first, ...rest] = li.content || [];
        const mark = n.type === 'bulletList' ? '- ' : `${(n.attrs?.order || 1) + i}. `;
        return ind + mark + (first ? mdBlock(first, '').trimStart() : '') + rest.map(b => '\n' + mdBlock(b, ind + '   ')).join('');
      }).join('\n');
      case 'blockquote': return (n.content || []).map(b => '> ' + mdBlock(b)).join('\n>\n');
      case 'codeBlock': return '```\n' + (n.content || []).map(c => c.text || '').join('') + '\n```';
      case 'rule': return '---';
      case 'table': return (n.content || []).map((r, i) => '| ' + (r.content || []).map(c => (c.content || []).map(b => mdBlock(b)).join(' ')).join(' | ') + ' |' + (i === 0 ? '\n|' + (r.content || []).map(() => ' --- |').join('') : '')).join('\n');
      default: return mdInline([n]);
    }
  }
  const adfToMarkdown = doc => (doc?.content || []).map(b => mdBlock(b)).join('\n\n');

  const cleanHtml = h => String(h || '').replace(/(<pre[\s\S]*?<\/pre>)|>\n+/g, (m, pre) => pre || '>').replace(/\n+</g, '<');

  root.ADF = { adfToHtml, domToAdf, adfToMarkdown, normalize, cleanHtml };
})(typeof window !== 'undefined' ? window : globalThis);
