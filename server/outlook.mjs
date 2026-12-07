import fs from 'node:fs';
import path from 'node:path';
import { planning, epicTexts } from './planning.mjs';
import { DATA, MODELS } from './config.mjs';
import { S, str, arr, LEAN_READ_ONLY } from './jobkit.mjs';
import { ME, HE_CAP, HIS, HIMSELF, IS } from './rig.mjs';

const FILE = path.join(DATA, 'outlook.json');
const RED_DAYS = 21;
const readState = (file = FILE) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
const writeState = (s, file = FILE) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(s, null, 1)); };

export const CONF = {
  attention: 'Needs attention',
  defining: 'Being defined',
  track: 'On track',
  ready: 'Ready',
};

export function confidence(row, stories, cols) {
  const col = id => cols.find(c => c.id === id);
  const open = stories.filter(s => s.level !== 'done');
  const late = open.filter(s => col(s.col)?.overdue);
  const thin = open.filter(s => s.level === 'thin');
  const soonThin = thin.filter(s => col(s.col) && col(s.col).days <= RED_DAYS);
  if (late.length) return { level: 'attention', why: `${late.length} open in ${[...new Set(late.map(s => col(s.col).versions.map(v => v.name).join(' + ')))].join(', ')}, whose date has passed` };
  if (soonThin.length) return { level: 'attention', why: `${soonThin.length} ${soonThin.length === 1 ? 'story needs' : 'stories need'} definition for a release under 3 weeks out` };
  if (thin.length) return { level: 'defining', why: `${thin.length} ${thin.length === 1 ? 'story needs' : 'stories need'} definition` };
  if (row.readiness === 'needs') return { level: 'defining', why: 'Marked needs-stories: more stories to come' };
  if (row.readiness === 'all') return { level: 'ready', why: 'Every scheduled story is groomed or further, and it has all its stories' };
  return { level: 'track', why: 'Scheduled stories are groomed or under way' };
}

const monthOf = d => new Date(d + 'T12:00:00').toLocaleString('en-US', { month: 'long', year: 'numeric' });
const short = d => new Date(d + 'T12:00:00').toLocaleString('en-US', { month: 'short', day: 'numeric' });

export function build(d, state = {}, now = Date.now()) {
  const lines = state.lines || {}, ai = state.ai || {}, hidden = state.hidden || {}, moved = state.months || {};
  const all = Object.values(d.stories);
  const items = [], next = [], ongoing = [];
  for (const r of d.rows) {
    const mine = all.filter(s => s.epic === r.key && s.col);
    if (r.bucket) { const open = mine.filter(s => s.level !== 'done').length; if (open) ongoing.push({ key: r.key, summary: r.summary, open }); continue; }
    if (!mine.length) { if (r.roadmap) next.push({ key: r.key, url: r.url, summary: r.summary, line: lines[r.key] || ai[r.key] || '', hidden: !!hidden[r.key], stage: r.stage }); continue; }
    const open = mine.filter(s => s.level !== 'done');
    const dates = [...new Set((open.length ? open : mine).map(s => s.col))].sort();
    const c = confidence(r, mine, d.cols);
    items.push({
      key: r.key, url: r.url, summary: r.summary, roadmap: r.roadmap, hidden: !!hidden[r.key],
      line: lines[r.key] || ai[r.key] || '', edited: !!lines[r.key], drafted: !lines[r.key] && !!ai[r.key],
      first: dates[0], lands: dates[dates.length - 1], month: moved[r.key] || null, dates: dates.map(short), conf: c.level, why: c.why,
      counts: { stories: mine.length, done: mine.filter(s => s.level === 'done').length },
    });
  }

  const thisMonth = new Date(now).toISOString().slice(0, 7);
  const groups = new Map();
  items.sort((a, b) => a.lands.localeCompare(b.lands) || (b.roadmap - a.roadmap) || a.key.localeCompare(b.key));
  for (const it of items) {

    const ym = it.month || (it.lands.slice(0, 7) < thisMonth ? thisMonth : it.lands.slice(0, 7));
    if (!groups.has(ym)) groups.set(ym, { month: monthOf(ym + '-15'), ym, items: [] });
    groups.get(ym).items.push(it);
  }
  const loose = all.filter(s => !s.epic && s.col && s.level !== 'done').length;
  const order = [...groups.values()].sort((a, b) => a.ym.localeCompare(b.ym));
  return {
    at: d.at, months: order, next, ongoing, loose,
    lede: state.lede ?? state.aiLede ?? '', ledeDrafted: state.lede == null && !!state.aiLede,
    decisions: state.decisions || '', draftedAt: state.draftedAt || null,
    suggestions: suggestions(items, d),
  };
}

function suggestions(items, d) {
  const out = [];
  for (const c of d.cols.filter(c => c.overdue)) out.push(`${c.versions.map(v => v.name).join(' + ')} was dated ${short(c.date)} and still has open work: set a new date?`);
  for (const it of items.filter(i => i.conf === 'attention' && !i.hidden)) out.push(`${it.summary}: ${it.why}.`);
  return out;
}

const draftSchema = S({ lede: str, items: arr(S({ key: str, line: str })) });

export function draftPrompt(o, d, texts) {
  const all = Object.values(d.stories);
  const epics = [...o.months.flatMap(m => m.items), ...o.next].map(it => ({
    key: it.key, title: it.summary, lands: it.lands ? short(it.lands) : 'not scheduled', readiness: it.conf ? CONF[it.conf] : 'not scheduled',
    description: (texts[it.key] || '').slice(0, 700),
    stories: all.filter(s => s.epic === it.key && s.level !== 'done').slice(0, 25).map(s => s.summary),
  }));
  return `${LEAN_READ_ONLY}
${ME} is the product manager at the company. ${HE_CAP} ${IS} sending ${HIS} CEO and manager, your manager, a short outlook of what the product is getting in the next few months.
For EVERY epic below (${epics.length} of them, scheduled or not; return one item per key) write "line": what the customer or the business gets, in plain words, 6–16 words, no ticket jargon, no dates, no readiness (those are shown separately), no hype. Start with the thing, not a verb like "Enable". E.g. "Staff can check containers out for customers at the counter, without a student account."
Then "lede": 1–2 sentences summing up the next few months for your manager: the headline milestones, plainly. No dates beyond month names. No risk talk (${ME} adds that ${HIMSELF}).
Use only what's below; when an epic's purpose is unclear, write the closest plain line you can from its title.

Epics:
${JSON.stringify(epics)}`;
}

export async function draft({ runAgent, file = FILE } = {}) {
  const d = await planning();
  const o = build(d, readState(file));
  const r = await runAgent({ kind: 'fetch', title: 'Outlook lines for your manager', model: MODELS.plan, maxTurns: 3, noAsk: true, lean: true, prompt: draftPrompt(o, d, epicTexts()), schema: draftSchema });
  const keys = new Set([...o.months.flatMap(m => m.items), ...o.next].map(i => i.key));
  const st = readState(file);
  st.ai = { ...(st.ai || {}), ...Object.fromEntries((r.structured?.items || []).filter(x => keys.has(x.key) && x.line).map(x => [x.key, String(x.line).trim().slice(0, 200)])) };
  if (r.structured?.lede) st.aiLede = String(r.structured.lede).trim().slice(0, 600);
  st.draftedAt = new Date().toISOString(); st.runId = r.runId;
  writeState(st, file);
  return build(d, st);
}

export async function outlook({ fresh = false, file = FILE } = {}) {
  return build(await planning({ fresh }), readState(file));
}

export async function edit({ key, line, hide, month, lede, decisions }, { file = FILE } = {}) {
  const st = readState(file);
  if (key != null && !/^[A-Z][A-Z0-9]+-\d+$/.test(String(key))) throw new Error('Bad key');
  if (key && line !== undefined) { st.lines = { ...(st.lines || {}) }; const v = String(line || '').trim().slice(0, 300); if (v) st.lines[key] = v; else delete st.lines[key]; }
  if (key && hide !== undefined) { st.hidden = { ...(st.hidden || {}) }; if (hide) st.hidden[key] = true; else delete st.hidden[key]; }
  if (key && month !== undefined) { st.months = { ...(st.months || {}) }; if (/^\d{4}-\d\d$/.test(String(month))) st.months[key] = month; else delete st.months[key]; }
  if (lede !== undefined) { const v = String(lede ?? '').trim().slice(0, 1000); if (v) st.lede = v; else delete st.lede; }
  if (decisions !== undefined) st.decisions = String(decisions || '').slice(0, 4000);
  writeState(st, file);
  return outlook({ file });
}
