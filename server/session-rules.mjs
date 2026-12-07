import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE, HOME, ROOT } from './config.mjs';
import { rig, RIG_DIR, ME, FULL, HE, HIM, HIS, HIMSELF, HE_CAP, INTRO } from './rig.mjs';

const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const tilde = p => (p && p.startsWith(HOME) ? '~' + p.slice(HOME.length) : p);

export function renderDefault(template, r = rig, about = '') {
  const words = { ME: r.person.name, FULL: r.person.full, INTRO: r.person.intro, HE: r.person.pronouns.they, HIM: r.person.pronouns.them, HIS: r.person.pronouns.their, HIMSELF: r.person.pronouns.themself,
    HE_CAP: r.person.pronouns.they[0].toUpperCase() + r.person.pronouns.they.slice(1),
    WORKSPACES: r.workspaces.map(w => w.name + (w.ai === 'off' ? ' (no AI: do not read or write its material)' : w.ai === 'read' ? ' (you may see what exists but not read contents)' : '')).join(', '),
    NOTES: tilde(r.folders.notes), PROJECTS: r.folders.projects ? `, and project folders under ${tilde(r.folders.projects)}` : '', PROJECTS_SHORT: r.folders.projects ? ` and ${tilde(r.folders.projects)}` : '',
    ABOUT: about.trim() ? `\n## About ${r.person.name} and ${r.person.pronouns.their} work\n${about.trim()}\n` : '' };
  return template.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in words ? words[k] : m));
}

export function sessionRules({ rigDir = RIG_DIR, workspace = WORKSPACE } = {}) {
  const own = read(path.join(rigDir, 'session-rules.md'));
  if (own != null) return { text: own, from: 'rig' };

  return { text: renderDefault(read(path.join(workspace, 'CLAUDE.default.md')) ?? read(path.join(ROOT, 'workspace', 'CLAUDE.default.md')) ?? '', rig, read(path.join(rigDir, 'about.md')) || ''), from: 'default' };
}

export function installSessionRules(opts = {}) {
  const { text, from } = sessionRules(opts), f = path.join(opts.workspace || WORKSPACE, 'CLAUDE.md');
  if (!text.trim()) throw new Error('No session rules: the Rig has no session-rules.md and core\'s CLAUDE.default.md is missing');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  if (read(f) !== text) fs.writeFileSync(f, text);
  return from;
}
