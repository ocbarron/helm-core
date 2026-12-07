import { cardKey, timeOf } from './keys.mjs';

const RANK = { reply: 3, know: 2, done: 1 };

function combine(a, b) {
  const [win, lose] = (RANK[b.box] || 0) > (RANK[a.box] || 0) || ((RANK[b.box] || 0) === (RANK[a.box] || 0) && timeOf(b) > timeOf(a)) ? [b, a] : [a, b];
  const newest = timeOf(a) >= timeOf(b) ? a : b;
  return {
    ...win, time: newest.time, lastAt: newest.lastAt,
    important: !!(a.important || b.important),
    refs: [...new Set([...(win.refs || []), ...(lose.refs || [])])],
    count: (a.count || 1) + (b.count || 1),
  };
}

export function keyed(cards) {
  const out = new Map();
  for (const c of cards || []) {
    const id = cardKey(c);
    const card = { ...c, id, lastAt: c.lastAt || c.time };
    out.set(id, out.has(id) ? combine(out.get(id), card) : card);
  }
  return [...out.values()];
}

export function merge(prev, fresh, { producer = 'sonnet' } = {}) {
  const before = new Map();
  for (const p of keyed(prev)) before.set(p.id, p);
  let reused = 0;
  const added = [];
  const messages = keyed(fresh).map(m => {
    const p = before.get(m.id);
    if (p && timeOf(p) && timeOf(p) === timeOf(m)) { reused++; return p; }
    const card = { ...m, producer: { box: producer, important: producer, area: producer, todoist: producer, text: producer, ...(m.producer || {}) } };
    if (!p) added.push(card);
    if (p?.movedBy === 'owner') return { ...card, box: p.box, movedBy: 'owner', producer: { ...card.producer, box: 'owner' }, unread: p.unread };
    return { ...card, unread: p ? p.unread : card.box !== 'done' };
  });
  return { messages, added, reused };
}
