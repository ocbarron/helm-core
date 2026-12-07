import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from './config.mjs';
import { ME } from './rig.mjs';

const SKILLS = path.join(WORKSPACE, '.claude', 'skills');

const LABELS = { 'debug-a-problem': 'Debug a problem', 'null-container-cleanup': 'Null container cleanup', 'db-explorer': 'DB Explorer', 'jira-ticket': 'Write a Jira ticket' };
const HINTS = {
  'debug-a-problem': 'What is going on with a station, ticket, error spike or alert',
  'null-container-cleanup': 'Find which null containers to fix, with admin panel links',
  'db-explorer': 'Ask a data question; get SQL, a table and a chart',
  'jira-ticket': 'From a spec, doc, thread or one line; short, typed and linked',
};
const ICONS = { 'debug-a-problem': 'bug-play', 'null-container-cleanup': 'package-search', 'db-explorer': 'database', 'jira-ticket': 'ticket' };

export function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text || '');
  const out = {};
  for (const line of (m?.[1] || '').split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

const firstSentence = s => { const t = String(s || '').split(/(?<=[a-z0-9)])[.](\s|$)/i)[0].trim(); return t.length > 140 ? t.slice(0, 137).trimEnd() + '…' : t; };

export function listTools(dir = SKILLS) {
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() || d.isSymbolicLink()).map(d => d.name); } catch { return []; }
  const tools = [];
  for (const n of names) {
    let fm;
    try { fm = frontmatter(fs.readFileSync(path.join(dir, n, 'SKILL.md'), 'utf8')); } catch { continue; }
    const name = fm.name || n;
    tools.push({ name, label: LABELS[name] || name.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase()), icon: ICONS[name] || 'wrench', hint: HINTS[name] || firstSentence(fm.description), description: fm.description || '' });
  }
  return tools.sort((a, b) => a.label.localeCompare(b.label));
}

export function mentionedTools(text, tools = listTools()) {
  const names = new Set(tools.map(t => t.name));
  const found = [];
  for (const m of String(text || '').matchAll(/(^|[\s(])@([a-z0-9][a-z0-9-]*)/gi)) {
    const n = m[2].toLowerCase();
    if (names.has(n) && !found.includes(n)) found.push(n);
  }
  return found;
}

export function toolHint(text, tools) {
  const ns = mentionedTools(text, tools);
  if (!ns.length) return '';
  return `\n\n(${ME} picked ${ns.map(n => `the "${n}" skill`).join(' and ')} with @. Before anything else, call the Skill tool with ${ns.map(n => `skill "${n}"`).join(', then ')} and follow it for this request.)`;
}
