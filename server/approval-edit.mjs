const TEXT_KEYS = new Set(['text', 'message', 'body', 'commentBody', 'comment', 'content', 'summary', 'description', 'title',
  'emailMessage', 'markdown', 'subject', 'notes']);

const NO_EDIT = new Set(['Bash', 'Edit', 'Write', 'NotebookEdit', 'MultiEdit']);
const short = tool => tool.split('__').pop();

export function editableFields(tool, input) {
  if (NO_EDIT.has(short(tool)) || !input || typeof input !== 'object') return [];

  const chrome = tool.split('__')[1] === 'claude-in-chrome';
  const out = [];
  const walk = (v, path, depth) => {
    if (depth > 4 || out.length >= 8) return;
    if (Array.isArray(v)) return v.slice(0, 6).forEach((x, i) => walk(x, [...path, i], depth + 1));
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === 'string' && (TEXT_KEYS.has(k) || chrome && k === 'value') && x.trim() && !(chrome && k === 'text' && v.action === 'key')) out.push({ path: [...path, k], label: labelFor([...path, k]), value: x });
      else if (x && typeof x === 'object') walk(x, [...path, k], depth + 1);
    }
  };
  walk(input, [], 0);
  return out;
}

function labelFor(path) {
  const k = String(path[path.length - 1]);
  const words = k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  const nums = path.filter(p => typeof p === 'number');
  return words[0].toUpperCase() + words.slice(1) + (nums.length ? ` ${nums.map(n => n + 1).join('.')}` : '');
}

const key = path => JSON.stringify(path);

export function applyEdits(tool, input, edits = {}) {
  const fields = editableFields(tool, input);
  const allowed = new Map(fields.map(f => [key(f.path), f]));
  const next = structuredClone(input);
  const changed = [];
  for (const [k, to] of Object.entries(edits || {})) {
    const f = allowed.get(k);
    if (!f) throw new Error('That part of the request can\'t be edited');
    if (typeof to !== 'string' || to === f.value) continue;
    let o = next; for (const p of f.path.slice(0, -1)) o = o[p];
    o[f.path[f.path.length - 1]] = to;
    changed.push({ label: f.label, from: f.value, to });
  }
  return { input: next, changed };
}
