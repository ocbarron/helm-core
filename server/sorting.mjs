import fs from 'node:fs';
import path from 'node:path';
import { call, auth, PROJECT, SPRINT_FIELD, save, create } from './jira.mjs';
import { adfText, PRE, forget as forgetPlanning } from './planning.mjs';
import { DATA, JIRA_SITE, MODELS } from './config.mjs';
import { S, str, arr, LEAN_READ_ONLY } from './jobkit.mjs';
import { ME } from './rig.mjs';

export const TECH_EPIC = 'ABC-2260';
export const TRIAGE_LABEL = 'bug-triage';
export const BUCKET_NAME = 'Standalone customer improvements';
const BUCKET_RE = /standalone (customer )?improvements|small improvements/i;
export const HOMES = ['triage', 'epic', 'tech', 'bucket', 'keep'];
const NEW_BUG_DAYS = 120;
export const BATCH = 60;
const FILE = path.join(DATA, 'sorting.json');
const DAY = 86400000;

const url = k => `https://${JIRA_SITE}/browse/${k}`;
const readState = (file = FILE) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
const writeState = (s, file = FILE) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(s, null, 1)); };

export function shape(i) {
  const f = i.fields || {};
  const sprint = (f[SPRINT_FIELD] || []).filter(x => x.state !== 'closed').pop()?.name || '';
  const status = f.status?.name || '';
  return {
    sprint, planned: !PRE.includes(status) || !!(f.fixVersions || []).length || !!sprint,
    key: i.key, url: url(i.key), summary: f.summary || '', type: f.issuetype?.name || '', status: f.status?.name || '',
    labels: f.labels || [], created: f.created, updated: f.updated, versions: (f.fixVersions || []).map(v => v.name),
    desc: adfText(f.description).replace(/\s+/g, ' ').trim().slice(0, 400),
  };
}

export function ruleHome(s, now = Date.now()) {
  if (s.type !== 'Bug') return null;
  if (s.labels.includes(TRIAGE_LABEL) && !s.planned) return { home: 'triage', done: true, why: 'Already labeled bug-triage' };
  if (s.planned) return null;
  if (now - Date.parse(s.created) < NEW_BUG_DAYS * DAY) return { home: 'triage', why: 'A new bug with no epic', src: 'rule' };
  return null;
}

export function view({ stories, epics, state = {}, now = Date.now() }) {
  const sugg = state.suggestions || {}, rev = state.reviewed || {};
  const epicKeys = new Set(epics.map(e => e.key));
  const list = stories.map(s => {
    const r = ruleHome(s, now);
    const c = sugg[s.key] && sugg[s.key].updated === s.updated && (sugg[s.key].home !== 'epic' || epicKeys.has(sugg[s.key].epic)) ? sugg[s.key] : null;
    const reviewed = rev[s.key] && rev[s.key].updated === s.updated ? rev[s.key] : null;
    return { ...s, sugg: r?.done ? r : c ? { ...c, src: 'claude' } : r, sorted: !!(r?.done || reviewed), reviewed };
  }).sort((a, b) => String(b.created).localeCompare(String(a.created)));
  const bucket = epics.find(e => BUCKET_RE.test(e.summary));
  return {
    at: new Date(now).toISOString(), stories: list,
    epics: epics.map(e => ({ key: e.key, summary: e.summary, url: url(e.key) })),
    tech: epics.find(e => e.key === TECH_EPIC) ? TECH_EPIC : null, bucket: bucket?.key || null, bucketName: bucket?.summary || BUCKET_NAME,
    lastRun: state.lastRun || null,
    counts: { open: list.length, sorted: list.filter(s => s.sorted).length, planned: list.filter(s => !s.sorted && s.planned).length, suggested: list.filter(s => !s.sorted && !s.planned && s.sugg).length },
  };
}

export const nextBatch = (v, n = BATCH) => v.stories.filter(s => !s.sorted && !s.planned && !s.sugg).slice(0, n);

const suggestSchema = S({ items: arr(S({ key: str, home: { type: 'string', enum: HOMES }, epic: str, why: str })) });

export function suggestPrompt(items, epics, now = Date.now()) {
  return `${LEAN_READ_ONLY}
${ME} is the product manager for the company.
These open Jira stories in project CCC have no epic. Propose one home for each, following ${ME}'s rules:
- triage: a bug (something broken) that should go to the bug triage meeting.
- epic: the story clearly belongs with one of the open epics below; put that epic's key in "epic". Only when the fit is clear.
- tech: tech-only work with no direct customer-facing change (refactors, infra, CI, monitoring, upgrades, data cleanup scripts, security plumbing) → Tech Improvements / Refactoring (${TECH_EPIC}).
- bucket: a truly standalone customer- or client-facing improvement that fits no epic → the standing "${BUCKET_NAME}" bucket.
- keep: leave it loose: an investigation, a question, or too unclear to place. Say why.
"epic" is "" unless home is epic. "why": under 14 words, plain, specific to the story (e.g. "Kiosk checkout flow, same as ABC-3266's staff checkout work").
If a story looks obsolete (very old, superseded, or done another way), still pick a home, and start "why" with "Possibly stale:".
Today is ${new Date(now).toISOString().slice(0, 10)}.

Open epics (key: summary — description start):
${epics.map(e => `${e.key}: ${e.summary}${e.desc ? ' — ' + e.desc.slice(0, 160) : ''}`).join('\n')}

Stories:
${JSON.stringify(items.map(s => ({ key: s.key, type: s.type, status: s.status, created: String(s.created).slice(0, 10), labels: s.labels, release: s.versions, summary: s.summary, description: s.desc })))}`;
}

export function cleanSuggestions(out, items, epics) {
  const asked = new Map(items.map(s => [s.key, s])), ek = new Set(epics.map(e => e.key));
  const res = {};
  for (const x of out?.items || []) {
    const s = asked.get(x.key);
    if (!s || !HOMES.includes(x.home)) continue;
    if (x.home === 'epic' && !ek.has(x.epic)) continue;
    if (x.home === 'epic' && x.epic === TECH_EPIC) x.home = 'tech';
    res[x.key] = { home: x.home, epic: x.home === 'epic' ? x.epic : '', why: String(x.why || '').slice(0, 160), updated: s.updated };
  }
  return res;
}

async function searchAll(jql, fields, o) {
  const out = []; let token;
  for (let page = 0; page < 10; page++) {
    const r = await call('/rest/api/3/search/jql', { ...o, method: 'POST', body: { jql, fields, maxResults: 100, ...(token ? { nextPageToken: token } : {}) } });
    out.push(...(r.issues || []));
    if (r.isLast !== false || !r.nextPageToken) break;
    token = r.nextPageToken;
  }
  return out;
}

async function load(o = {}) {
  const a = o.auth || await auth(); o = { ...o, auth: a };
  const [issues, eps] = await Promise.all([
    searchAll(`project = ${PROJECT} AND issuetype != Epic AND issuetype not in subTaskIssueTypes() AND parent is EMPTY AND statusCategory != Done ORDER BY created DESC`,
      ['summary', 'issuetype', 'status', 'labels', 'created', 'updated', 'fixVersions', 'description', SPRINT_FIELD], o),
    searchAll(`project = ${PROJECT} AND issuetype = Epic AND statusCategory != Done ORDER BY key`, ['summary', 'description'], o),
  ]);
  const epics = eps.map(e => ({ key: e.key, summary: e.fields?.summary || '', desc: adfText(e.fields?.description).replace(/\s+/g, ' ').trim().slice(0, 300) }));
  return { stories: issues.map(shape), epics, o };
}

let cache = null;

export async function sorting({ fresh = false, file = FILE, ...o } = {}) {
  if (!cache || fresh || Date.now() - cache.at > 120000) cache = { at: Date.now(), ...(await load(o)) };
  return view({ stories: cache.stories, epics: cache.epics, state: readState(file) });
}

export async function suggest({ runAgent, file = FILE, n = BATCH, ...o } = {}) {
  cache = { at: Date.now(), ...(await load(o)) };
  const v = view({ stories: cache.stories, epics: cache.epics, state: readState(file) });
  const items = nextBatch(v, n);
  if (!items.length) return v;
  const r = await runAgent({ kind: 'fetch', title: `Sort ${items.length} loose Jira stories`, model: MODELS.plan, maxTurns: 3, noAsk: true, lean: true, prompt: suggestPrompt(items, cache.epics), schema: suggestSchema });
  const got = cleanSuggestions(r.structured, items, cache.epics);
  const st = readState(file);
  st.suggestions = { ...(st.suggestions || {}), ...got };
  st.lastRun = { at: new Date().toISOString(), asked: items.length, got: Object.keys(got).length, runId: r.runId };
  writeState(st, file);
  return view({ stories: cache.stories, epics: cache.epics, state: st });
}

export async function apply({ key, home, epic, seen, labels = [], file = FILE, ...o }) {
  if (!HOMES.includes(home)) throw new Error('Unknown home');
  const a = o.auth || await auth(); o = { ...o, auth: a };
  let parent = null, created = null;
  if (home === 'triage') await save(key, { labels: [...new Set([...labels, TRIAGE_LABEL])] }, seen, o);
  else if (home === 'keep') {
    const now = await call(`/rest/api/3/issue/${key}?fields=updated`, o);
    seen = now.fields?.updated || seen;
  } else {
    parent = home === 'tech' ? TECH_EPIC : home === 'epic' ? epic : (cache?.epics || []).find(e => BUCKET_RE.test(e.summary))?.key;
    if (home === 'bucket' && !parent) {
      const found = await searchAll(`project = ${PROJECT} AND issuetype = Epic AND statusCategory != Done AND summary ~ "\\"${BUCKET_NAME}\\""`, ['summary'], o);
      parent = found[0]?.key;
      if (!parent) {
        const t = await create({ type: 'Epic', summary: BUCKET_NAME, labels: ['bucket'], description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Standing bucket for small, standalone customer-facing improvements that fit no other epic. Reviewed now and then (set up from Helm, 2026-11-19).' }] }] } }, o);
        parent = created = t.key;
      }
    }
    if (!parent) throw new Error('No epic to move it to');
    await save(key, { parent }, seen, o);
  }
  const t = home === 'keep' ? null : await call(`/rest/api/3/issue/${key}?fields=updated`, o);
  const st = readState(file);
  st.reviewed = { ...(st.reviewed || {}), [key]: { at: new Date().toISOString(), home, parent, updated: t?.fields?.updated || seen } };
  writeState(st, file);
  if (cache) {
    if (created) cache.epics.push({ key: created, summary: BUCKET_NAME, desc: '' });
    if (home === 'triage') cache.stories = cache.stories.map(s => s.key === key ? { ...s, labels: [...new Set([...s.labels, TRIAGE_LABEL])], updated: t?.fields?.updated || s.updated } : s);
    else if (home !== 'keep') cache.stories = cache.stories.filter(s => s.key !== key);
  }
  forgetPlanning();
  return { ok: true, key, home, parent, created };
}
