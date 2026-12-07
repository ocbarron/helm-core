import { call, auth, save, PROJECT, BOARD, SPRINT_FIELD } from './jira.mjs';
import { JIRA_SITE } from './config.mjs';

const POINTS = ['customfield_10036', 'customfield_10016'];
const FIELDS = ['summary', 'issuetype', 'status', 'assignee', 'parent', 'fixVersions', 'labels', 'description', 'updated', SPRINT_FIELD, ...POINTS];
export const PRE = ['Backlog', 'Needs More Info', 'To Do', 'Open'];
const READY = ['Groomed', 'Selected for Development'];
const AC_RE = /acceptance criteria|definition of done|done when|\bAC\s*[:\n]|given\b[^.]{0,200}\bwhen\b[^.]{0,200}\bthen\b/i;
const DAY = 86400000;
export const WINDOW_DAYS = 92;
const OVERDUE_DAYS = 60;
const RED_DAYS = 21, AMBER_DAYS = 45;
const BUCKET_RE = /sustaining|tech improvements|refactoring|triage/i;
export const LABELS = { needs: 'needs-stories', all: 'has-all-stories', groomed: 'all-groomed', bucket: 'bucket' };

export function adfText(n) {
  if (!n) return '';
  if (typeof n === 'string') return n;
  if (n.text) return n.text;
  const sep = ['paragraph', 'heading', 'listItem', 'tableRow', 'codeBlock'].includes(n.type) ? '\n' : '';
  return (n.content || []).map(adfText).join('') + sep;
}

const url = k => `https://${JIRA_SITE}/browse/${k}`;
const dayOf = s => s ? new Date(s + 'T12:00:00').getTime() : null;

export function storyLevel(s, usesPoints) {
  const f = s.fields || {};
  const status = f.status?.name || '', cat = f.status?.statusCategory?.key;
  if (cat === 'done') return { level: 'done', reasons: [], gaps: [] };
  const reasons = [], gaps = [];
  const text = adfText(f.description).trim();
  if (PRE.includes(status)) reasons.push(status === 'Needs More Info' ? 'needs more info' : 'not groomed');
  if (text.length < 40) reasons.push(text ? 'description is a stub' : 'no description');
  if (usesPoints && !PRE.includes(status) && !POINTS.some(p => f[p] != null)) gaps.push('no estimate');
  const active = !PRE.includes(status) && !READY.includes(status);

  return { level: active ? 'active' : reasons.length ? 'thin' : 'ready', reasons, gaps };
}

export function epicStage(e, stories) {
  const f = e.fields || {};
  if (f.status?.statusCategory?.key === 'done') return 'shipped';
  const open = stories.filter(s => s.level !== 'done');
  if (stories.some(s => s.level === 'active' || s.level === 'done') && open.length) return 'flight';
  if (stories.length && !open.length) return 'flight';
  const all = (f.labels || []).includes(LABELS.all);
  if (all && stories.length && !stories.some(s => s.level === 'thin')) return 'ready';
  if (all) return 'scoped';
  return AC_RE.test(adfText(f.description)) ? 'defined' : 'stub';
}

export function readinessOf(labels = []) {
  return labels.includes(LABELS.bucket) ? 'bucket' : labels.includes(LABELS.all) ? 'all' : labels.includes(LABELS.needs) ? 'needs' : null;
}
export function setReadiness(labels = [], choice, stories = []) {
  if (!['needs', 'all', 'bucket'].includes(choice)) throw new Error('Unknown readiness');
  const ours = [LABELS.needs, LABELS.all, LABELS.groomed, LABELS.bucket];
  const groomed = stories.length > 0 && !stories.some(s => s.level === 'thin');
  const add = choice === 'needs' ? [LABELS.needs] : choice === 'bucket' ? [LABELS.bucket] : [LABELS.all, ...(groomed ? [LABELS.groomed] : [])];
  return [...labels.filter(l => !ours.includes(l)), ...add];
}

export function labelNote(labels, bucketByName, stories) {
  const r = readinessOf(labels);
  if (!r) return bucketByName ? 'Looks like a standing bucket but has no bucket label' : 'No readiness label in Jira yet';
  if (r === 'all' && setReadiness(labels, 'all', stories).includes(LABELS.groomed) !== labels.includes(LABELS.groomed)) return 'all-groomed is out of date';
  return '';
}

export function stageWhy(stage, stories, labels = []) {
  const n = { thin: 0, ready: 0, active: 0, done: 0 }; stories.forEach(s => n[s.level]++);
  const started = n.active + n.done, open = stories.length - n.done;
  return {
    shipped: 'Done in Jira',
    flight: open ? `${started} of ${stories.length} stories started or done` : `All ${stories.length} stories are done; the epic is still open`,
    ready: `has-all-stories, and all ${stories.length} stories are groomed`,
    scoped: `has-all-stories, but ${n.thin} ${n.thin === 1 ? 'story still needs' : 'stories still need'} definition`,
    defined: 'The description says what done means; no has-all-stories label yet',
    stub: `No definition of done in the description${stories.length ? `; ${stories.length} stories so far` : '; no stories yet'}`,
    bucket: labels.includes(LABELS.bucket) ? 'Labeled bucket: worked down, no fixed target' : 'Named like a standing bucket',
  }[stage] || '';
}

export function build({ versions = [], sprints = [], epics = [], issues = [], now = Date.now() }) {
  const today = new Date(new Date(now).toDateString()).getTime();

  const live = versions.filter(v => !v.archived && !v.released && v.releaseDate)
    .filter(v => { const d = dayOf(v.releaseDate); return d >= today - OVERDUE_DAYS * DAY && d <= today + WINDOW_DAYS * DAY; });
  const byDate = new Map();
  for (const v of live.sort((a, b) => a.releaseDate.localeCompare(b.releaseDate))) {
    if (!byDate.has(v.releaseDate)) byDate.set(v.releaseDate, { id: v.releaseDate, date: v.releaseDate, versions: [] });
    byDate.get(v.releaseDate).versions.push({ id: v.id, name: v.name, description: v.description || '' });
  }
  const cols = [...byDate.values()].map(c => {
    const days = Math.round((dayOf(c.date) - today) / DAY);
    return { ...c, days, overdue: days < 0 };
  });
  const colOfVersion = new Map(); for (const c of cols) for (const v of c.versions) colOfVersion.set(v.id, c.id);

  const groomedish = issues.filter(i => READY.includes(i.fields?.status?.name));
  const usesPoints = groomedish.length > 0 && groomedish.filter(i => POINTS.some(p => i.fields[p] != null)).length / groomedish.length >= 0.2;

  const stories = issues.map(i => {
    const f = i.fields || {};
    const { level, reasons, gaps } = storyLevel(i, usesPoints);
    const vs = (f.fixVersions || []).filter(v => colOfVersion.has(v.id));
    const col = vs.map(v => colOfVersion.get(v.id)).sort()[0] || null;
    const sprint = (f[SPRINT_FIELD] || []).filter(x => x.state !== 'closed').pop();
    return {
      key: i.key, url: url(i.key), summary: f.summary || '', type: f.issuetype?.name || '', status: f.status?.name || '',
      assignee: f.assignee?.displayName || '', epic: f.parent?.key || null, labels: f.labels || [],
      col, versions: (f.fixVersions || []).map(v => v.name), unscheduled: !(f.fixVersions || []).length,
      sprint: sprint?.name || '', level, reasons, gaps, updated: f.updated,
    };
  });

  const risk = (col, n) => { if (!n) return ''; const c = cols.find(x => x.id === col); return !c ? '' : c.days <= RED_DAYS ? 'red' : c.days <= AMBER_DAYS ? 'amber' : ''; };
  const cellsFor = list => Object.fromEntries(cols.map(c => {
    const in_ = list.filter(s => s.col === c.id);
    const n = { thin: 0, ready: 0, active: 0, done: 0 }; in_.forEach(s => n[s.level]++);
    return [c.id, { ...n, total: in_.length, risk: risk(c.id, n.thin) }];
  }).filter(([, v]) => v.total));
  const tally = list => { const n = { thin: 0, ready: 0, active: 0, done: 0 }; list.forEach(s => n[s.level]++); return n; };

  const rows = epics.map(e => {
    const f = e.fields || {};
    const mine = stories.filter(s => s.epic === e.key);

    const byName = !(f.labels || []).includes('roadmap') && BUCKET_RE.test(f.summary || '');
    const bucket = (f.labels || []).includes(LABELS.bucket) || byName;
    const stage = bucket ? 'bucket' : epicStage(e, mine);
    const inWindow = mine.filter(s => s.col);
    const first = inWindow.map(s => s.col).sort()[0] || null;
    return {
      key: e.key, url: url(e.key), summary: f.summary || '', status: f.status?.name || '', labels: f.labels || [],
      updated: f.updated, roadmap: (f.labels || []).includes('roadmap'), bucket, stage, first,
      cells: cellsFor(mine), counts: tally(mine), stories: mine.length,
      unscheduled: mine.filter(s => s.unscheduled && s.level !== 'done').length,
      readiness: readinessOf(f.labels || []), why: stageWhy(stage, mine, f.labels || []),
      note: stage === 'shipped' ? '' : labelNote(f.labels || [], byName, mine),
    };
  }).sort((a, b) => (a.first || '9') .localeCompare(b.first || '9') || (b.roadmap - a.roadmap) || a.key.localeCompare(b.key));

  const loose = stories.filter(s => !s.epic);
  const looseRow = { key: null, summary: 'No epic', cells: cellsFor(loose), counts: tally(loose), stories: loose.length, unscheduled: loose.filter(s => s.unscheduled && s.level !== 'done').length };

  const used = new Set(stories.map(s => s.col).filter(Boolean));
  for (let i = cols.length - 1; i >= 0; i--) if (cols[i].overdue && !used.has(cols[i].id)) cols.splice(i, 1);
  const colIdx = new Map(cols.map((c, i) => [c.id, i]));
  const thin = stories.filter(s => s.level === 'thin')
    .sort((a, b) => (a.col ? colIdx.get(a.col) : 999) - (b.col ? colIdx.get(b.col) : 999) || a.key.localeCompare(b.key));
  const queue = [...cols.map(c => ({ col: c.id, items: thin.filter(s => s.col === c.id) })), { col: null, items: thin.filter(s => !s.col) }]
    .filter(g => g.items.length);
  const needStories = rows.filter(r => ['stub', 'defined'].includes(r.stage) && (r.first || r.roadmap))
    .map(r => ({ key: r.key, url: r.url, summary: r.summary, stage: r.stage, first: r.first, stories: r.stories }));

  const sp = sprints.map(s => ({ id: s.id, name: s.name, state: s.state, start: (s.startDate || '').slice(0, 10), end: (s.endDate || '').slice(0, 10) }));
  return { at: new Date(now).toISOString(), cols, rows, loose: looseRow, queue, needStories, sprints: sp, usesPoints,
    totals: { epics: rows.length, stories: stories.filter(s => s.level !== 'done').length, thin: thin.length, noEpic: loose.filter(s => s.level !== 'done').length },
    stories: Object.fromEntries(stories.map(s => [s.key, s])) };
}

async function searchAll(jql, fields, o) {
  const out = []; let token;
  for (let page = 0; page < 15; page++) {
    const r = await call('/rest/api/3/search/jql', { ...o, method: 'POST', body: { jql, fields, maxResults: 100, ...(token ? { nextPageToken: token } : {}) } });
    out.push(...(r.issues || []));
    if (r.isLast !== false || !r.nextPageToken) break;
    token = r.nextPageToken;
  }
  return out;
}

export function mergeDelta({ epics, issues }, changed, unreleased = new Set()) {
  const E = new Map(epics.map(e => [e.key, e])), I = new Map(issues.map(i => [i.key, i]));
  for (const x of changed) {
    const f = x.fields || {}, done = f.status?.statusCategory?.key === 'done';

    const held = E.get(x.key) || I.get(x.key);
    if (held && Date.parse(held.fields?.updated) > Date.parse(f.updated)) continue;
    E.delete(x.key); I.delete(x.key);
    if (f.issuetype?.name === 'Epic') { if (!done) E.set(x.key, x); continue; }
    if (f.issuetype?.subtask) continue;
    if (!done || (f.fixVersions || []).some(v => unreleased.has(v.id))) I.set(x.key, x);
  }
  return { epics: [...E.values()].sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true })), issues: [...I.values()] };
}

const FULL_EVERY = 30 * 60000;
let cache = null;

export async function planning({ fresh = false, full = false, ...o } = {}) {
  if (cache && !fresh && Date.now() - cache.at < 300000) return cache.data;
  const a = o.auth || await auth(); o = { ...o, auth: a };
  const startedAt = Date.now();
  const meta = () => Promise.all([
    call(`/rest/api/3/project/${PROJECT}/versions`, o),
    call(`/rest/agile/1.0/board/${BOARD}/sprint?state=active,future`, o).then(r => r.values || []).catch(() => []),
  ]);
  let raw, changed = null;
  if (cache?.raw && !full && startedAt - cache.fullAt < FULL_EVERY) {
    const mins = Math.ceil((startedAt - cache.readAt) / 60000) + 2;
    const [[versions, sprints], delta] = await Promise.all([meta(),
      searchAll(`project = ${PROJECT} AND updated >= -${mins}m ORDER BY key`, FIELDS, o)]);
    const unreleased = new Set(versions.filter(v => !v.released).map(v => v.id));
    raw = { versions, sprints, ...mergeDelta(cache.raw, delta, unreleased) };
    changed = delta.length;
  } else {
    const [[versions, sprints], epics, issues] = await Promise.all([meta(),
      searchAll(`project = ${PROJECT} AND issuetype = Epic AND statusCategory != Done ORDER BY key`, ['summary', 'status', 'labels', 'description', 'updated'], o),
      searchAll(`project = ${PROJECT} AND issuetype != Epic AND issuetype not in subTaskIssueTypes() AND (statusCategory != Done OR fixVersion in unreleasedVersions()) ORDER BY key`, FIELDS, o),
    ]);
    raw = { versions, sprints, epics, issues };
  }
  const data = { ...build(raw), changed };
  cache = { at: Date.now(), readAt: startedAt, fullAt: changed == null ? startedAt : cache.fullAt, raw, data };
  return data;
}

export const forget = () => { if (cache) cache.at = 0; };

export async function readiness({ key, choice, seen }, o = {}) {
  const data = await planning(o);
  const stories = Object.values(data.stories).filter(s => s.epic === key);
  const now = await call(`/rest/api/3/issue/${key}?fields=labels,updated`, { ...o, auth: o.auth || await auth() });
  if (seen && now.fields.updated !== seen) throw new Error(`${key} changed in Jira since the page loaded. Refresh and pick again.`);
  const labels = setReadiness(now.fields.labels || [], choice, stories);
  const t = await save(key, { labels }, now.fields.updated, o);

  const e = cache?.raw?.epics.find(x => x.key === key);
  if (e) { e.fields = { ...e.fields, labels: t.labels, updated: t.updated }; cache.data = { ...build(cache.raw), changed: null }; }
  const row = cache?.data?.rows.find(r => r.key === key) || null;
  return { ok: true, key, labels: t.labels, row };
}

export const epicTexts = () => Object.fromEntries((cache?.raw?.epics || []).map(e => [e.key, adfText(e.fields?.description).replace(/\s+/g, ' ').trim()]));
