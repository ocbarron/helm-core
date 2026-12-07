import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const here = path.dirname(fileURLToPath(import.meta.url));
try {
  const files = [...fs.readdirSync(here).map(f => path.join(here, f)), ...fs.readdirSync(path.join(here, 'inbox')).map(f => path.join(here, 'inbox', f))].filter(f => f.endsWith('.mjs'));
  for (const f of files) execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  const { rig, RIG_PROBLEMS } = await import('./rig.mjs');
  const { sessionRules } = await import('./session-rules.mjs');
  if (!sessionRules().text.trim()) throw new Error('no session rules could be made');
  console.log(`ok: ${files.length} files, Rig for ${rig.person.name}${RIG_PROBLEMS.length ? ', ' + RIG_PROBLEMS.length + ' connection notes' : ''}`);
} catch (e) { console.error(String(e.stderr || e.message || e).trim().split('\n').pop()); process.exit(1); }
