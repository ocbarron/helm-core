import fs from 'node:fs';
import path from 'node:path';
import { VAULT } from './config.mjs';

const p = (...a) => path.join(VAULT, ...a);
export const VAULT_DIR = VAULT;
const ls = d => { try { return fs.readdirSync(d); } catch { return []; } };
const readJson = (f, fallback = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
function writeJson(f, data) {
  const tmp = f + '.helm.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, f);
}

export function latestBrief() {
  const dir = p('daily');
  const files = ls(dir).filter(f => /^\d{4}-\d{2}-\d{2} brief\.json$/.test(f)).sort();
  if (!files.length) return null;
  const f = files[files.length - 1];
  return { file: f, date: f.slice(0, 10), data: readJson(path.join(dir, f)) };
}

export function latestCloseout(days = 4) {
  const dir = p('daily');
  const files = ls(dir).filter(f => /^\d{4}-\d{2}-\d{2} brief\.json$/.test(f)).sort().reverse().slice(0, days);
  for (const f of files) { const data = readJson(path.join(dir, f)); if (data?.kind === 'closeout') return { file: f, date: f.slice(0, 10), data }; }
  return null;
}

export const roadmap = () => readJson(p('_system', 'roadmap.json'), { areas: [] });
export const briefState = () => readJson(p('_system', 'brief-state.json'), {});
export const dismissals = () => readJson(p('_system', 'brief-dismissals.json'), {});

export function readText(rel, max = 20000) {
  try { return fs.readFileSync(p(rel), 'utf8').slice(0, max); } catch { return ''; }
}

export function recordDismissal(id, entry) {
  const f = p('_system', 'brief-dismissals.json');
  const d = readJson(f, {});
  d[id] = { ...entry, at: new Date().toISOString(), by: 'helm' };
  writeJson(f, d);
}

export function writeBriefState(s) {
  writeJson(p('_system', 'brief-state.json'), s);
}

export function recentDismissals(days = 14) {
  const d = dismissals();
  const cutoff = Date.now() - days * 864e5;
  const out = {};
  for (const [k, v] of Object.entries(d)) {
    const t = Date.parse(v.at || v.until || 0);
    if (!t || t > cutoff) out[k] = { status: v.status, text: v.text, until: v.until };
  }
  return out;
}

import { execFile } from 'node:child_process';
import { TZ } from './config.mjs';
import { ME } from './rig.mjs';

const tzOffset = date => {
  const s = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' }).format(new Date(date + 'T12:00:00Z'));
  return (s.match(/GMT([+-]\d{2}:\d{2})/) || [])[1] || '-05:00';
};
const isoAt = (date, hhmm) => `${date}T${hhmm.length === 4 ? '0' + hhmm : hhmm}:00${tzOffset(date)}`;
const titleFor = date => new Date(date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
const link = l => l?.href && /^https?:/.test(l.href) ? { label: l.label || 'Open', href: l.href } : null;
const hidden = () => { const d = dismissals(), t = new Date().toISOString().slice(0, 10); return id => { const x = d[id]; return x && (x.status === 'done' || x.status === 'irrelevant' || (x.status === 'snoozed' && (x.until || '') > t)); }; };

export function morningBrief(plan, date) {
  const gone = hidden();
  const live = plan.tasks.filter(t => !t.isDone && t.state !== 'dropped' && t.state !== 'later' && !gone(t.id));
  const blockFor = id => (plan.blocks || []).find(b => b.ref === id);
  return {
    version: 1, kind: 'morning', date, title: titleFor(date), updatedAt: new Date().toISOString(),
    checked: 'Helm: Calendar, Todoist, Jira, Gmail, Slack, Granola, HubSpot mentions',
    meetings: (plan.meetings || []).map(m => ({ id: `m-${m.id}`, title: m.title, start: m.start, end: m.end, who: m.who || undefined, href: m.cal || undefined, join: m.join || undefined, eventId: m.id })),
    inbox: (plan.needsLook || []).filter(n => !gone(n.id)).map(n => ({ id: n.id, text: n.text, meta: n.sub, links: [link({ label: 'Open', href: n.href })].filter(Boolean), priority: 'medium' })),
    priorities: live.map((t, i) => {
      const b = blockFor(t.id);
      return { id: t.id, tag: i === 0 ? 'Now' : t.suggestLater ? 'If time' : 'Today', text: t.title, meta: `${t.mins} min${t.why ? ': ' + t.why : ''}`,
        links: (t.links || []).map(link).filter(Boolean), doneWhen: t.doneWhen || undefined, todoist: t.todoist || undefined,
        record: t.record?.app ? { app: t.record.app, label: t.record.label } : undefined,
        ...(b ? { startBy: isoAt(date, b.start), until: isoAt(date, b.end) } : {}) };
    }),
    quick: (plan.quick || []).filter(q => !gone(q.id)).map(q => ({ id: q.id, text: q.title, meta: `${q.mins} min`, links: [link({ label: 'Open', href: q.href })].filter(Boolean) })),
    waiting: (plan.waiting || []).map((w, i) => ({ id: `wait-${date}-${i}`, text: `${w.who}: ${w.text}`, meta: w.sub })),
    nudges: (plan.headsUp || []).map(h => ({ id: h.id, text: h.text, meta: h.why })),
    deep: [],
    plan: (plan.blocks || []).filter(b => b.kind !== 'meet').map(b => ({ start: isoAt(date, b.start), end: isoAt(date, b.end), label: b.label, kind: b.kind, itemId: b.ref || undefined })),
  };
}

const todayFile = (date, suffix) => { const f = p('daily', `${date}${suffix}`); try { fs.mkdirSync(path.dirname(f), { recursive: true }); } catch {} return f; };
const briefKind = date => readJson(todayFile(date, ' brief.json'))?.kind;

export function writeMorningBrief(plan, date) {
  const f = todayFile(date, ' brief.json');
  const old = readJson(f);
  if (old?.kind === 'closeout') return false;
  const b = morningBrief(plan, date);
  if (old) {
    b.inbox = [...(old.inbox || []).filter(r => String(r.id).startsWith('meeting-')), ...b.inbox];
    for (const m of b.meetings) { const o = (old.meetings || []).find(x => x.id === m.id); if (o?.granola) m.granola = o.granola; }
  }
  writeJson(f, b);
  return true;
}

export function morningNoteSection(plan, date) {
  const gone = hidden();
  const tasks = plan.tasks.filter(t => !t.isDone && t.state !== 'dropped' && !gone(t.id));
  const lines = [`## Morning plan (Helm)`, `*Written by the Helm app at ${new Date().toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })}. ${ME} agrees to it on Start my day; later changes live in Helm and today's brief.json.*`, '', plan.summary || ''];
  if ((plan.blocks || []).length) lines.push('', '| Time | Block |', '|---|---|', ...plan.blocks.map(b => `| ${b.start}–${b.end} | ${b.kind === 'meet' ? '' : b.kind === 'focus' ? '**' : ''}${b.label}${b.kind === 'focus' ? '**' : ''} |`));
  if (tasks.length) lines.push('', '### Have to do', ...tasks.map(t => `- [ ] ${t.title} (${t.mins} min)${t.why ? `: ${t.why}` : ''}${t.next ? `\n  - Next: ${t.next}` : ''}`));
  if ((plan.headsUp || []).length) lines.push('', '### Heads up', ...plan.headsUp.map(h => `- ${h.text} (${h.why})`));
  if ((plan.waiting || []).length) lines.push('', '### Waiting on others', ...plan.waiting.map(w => `- ${w.who}: ${w.text}`));
  return lines.join('\n') + '\n';
}

export function writeMorningNote(plan, date) {
  const f = todayFile(date, '.md');
  let text = readText(path.relative(VAULT, f), 1e6);
  if (/^## Morning plan \(Helm\)/m.test(text)) return null;
  if (!text) text = `---\ntype: daily\nstatus: active\naudience: team\nconfidence: proposed\nsource:\n  - "Helm app morning plan (Calendar, Todoist, Jira, Gmail, Slack, Granola)"\nby: helm\nupdated: ${date}\n---\n\n# ${date}\n`;
  fs.writeFileSync(f, text.replace(/\s*$/, '\n\n') + morningNoteSection(plan, date));
  return f;
}

const git = args => new Promise(resolve => execFile('git', ['-C', VAULT, ...args], err => { if (err) console.error('vault git', args[0], err.message); resolve(!err); }));
let commits = Promise.resolve();
export function commit(files, message) {
  const rel = files.filter(Boolean).map(f => path.relative(VAULT, f));
  if (!rel.length || !fs.existsSync(path.join(VAULT, '.git'))) return commits;

  const staged = () => new Promise(r => execFile('git', ['-C', VAULT, 'diff', '--cached', '--quiet', '--', ...rel], err => r(!!err)));
  return (commits = commits.then(async () => { if (await git(['add', '--', ...rel]) && await staged()) await git(['commit', '-q', '-m', message, '--', ...rel]); }));
}

export function appendSweep(items, date) {
  if (!items.length) return;
  const f = todayFile(date, ' sweep.md');
  const at = new Date().toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  const head = fs.existsSync(f) ? '' : `${at} run (Helm app)\n`;
  const pri = m => m.important ? 'high' : m.box === 'reply' ? 'medium' : 'low';
  fs.appendFileSync(f, head + items.map(m => `${at} · ${m.src} · ${m.who} · ${String(m.subj).replace(/\s+/g, ' ').slice(0, 160)} · ${m.href || ''} · ${pri(m)}`).join('\n') + '\n');
}

const NO_GO = ['backup', 'backups', 'archive', 'archives', '.git', '.obsidian', 'node_modules'];
export function notePath(rel) {
  const f = path.resolve(VAULT, String(rel || ''));
  if (!f.startsWith(VAULT + path.sep) || !f.endsWith('.md')) throw new Error('Only Markdown files in the vault');
  if (f.slice(VAULT.length + 1).split(path.sep).some(part => NO_GO.includes(part))) throw new Error('That folder is off limits');
  return f;
}
export function readNote(rel) {
  const f = notePath(rel);
  return { path: path.relative(VAULT, f), text: fs.readFileSync(f, 'utf8'), mtime: fs.statSync(f).mtimeMs };
}
export function saveNote(rel, text, mtime) {
  const f = notePath(rel);
  if (fs.existsSync(f) && Math.abs(fs.statSync(f).mtimeMs - Number(mtime)) > 1) throw new Error('This note changed since you opened it. Copy your edits, reopen it and try again.');
  fs.writeFileSync(f, text);
  commit([f], `[${ME.toLowerCase()}] edit ${path.relative(VAULT, f)} (in Helm)`);
  return { mtime: fs.statSync(f).mtimeMs };
}
export function findNotes(q = '', limit = 40) {
  const out = [], needle = String(q).toLowerCase();
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (out.length >= limit * 4) return;
      if (e.name.startsWith('.') || NO_GO.includes(e.name)) continue;
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.name.endsWith('.md') && path.relative(VAULT, f).toLowerCase().includes(needle)) out.push({ path: path.relative(VAULT, f), mtime: fs.statSync(f).mtimeMs });
    }
  };
  walk(VAULT);
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, limit);
}

const LEARNED = 'memory/helm-learned.md';
export function remember(text, kind, source) {
  const f = p(LEARNED), today = new Date().toLocaleDateString('en-CA', { timeZone: TZ });
  const files = [f];
  if (!fs.existsSync(f)) {
    fs.writeFileSync(f, `---\nname: helm-learned\ndescription: Corrections and preferences ${ME} gave in Helm chats, saved by Helm's remember tool\nmetadata:\n  type: feedback\n---\n\nOne line each, newest last. ${ME} edits or deletes lines freely (Helm → Vault notes).\n\n`);
    const idx = p('memory', 'MEMORY.md');
    if (fs.existsSync(idx) && !fs.readFileSync(idx, 'utf8').includes('helm-learned')) {
      fs.appendFileSync(idx, `- [helm-learned](helm-learned.md) — corrections and preferences ${ME} gave in Helm chats (saved by Helm's remember tool)\n`);
      files.push(idx);
    }
  }
  const line = `- ${today} (${kind}): ${String(text).replace(/\s+/g, ' ').trim()}${source ? ` (from Helm chat "${String(source).slice(0, 60)}")` : ''}\n`;
  fs.appendFileSync(f, line);
  commit(files, `[helm] memory: ${String(text).replace(/\s+/g, ' ').slice(0, 60)}`);
  return line.trim();
}
