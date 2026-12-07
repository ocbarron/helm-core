export function toCsv(rows, { columns, formulas = false } = {}) {
  if (!Array.isArray(rows) || !rows.length) return '';
  let table = rows;
  if (!Array.isArray(rows[0])) { const cols = columns || [...new Set(rows.flatMap(r => Object.keys(r || {})))]; table = [cols, ...rows.map(r => cols.map(c => r?.[c]))]; }
  else if (columns) table = [columns, ...rows];
  const cell = v => {
    let s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (!formulas && /^[=+\-@]/.test(s) && !/^[+-]?\d+([.,]\d+)*$/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return table.map(r => (Array.isArray(r) ? r : [r]).map(cell).join(',')).join('\r\n') + '\r\n';
}

export function parseSheetText(text) {
  const out = { title: (String(text).match(/^### File Name: (.+)$/m) || [])[1] || '', sheets: [] };
  for (const part of String(text).split(/^### Sheet Name: /m).slice(1)) {
    const name = part.split('\n')[0].trim(), range = (part.match(/^### Table Range: (.+)$/m) || [])[1] || '';
    const lines = part.split('\n').filter(l => /^\|.*\|\s*$/.test(l));
    const rows = lines.filter(l => !/^\|[\s:|-]+\|\s*$/.test(l)).map(l => l.trim().slice(1, -1).split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|')));
    while (rows.length && rows[0].every(c => c === '')) rows.shift();
    const m = range.match(/^[A-Z]+(\d+):[A-Z]+(\d+)$/), expected = m ? +m[2] - +m[1] + 1 : null;
    out.sheets.push({ name, range, rows, complete: expected == null ? null : rows.length >= expected });
  }
  return out;
}
