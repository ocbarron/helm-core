import { LEGACY, legacyKey } from './model.mjs';

let getStore = null;
const store = async () => {
  if (!getStore) ({ db: getStore } = await import('./shadow.mjs'));
  return getStore();
};

const clip = (v, n = 2000) => { const s = typeof v === 'string' ? v : JSON.stringify(v ?? null); return s.length > n ? s.slice(0, n) + '…' : s; };

export async function record({ system, what, target = null, by, how, input = null, result = null, ok = true, runId = null }, { db = null } = {}) {
  try {
    const s = db || await store();
    if (!s) return false;
    await s.tx(async t => {
      const entity = target ? await t.resolve({ ...LEGACY, external_id: legacyKey(target) }) : null;
      t.event('action.ran', entity, { system, what, target, by, how, ok, input: clip(input), result: clip(result, 1000) }, { principal: by === 'owner' ? 'owner' : 'claude', run_id: runId });
    });
    return true;
  } catch (e) { console.error('[actions] record', e.message); return false; }
}

export function systemOf(tool, app) {
  if (app) return String(app).toLowerCase();
  const m = String(tool).match(/^mcp__([^_]+(?:_[^_]+)*)__/);
  return m ? m[1] : ['Bash', 'Write', 'Edit', 'NotebookEdit'].includes(tool) ? 'mac' : tool;
}

export async function recent(limit = 50, { db = null } = {}) {
  const s = db || await store();
  if (!s) return [];
  return s.db.prepare("SELECT at, entity_id, principal, data FROM event WHERE kind = 'action.ran' ORDER BY seq DESC LIMIT ?").all(limit)
    .map(r => ({ at: r.at, entity: r.entity_id, by: r.principal, ...JSON.parse(r.data) }));
}
