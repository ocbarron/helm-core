import { LEGACY } from './model.mjs';
import { ME } from './rig.mjs';

const TYPE = { task: 'Task', plan_entry: 'Plan task', message: 'Message', meeting: 'Meeting', roadmap_item: 'Roadmap area', person: 'Person', doc: 'Doc', project: 'Project' };
const SOURCE = { todoist: 'Todoist', jira: 'Jira', gcal: 'Google Calendar', inbox: 'Helm\'s inbox run', vault: 'the vault\'s roadmap', helm: 'Helm' };
const MSG_SRC = { slack: 'Slack', gmail: 'Gmail', jira: 'Jira email', hubspot: 'HubSpot', granola: 'Granola' };

export const REL = {
  about: ['Is about', 'Talked about in'],
  mentions: ['Mentions', 'Mentioned by'],
  part_of: ['Part of', 'Includes'],
  prep_for: ['Prep for', 'Prepped by'],
  related: ['Related to', 'Related to'],
  evidence: ['Backed by', 'Backs up'],
  merged_into: ['Merged into', 'Merged from'],
};
export const PRODUCER = {
  'code:jira-key-in-text': 'Helm\'s rule: the text names this ticket',
  'code:inbox-todoist-match': 'Helm\'s rule: the inbox matched this task',
  'code:plan': 'Helm\'s rule, reading today\'s plan',
  'code:roadmap-ticket': 'Helm\'s rule: the roadmap lists this ticket',
  'code:roadmap-match': 'Helm\'s rule: words match the roadmap area',
  'model:inbox': 'Claude, in the inbox run',
  'model:plan': 'Claude, writing the day\'s plan',
  'model:overview': 'Claude, in the roadmap overview',
};
const producerKind = p => (p.startsWith('code:') ? 'code' : p.startsWith('model:') ? 'claude' : 'other');
const producerLabel = p => PRODUCER[p] || (producerKind(p) === 'claude' ? `Claude (${p.slice(6)})` : p);
const CHOICE = { done: 'Done', dropped: 'Not relevant', later: 'Snoozed', accepted: 'Kept in the plan', irrelevant: 'Not relevant' };
const ORDER = { roadmap_item: 0, task: 1, meeting: 2, message: 3, plan_entry: 4 };

const pairKey = (x, y) => (x < y ? x + '|' + y : y + '|' + x);

function keyFrom(e, aliases) {
  const legacy = aliases.filter(a => a.kind === 'legacy_key');
  if (e?.type === 'message' && e.ext?.inbox_id && legacy.some(a => a.external_id === `msg:${e.ext.inbox_id}`)) return `msg:${e.ext.inbox_id}`;
  const shown = new Set(aliases.filter(a => a.kind !== 'legacy_key' && a.strength === 'provisional').map(a => a.external_id));
  let key = null;
  for (const a of legacy) { const id = a.external_id.slice(a.external_id.indexOf(':') + 1); if (!key || shown.has(id)) key = a.external_id; }
  return key || `helm:${e.id}`;
}

export async function resolveKey(store, key) {
  key = String(key || '');
  if (key.startsWith('helm:')) return (await store.entity(key.slice(5))) ? key.slice(5) : null;
  return store.resolve({ ...LEGACY, external_id: key });
}

export async function bearings(store, key, { nearby: nearbyCap = 12, perHop = 4 } = {}) {
  const id = await resolveKey(store, key);
  if (!id) return null;
  const e = await store.entity(id);
  if (!e) return null;

  const runs = await store.runs({ complete: 1 });
  const runById = new Map(runs.map(r => [r.id, r]));
  const latest = new Map();
  for (const r of runs) latest.set(r.source + '|' + r.account, r);
  const current = new Set([...latest.values()].map(r => r.id));
  const asOf = runs.reduce((m, r) => (r.ended_at && r.ended_at > m ? r.ended_at : m), '') || null;

  const ticket = x => x.source === 'jira' && x.type !== 'message';
  const refOnly = x => !!x.stub && !x.last_seen_run && !ticket(x);
  const hiddenWhy = x => {
    if (ticket(x)) return null;
    if (refOnly(x)) return 'Helm has only seen it named somewhere, never fetched it';
    if (x.last_seen_run && !current.has(x.last_seen_run)) {
      const r = runById.get(x.last_seen_run);
      return x.type === 'plan_entry' ? 'It was in an older plan, not the latest one'
        : `It wasn't in ${SOURCE[r?.source] || 'its source'}'s latest fetch (done, or outside the window)`;
    }
    return null;
  };

  const ents = new Map([[id, e]]), keys = new Map();
  const ent = async x => { if (!ents.has(x)) ents.set(x, await store.entity(x)); return ents.get(x); };
  const keyOf = async x => { if (!keys.has(x)) keys.set(x, keyFrom(await ent(x), await store.aliases(x))); return keys.get(x); };
  const brief = async x => {
    const o = await ent(x);
    if (!o) return { id: x, key: `helm:${x}`, type: null, title: '(gone from the store)', onScreen: false };
    const why = hiddenWhy(o);
    return { id: x, key: await keyOf(x), type: o.type, typeLabel: TYPE[o.type] || o.type, title: o.title, href: o.href || null, source: o.source, src: o.ext?.src || null, stub: !!o.stub, date: o.ext?.date || null, onScreen: !why, hiddenWhy: why };
  };

  const aliases = await store.aliases(id);
  const events = await store.events({ entity_id: id });
  const firstSync = events.find(v => v.kind === 'entity.synced');
  const lastRun = e.last_seen_run ? runById.get(e.last_seen_run) : null;
  const latestOfSource = lastRun ? latest.get(lastRun.source + '|' + lastRun.account) : null;
  const selfHidden = hiddenWhy(e);
  const entity = {
    id, key: await keyOf(id), type: e.type, typeLabel: TYPE[e.type] || e.type, title: e.title,
    source: e.source, sourceLabel: e.type === 'message' && MSG_SRC[e.ext?.src] ? `${MSG_SRC[e.ext.src]}, via ${SOURCE.inbox}` : e.type === 'plan_entry' ? 'Helm\'s day plan (Claude wrote this row)' : SOURCE[e.source] || e.source,
    sourceStatus: e.source_status, status: e.status, due: e.due, startsAt: e.starts_at, endsAt: e.ends_at, href: e.href || null,
    stub: !!e.stub, refOnly: !!e.stub && !e.last_seen_run, gone: e.gone_at || null,
    firstSeen: firstSync?.at || events[0]?.at || null, lastSeen: lastRun ? lastRun.ended_at || lastRun.started_at : null,
    inLatestFetch: lastRun ? current.has(lastRun.id) : null, latestFetchAt: latestOfSource ? latestOfSource.ended_at || latestOfSource.started_at : null,
    onScreen: !selfHidden, hiddenWhy: selfHidden,

    facts: factsOf(e),
  };
  const written = e.type === 'plan_entry' ? { by: 'Claude, writing the plan for ' + (e.ext?.date || 'that day'), why: e.ext?.why || null, next: e.ext?.next || null, mins: e.ext?.mins ?? null } : null;

  const asserted = [...await store.assertions({ a: id }), ...await store.assertions({ b: id })];
  const overrides = (await store.overrides()).filter(o => o.a === id || o.b === id);

  const history = new Map();
  for (const a of new Set(asserted.map(x => x.a))) {
    for (const v of await store.events({ entity_id: a })) {
      if (v.kind !== 'edge.asserted' && v.kind !== 'edge.withdrawn') continue;
      const h = history.get(v.data?.id) || {};
      if (v.kind === 'edge.asserted') { h.since ??= v.at; h.reasserted = v.at; } else { h.withdrawnAt = v.at; h.withdrawnWhy = v.data?.reason || null; }
      history.set(v.data?.id, h);
    }
  }
  const removedPair = new Map();
  for (const o of overrides) if (o.verdict === 'removed') { const k = pairKey(o.a, o.b); if (!removedPair.has(k) || o.at > removedPair.get(k).at) removedPair.set(k, o); }
  const groups = new Map();
  const group = (a, rel, b) => {
    const k = [a, rel, b].join('|');
    if (!groups.has(k)) groups.set(k, { a, rel, b, by: [], override: null });
    return groups.get(k);
  };
  for (const x of asserted) {
    const h = history.get(x.id) || {};
    group(x.a, x.rel, x.b).by.push({
      producer: x.producer, kind: producerKind(x.producer), label: producerLabel(x.producer), scope: x.scope, why: x.why,
      evidence: x.evidence || [], confidence: x.confidence, active: !!x.active, since: h.since || null,

      withdrawnAt: x.active ? null : h.withdrawnAt || null, withdrawnWhy: x.active ? null : h.withdrawnWhy || null,
    });
  }
  for (const o of overrides) {

    const same = [...groups.values()].find(g => g.a === o.a && g.rel === o.rel && g.b === o.b)
      || [...groups.values()].find(g => pairKey(g.a, g.b) === pairKey(o.a, o.b) && g.by.length && !g.override);
    (same || group(o.a, o.rel, o.b)).override = { verdict: o.verdict, by: o.by, at: o.at, why: o.why, rel: o.rel };
  }
  const links = [];
  for (const g of groups.values()) {
    const otherId = g.a === id ? g.b : g.a;
    const other = await brief(otherId);
    const rm = removedPair.get(pairKey(g.a, g.b));
    const confirmedAt = [...overrides].filter(o => o.verdict === 'confirmed' && pairKey(o.a, o.b) === pairKey(g.a, g.b)).map(o => o.at).sort().at(-1);
    const removed = rm && !(confirmedAt && confirmedAt > rm.at);
    const confirmed = g.override?.verdict === 'confirmed' && !removed;
    const active = g.by.some(b => b.active);
    let hidden = null;
    if (removed) hidden = g.override?.verdict === 'removed' ? 'You removed this' : 'You removed the link between these two';
    else if (!confirmed && !active) {
      const last = [...g.by].sort((x, y) => String(y.withdrawnAt).localeCompare(String(x.withdrawnAt)))[0];
      hidden = g.by.every(b => b.withdrawnWhy === 'plan date passed') ? 'That day\'s plan is over'
        : `No longer suggested: ${last ? `${last.kind === 'claude' ? 'Claude' : 'Helm\'s rule'} stopped saying so${last.withdrawnAt ? ` (${last.withdrawnAt.slice(0, 10)})` : ''}` : 'nobody says so now'}`;
    }
    else if (!confirmed && selfHidden) hidden = `This item is off the screens: ${lower(selfHidden)}`;
    else if (!confirmed && other.hiddenWhy) hidden = other.hiddenWhy;
    links.push({
      rel: g.rel, dir: g.a === id ? 'out' : 'in', label: REL[g.rel]?.[g.a === id ? 0 : 1] || g.rel, other,
      by: g.by.sort((x, y) => Number(y.active) - Number(x.active) || x.kind.localeCompare(y.kind)),
      override: g.override || (removed && rm ? { verdict: 'removed', by: rm.by, at: rm.at, why: rm.why, pair: true } : null),
      confirmed, shown: !hidden, hiddenWhy: hidden,
    });
  }
  links.sort((x, y) => Number(y.shown) - Number(x.shown) || (ORDER[x.other.type] ?? 9) - (ORDER[y.other.type] ?? 9) || String(x.other.title).localeCompare(String(y.other.title)));

  const direct = new Set([id, ...links.map(l => l.other.id)]);
  const all = await store.links();
  const near = [];

  const live = links.filter(l => l.confirmed || (l.by.some(b => b.active) && l.override?.verdict !== 'removed'));
  const through = links.some(l => l.shown) ? live.filter(l => l.shown) : live;
  for (const l of through) {
    const hop = all.filter(x => (x.a === l.other.id || x.b === l.other.id) && !direct.has(x.a === l.other.id ? x.b : x.a));
    const cands = [];
    for (const x of hop) {
      const far = x.a === l.other.id ? x.b : x.a;
      cands.push({ via: { key: l.other.key, title: l.other.title, type: l.other.type }, rel: x.rel, label: REL[x.rel]?.[x.a === l.other.id ? 0 : 1] || x.rel, other: await brief(far),
        by: x.confirmed ? 'owner' : x.by.some(b => b.producer.startsWith('code:')) ? 'code' : 'claude' });
    }

    cands.sort((p, q) => (p.rel === 'part_of' ? -1 : 0) - (q.rel === 'part_of' ? -1 : 0) || (ORDER[p.other.type] ?? 9) - (ORDER[q.other.type] ?? 9) || Number(q.other.onScreen) - Number(p.other.onScreen));
    for (const c of cands.slice(0, perHop)) if (!near.some(n => n.other.id === c.other.id)) near.push(c);
  }
  near.sort((p, q) => (ORDER[p.other.type] ?? 9) - (ORDER[q.other.type] ?? 9));
  const nearby = near.slice(0, nearbyCap);

  const choicesOn = async x => (await store.rows('disposition', { entity_id: x })).sort((p, q) => (p.at < q.at ? 1 : -1)).map(d => ({
    scope: d.scope, date: d.scope.startsWith('plan:') ? d.scope.slice(5) : null, choice: d.choice, label: CHOICE[d.choice] || d.choice,
    until: d.until, reason: d.reason, at: d.at, undone: d.undone_at || null,
  }));
  const choices = await choicesOn(id);

  const aboutOf = async p => [...await store.assertions({ a: p })].filter(x => x.rel === 'about' && x.producer === 'code:plan').map(x => x.b);
  const dayChoices = async (p, date) => {
    const out = [];
    for (const t of (await aboutOf(p)).filter(t => t !== id)) for (const c of await choicesOn(t)) if (c.scope === `plan:${date}`) out.push({ ...c, on: (await brief(t)).title });
    return out;
  };
  if (e.type === 'plan_entry' && e.ext?.date) choices.push(...await dayChoices(id, e.ext.date));
  const prompts = await questions(store);
  const judgments = (await store.rows('judgment', { entity_id: id })).sort((p, q) => (p.created_at < q.created_at ? 1 : -1)).map(j => {
    const ans = parseMaybe(j.answer), dist = j.dist && typeof j.dist === 'object' ? j.dist : null;
    const score = num(ans?.score) ?? num(dist?.score);
    const factors = arr(ans?.factors) || arr(dist?.factors) || arr(ans?.reasons) || arr(dist?.reasons);
    return {
      question: j.question, prompt: prompts[j.question] || j.question, answer: ans && typeof ans === 'object' ? ans.answer ?? ans.label ?? null : j.answer,
      score, factors, p: j.p, note: j.note, producer: j.producer, by: j.producer === 'owner' ? 'You' : producerKind(j.producer) === 'code' || j.producer.startsWith('rule') ? 'A Helm rule' : j.model ? `Claude (${j.model})` : 'Claude',
      at: j.created_at, current: j.state === 'selected', state: j.state,
    };
  });

  const planIds = new Set(links.filter(l => l.other.type === 'plan_entry').map(l => l.other.id));
  if (e.type === 'plan_entry') {
    for (const l of links.filter(l => l.dir === 'out' && l.rel === 'about' && l.other.type !== 'plan_entry')) {
      for (const x of [...await store.assertions({ b: l.other.id })]) if (x.rel === 'about' && x.a !== id && (await ent(x.a))?.type === 'plan_entry') planIds.add(x.a);
    }
  }
  const plans = [];
  for (const p of planIds) {
    const pe = await ent(p);
    if (!pe) continue;
    plans.push({ ...await brief(p), date: pe.ext?.date || null, why: pe.ext?.why || null, next: pe.ext?.next || null, mins: pe.ext?.mins ?? null, choices: [...await choicesOn(p), ...await dayChoices(p, pe.ext?.date)] });
  }
  plans.sort((p, q) => String(q.date).localeCompare(String(p.date)));

  return {
    key: String(key), asOf, entity, written,
    aliases: aliases.map(a => ({ system: a.source, account: a.account, kind: a.kind, id: a.external_id, strength: a.strength })),
    links, nearby, choices, judgments, plans,
    counts: { links: links.length, shown: links.filter(l => l.shown).length, hidden: links.filter(l => !l.shown).length, nearby: near.length },
  };
}

function factsOf(e) {
  const x = e.ext || {}, f = {};
  if (e.type === 'task' && e.source === 'todoist') Object.assign(f, { labels: x.labels?.length ? x.labels : undefined, priority: e.priority ? `p${e.priority}` : undefined, description: e.body || undefined });
  if (e.type === 'task' && e.source === 'jira') Object.assign(f, { priority: x.priority || undefined, assignee: x.assignee || undefined, updated: x.updated || undefined });
  if (e.type === 'message') Object.assign(f, { from: x.who || undefined, where: x.where || undefined, time: x.time || undefined });
  if (e.type === 'meeting') Object.assign(f, { who: x.who || undefined });
  if (e.type === 'roadmap_item') Object.assign(f, { goal: x.goal || undefined, target: x.target || undefined, tickets: x.jira?.length ? x.jira : undefined, match: x.match?.length ? x.match : undefined });
  if (e.type === 'plan_entry') Object.assign(f, { date: x.date || undefined });
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined));
}
const lower = s => String(s).charAt(0).toLowerCase() + String(s).slice(1);
const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
const arr = v => (Array.isArray(v) && v.length ? v : null);
function parseMaybe(v) { if (typeof v !== 'string') return v ?? null; try { const j = JSON.parse(v); return j && typeof j === 'object' ? j : v; } catch { return v; } }

async function questions(store) {
  try { return Object.fromEntries((await store._serial(() => store.db.prepare('SELECT id, prompt FROM question').all())).map(q => [q.id, q.prompt])); }
  catch { return {}; }
}

const day = iso => (iso ? String(iso).slice(0, 16).replace('T', ' ') : '?');

export function promptText(p, { max = 9000 } = {}) {
  if (!p) return '';
  const e = p.entity, L = [];
  L.push(`${ME} is looking at Helm's Bearings for this item: everything Helm's store knows about it, as of ${day(p.asOf)}. Answer from these facts; say when something isn't in them.`);
  L.push('', `## What this is`, `${e.typeLabel}: ${e.title} (key ${e.key})`);
  if (e.sourceStatus || e.status) L.push(`Status: ${[e.sourceStatus && `${e.sourceStatus} in the source`, e.status && `${e.status} in Helm`].filter(Boolean).join(', ')}`);
  if (e.due) L.push(`Due: ${e.due}`);
  if (e.startsAt) L.push(`When: ${e.startsAt}${e.endsAt ? ' to ' + e.endsAt : ''}`);
  for (const [k, v] of Object.entries(e.facts || {})) L.push(`${k}: ${Array.isArray(v) ? v.join(', ') : String(v).slice(0, 400)}`);
  if (e.href) L.push(`Link: ${e.href}`);
  if (p.written) L.push('', `## Written by Claude (not a fact from a source)`, `${p.written.by}.`, ...(p.written.why ? [`Why: ${p.written.why}`] : []), ...(p.written.next ? [`Next: ${p.written.next}`] : []));
  L.push('', `## Where it comes from`, `From ${e.sourceLabel}. ${e.refOnly ? 'Only seen named somewhere, never fetched.' : e.stub && e.type !== 'plan_entry' ? 'A partial record: what the fetch relayed, not checked against the source itself.' : ''}`.trim());
  L.push(`First seen ${day(e.firstSeen)}; last seen ${day(e.lastSeen)}${e.inLatestFetch === false ? ' (not in the latest fetch)' : e.inLatestFetch ? ' (in the latest fetch)' : ''}.${e.hiddenWhy ? ` Off the screens: ${e.hiddenWhy}.` : ''}`);
  L.push(`Known as: ${p.aliases.map(a => `${a.system}/${a.kind} ${a.id}${a.strength === 'strong' ? '' : ' (unconfirmed)'}`).join('; ')}`);
  L.push('', `## Linked to (${p.counts.shown} shown, ${p.counts.hidden} hidden)`);
  for (const l of p.links) {
    const who = [l.confirmed ? ('' + ME + ' confirmed') : null, ...l.by.filter(b => b.active).map(b => `${b.label}${b.why ? ` ("${b.why}")` : ''}`)].filter(Boolean).join('; ') || 'nobody now';
    L.push(`- ${l.label} ${l.other.typeLabel || ''} "${l.other.title}" (${l.other.key}). By: ${who}.${l.shown ? '' : ` Hidden: ${l.hiddenWhy}${l.override?.verdict === 'removed' ? ` (${day(l.override.at)})` : ''}.`}`);
  }
  if (p.nearby.length) { L.push('', '## Nearby (two steps away)'); for (const n of p.nearby) L.push(`- via "${n.via.title}": ${n.label} ${n.other.typeLabel || ''} "${n.other.title}" (${n.other.key})`); }
  if (p.choices.length) { L.push('', ('## ' + ME + '\'s choices')); for (const c of p.choices) L.push(`- ${c.label}${c.date ? ` on the plan for ${c.date}` : ''}${c.on ? ` (recorded on "${c.on}")` : ''}${c.until ? `, until ${c.until}` : ''}${c.reason ? ` (${c.reason})` : ''}, ${day(c.at)}${c.undone ? ', later undone' : ''}`); }
  if (p.judgments.length) {
    L.push('', '## Helm\'s judgments');
    for (const j of p.judgments) L.push(`- ${j.prompt}: ${j.answer ?? '?'}${j.score != null ? ` (score ${j.score})` : ''}${j.factors ? ` because ${j.factors.map(f => (typeof f === 'string' ? f : f.label || f.why || JSON.stringify(f))).join('; ')}` : ''}. By ${j.by}, ${day(j.at)}${j.current ? '' : ' (superseded)'}`);
  }
  if (p.plans.length) {
    L.push('', '## Plan tasks about it over time (Claude wrote the why and next)');
    for (const t of p.plans) L.push(`- ${t.date}: "${t.title}"${t.why ? ` Why: ${t.why}` : ''}${t.choices.length ? ` ${ME}: ${t.choices.map(c => c.label).join(', ')}` : ''}`);
  }
  let s = L.join('\n');
  if (s.length > max) s = s.slice(0, max - 40) + '\n…(cut to fit)';
  return s;
}
