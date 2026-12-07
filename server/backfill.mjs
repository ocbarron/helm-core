import { convertLegacyPair } from './model.mjs';
import { entityForKey as entityFor } from './ingest.mjs';

const OWNER = 'owner';
const VERDICT = { confirm: 'confirmed', remove: 'removed' };

export const splitPair = id => { const i = id.indexOf('|'); return [id.slice(0, i), id.slice(i + 1)]; };

export async function backfill(store, state) {
  return store.sync({ source: 'helm', account: 'legacy', scope: { backfill: ['decisions', 'linkEdits', 'inbox moves'] } }, async t => {
    const n = { dispositions: 0, overrides: 0, answers: 0 };
    for (const [key, d] of Object.entries(state.decisions || {})) {
      if (!d?.status || !d.date || !d.at) throw new Error(`malformed decision ${key}`);
      const r = await t.disposition({ principal: OWNER, entity_id: await entityFor(t, key), scope: `plan:${d.date}`, choice: d.status, until: d.when ?? null, reason: d.reason ?? null, at: d.at });
      if (r.created) n.dispositions++;
    }
    for (const [pair, e] of Object.entries(state.linkEdits || {})) {
      const verdict = VERDICT[e?.action];
      if (!verdict || !pair.includes('|')) throw new Error(`malformed link edit ${pair}`);
      const [k1, k2] = splitPair(pair);
      const { a, rel, b } = convertLegacyPair(k1, k2);
      const ida = await entityFor(t, a), idb = await entityFor(t, b);

      if ((await t.overridesOn(ida, idb)).some(o => o.at >= e.at)) continue;
      if (await t.override({ a: ida, rel, b: idb, verdict, why: null, by: OWNER, at: e.at })) n.overrides++;
    }
    for (const m of state.inbox?.messages || []) {
      if (m.movedBy !== 'owner') continue;
      const r = await t.judgment({
        entity_id: await entityFor(t, `msg:${m.id}`), question: 'inbox_box', input_rev: `legacy:${m.time || ''}`,
        answer: m.box, p: 1, producer: OWNER, state: 'selected', created_at: state.inbox.fetchedAt || m.time,
      });
      if (r.created) n.answers++;
    }
    return n;
  });
}
