import path from 'node:path';

import crypto from 'node:crypto';
import { rig, accountOf } from './rig.mjs';

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
let lastTime = -1, lastRand = null;
export function ulid(now = Date.now()) {
  let rand;
  if (now <= lastTime && lastRand) {
    now = lastTime;
    rand = [...lastRand];
    for (let i = 15; i >= 0; i--) { if (rand[i] < 31) { rand[i]++; break; } rand[i] = 0; }
  } else {
    const r = crypto.randomBytes(16);
    rand = [...r].map(x => x % 32);
    rand[0] &= 15;
  }
  lastTime = now; lastRand = rand;
  let t = '', n = now;
  for (let i = 0; i < 10; i++) { t = B32[n % 32] + t; n = Math.floor(n / 32); }
  return t + rand.map(x => B32[x]).join('');
}
export const isUlid = s => /^[0-9A-HJKMNP-TV-Z]{26}$/.test(String(s));

export const RELATIONS = {
  mentions: { symmetric: false },
  about: { symmetric: false },
  part_of: { symmetric: false },
  prep_for: { symmetric: false },
  related: { symmetric: true },
  evidence: { symmetric: false },
  merged_into: { symmetric: false },
};
export const isSymmetric = rel => !!RELATIONS[rel]?.symmetric;

export function orient(a, rel, b) {
  if (!RELATIONS[rel]) throw new Error(`unknown relation ${rel}`);
  return isSymmetric(rel) && b < a ? { a: b, rel, b: a } : { a, rel, b };
}

export const DEFAULT_ACCOUNTS = {
  todoist: accountOf('todoist'), jira: accountOf('jira'), gcal: accountOf('calendar'), gmail: accountOf('gmail'),
  slack: accountOf('slack'), vault: path.basename(rig.folders.notes), helm: 'local', asana: accountOf('asana'),
};

export const LEGACY = { source: 'helm', account: 'legacy', kind: 'legacy_key' };

const PREFIX = {
  todoist: { type: 'task', source: 'todoist', kind: 'task', strength: 'strong' },
  asana: { type: 'task', source: 'asana', kind: 'task', strength: 'strong' },
  jira: { type: 'task', source: 'jira', kind: 'issue_key', strength: 'provisional' },
  cal: { type: 'meeting', source: 'gcal', kind: 'event', strength: 'provisional' },
  msg: { type: 'message', source: 'inbox', kind: 'inbox_id', strength: 'provisional' },
  area: { type: 'roadmap_item', source: 'vault', kind: 'area', strength: 'strong' },
  plan: { type: 'plan_entry', source: 'helm', kind: 'plan_task', strength: 'provisional' },
};

export const legacyKey = key => /^(gmail|slack|granola):./.test(String(key)) ? `msg:${key}` : key;
export function parseLegacyKey(key) {
  key = legacyKey(key);
  const m = String(key || '').match(/^([a-z]+):(.+)$/);
  const p = m && PREFIX[m[1]];
  if (!p) return null;
  const account = p.source === 'inbox' ? 'helm' : DEFAULT_ACCOUNTS[p.source];
  return { prefix: m[1], id: m[2], type: p.type, source: p.source, account, alias: { source: p.source, account, kind: p.kind, external_id: m[2], strength: p.strength } };
}

const PAIR_RULES = [
  [['todoist', 'jira'], 'mentions'],
  [['msg', 'todoist'], 'about'],
  [['plan', '*'], 'about'],
  [['*', 'area'], 'mentions'],
];
export function convertLegacyPair(k1, k2) {
  const p1 = String(k1).split(':')[0], p2 = String(k2).split(':')[0];
  const hit = (want, p) => want === '*' || want === p;
  for (const [[from, to], rel] of PAIR_RULES) {
    if (hit(from, p1) && hit(to, p2) && !(from === '*' && p1 === to)) return { a: k1, rel, b: k2 };
    if (hit(from, p2) && hit(to, p1) && !(from === '*' && p2 === to)) return { a: k2, rel, b: k1 };
  }
  return orient(k1, 'related', k2);
}
