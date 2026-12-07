import { readScores } from './priority.mjs';

const STATUS_RANK = { now: 0, next: 1, later: 2 };

function strength(l) {
  if (l.confirmed) return 1.1;
  const cs = l.by.map(b => b.confidence ?? (b.producer.startsWith('code:') ? (l.rel === 'part_of' ? 1 : 0.5) : 0.3));
  return Math.max(0, ...cs);
}
function via(l) {
  const best = [...l.by].sort((x, y) => (y.confidence ?? 0) - (x.confidence ?? 0))[0];
  return {
    rel: l.rel, source: l.confirmed ? 'owner' : best?.producer.startsWith('code:') ? 'code' : 'claude',
    why: l.override?.why || (l.confirmed ? 'you confirmed it' : best?.why) || null, strength: strength(l),
  };
}
const KIND = e => (e.type === 'roadmap_item' ? 'area' : e.type === 'plan_entry' ? 'plan' : e.type === 'meeting' ? 'meeting' : e.type === 'message' ? 'message' : e.source);
const APP = e => (e.type === 'message' ? e.ext?.src || e.source : e.type === 'meeting' ? 'calendar' : e.type === 'plan_entry' ? 'helm' : e.type === 'roadmap_item' ? 'web' : e.source);

export async function roadmapView(store, opts = {}) {
  const [entities, aliases, links, runs, scores] = [await store.entities(), await store.allAliases(), await store.links(), await store.runs({ complete: 1 }), await readScores(store)];
  const byId = new Map(entities.map(e => [e.id, e]));
  const key = new Map();
  for (const a of aliases) if (a.kind === 'legacy_key' && !key.has(a.entity_id)) key.set(a.entity_id, a.external_id);
  const latest = new Map();
  for (const r of runs) latest.set(r.source + '|' + r.account, r.id);
  const current = new Set(latest.values());
  const fresh = e => e.last_seen_run && current.has(e.last_seen_run);

  const items = entities.filter(e => e.type === 'task' && (e.source === 'todoist' || e.source === 'jira') && fresh(e));
  const itemIds = new Set(items.map(e => e.id));
  const areaOk = e => e?.type === 'roadmap_item' && e.status !== 'done' && fresh(e);

  const near = new Map();
  for (const l of links) for (const [x, y] of [[l.a, l.b], [l.b, l.a]]) (near.get(x) || near.set(x, []).get(x)).push({ id: y, l });
  const neighbour = (e, l) => ({ key: key.get(e.id) || `helm:${e.id}`, kind: KIND(e), app: APP(e), title: e.title, href: e.href || null, rel: l.rel, out: l.a !== e.id, ...via(l) });
  const shown = e => e && !(e.stub && !e.last_seen_run && e.source !== 'jira') && (e.source === 'jira' && e.type !== 'message' ? true : !e.last_seen_run || fresh(e));

  const fileOrder = new Map((opts.roadmap?.areas || []).map((a, i) => [`area:${a.id}`, i]));
  const areaRows = entities.filter(areaOk).map(e => ({
    id: e.id, key: key.get(e.id), title: e.title, status: e.source_status, goal: e.ext?.goal || null, target: e.ext?.target || null, items: [],
  })).sort((a, b) => (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9) || (fileOrder.get(a.key) ?? 999) - (fileOrder.get(b.key) ?? 999) || a.title.localeCompare(b.title));
  const areaById = new Map(areaRows.map(a => [a.id, a]));
  const none = [];

  for (const e of items) {
    const ns = near.get(e.id) || [];
    const homes = ns.filter(n => areaById.has(n.id)).map(n => ({ area: areaById.get(n.id), v: via(n.l) }))
      .sort((x, y) => y.v.strength - x.v.strength || (STATUS_RANK[x.area.status] ?? 9) - (STATUS_RANK[y.area.status] ?? 9));

    const seen = new Set(), uniq = homes.filter(h => !seen.has(h.area.id) && seen.add(h.area.id));
    const sc = scores.get(e.id);
    const row = {
      id: e.id, key: key.get(e.id) || `helm:${e.id}`, kind: e.source, app: e.source, title: e.title, href: e.href || null,
      status: e.source_status || null, due: e.due || null, priority: e.source === 'jira' ? e.ext?.priority || null : e.priority,
      assignee: e.ext?.assignee || null, score: sc ? sc.score : null, factors: sc ? sc.factors : [],
      via: uniq[0] ? uniq[0].v : null, also: uniq.slice(1).map(h => h.area.title),
      links: ns.filter(n => !areaById.has(n.id) && shown(byId.get(n.id))).map(n => neighbour(byId.get(n.id), n.l)).slice(0, 8),
    };
    (uniq[0] ? uniq[0].area.items : none).push(row);
  }
  const order = (a, b) => (b.score ?? -1e9) - (a.score ?? -1e9) || String(a.due || '9').localeCompare(String(b.due || '9')) || a.title.localeCompare(b.title);
  for (const a of areaRows) a.items.sort(order);
  none.sort(order);

  const placed = [...areaRows.flatMap(a => a.items), ...none];
  const count = src => {
    const want = items.filter(e => e.source === src).map(e => e.id), got = placed.filter(x => x.kind === src).map(x => x.id);
    return { open: want.length, shown: new Set(got).size, twice: got.length - new Set(got).size, missing: want.filter(id => !got.includes(id)).length };
  };
  return { areas: areaRows, none, coverage: { todoist: count('todoist'), jira: count('jira'), scored: placed.filter(x => x.score != null).length, items: itemIds.size } };
}
