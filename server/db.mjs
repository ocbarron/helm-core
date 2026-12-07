import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite';
import { ulid, orient } from './model.mjs';
import { ME, workspaceOfSource } from './rig.mjs';

const SCHEMA_V1 = `
CREATE TABLE entity_type (
  type TEXT PRIMARY KEY, layer TEXT NOT NULL DEFAULT 'core', pack TEXT NOT NULL DEFAULT 'core',
  version INTEGER NOT NULL DEFAULT 1, label TEXT NOT NULL, attrs TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE question (
  id TEXT PRIMARY KEY, layer TEXT NOT NULL DEFAULT 'core', pack TEXT NOT NULL DEFAULT 'core',
  version INTEGER NOT NULL DEFAULT 1, applies_to TEXT NOT NULL REFERENCES entity_type(type),
  prompt TEXT NOT NULL, options TEXT NOT NULL, threshold REAL NOT NULL DEFAULT 0.8,
  tiers TEXT NOT NULL DEFAULT '["rule","fast","smart"]'
);
CREATE TABLE action (
  id TEXT PRIMARY KEY, layer TEXT NOT NULL DEFAULT 'core', pack TEXT NOT NULL DEFAULT 'core',
  version INTEGER NOT NULL DEFAULT 1, applies_to TEXT NOT NULL REFERENCES entity_type(type),
  label TEXT NOT NULL, when_expr TEXT, inputs TEXT NOT NULL DEFAULT '{}', executor TEXT NOT NULL, approval TEXT NOT NULL
);
CREATE TABLE mapping (
  id TEXT PRIMARY KEY, layer TEXT NOT NULL DEFAULT 'core', pack TEXT NOT NULL DEFAULT 'core',
  version INTEGER NOT NULL DEFAULT 1, source TEXT NOT NULL, to_type TEXT NOT NULL REFERENCES entity_type(type), spec TEXT NOT NULL
);
CREATE TABLE definition_overlay (
  def_kind TEXT NOT NULL, def_id TEXT NOT NULL, layer TEXT NOT NULL, owner TEXT NOT NULL,
  version INTEGER NOT NULL, patch TEXT NOT NULL, PRIMARY KEY (def_kind, def_id, layer, owner)
);
CREATE TABLE sync_run (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, account TEXT NOT NULL, scope TEXT NOT NULL,
  complete INTEGER NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, error TEXT, model_run TEXT
);
CREATE TABLE entity (
  id TEXT PRIMARY KEY, space TEXT NOT NULL DEFAULT 'me', type TEXT NOT NULL REFERENCES entity_type(type),
  title TEXT NOT NULL, source_status TEXT, status TEXT, due TEXT, starts_at TEXT, ends_at TEXT, all_day INTEGER,
  tz TEXT, owner TEXT REFERENCES entity(id), priority INTEGER, href TEXT, body TEXT, ext TEXT NOT NULL DEFAULT '{}',
  source TEXT NOT NULL, source_rev TEXT, stub INTEGER NOT NULL DEFAULT 0,
  last_seen_run TEXT REFERENCES sync_run(id), gone_at TEXT, updated_at TEXT NOT NULL
);
CREATE INDEX entity_space_type_status_due ON entity(space, type, status, due);
CREATE TABLE source_identity (
  source TEXT NOT NULL, account TEXT NOT NULL, kind TEXT NOT NULL, external_id TEXT NOT NULL,
  entity_id TEXT NOT NULL REFERENCES entity(id), strength TEXT NOT NULL,
  PRIMARY KEY (source, account, kind, external_id)
);
CREATE INDEX source_identity_entity ON source_identity(entity_id);
CREATE TABLE edge_assertion (
  id TEXT PRIMARY KEY, a TEXT NOT NULL REFERENCES entity(id), rel TEXT NOT NULL, b TEXT NOT NULL REFERENCES entity(id),
  producer TEXT NOT NULL, scope TEXT NOT NULL, why TEXT, evidence TEXT NOT NULL DEFAULT '[]', confidence REAL,
  run_id TEXT, generation TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (a, rel, b, producer, scope)
);
CREATE INDEX edge_assertion_a ON edge_assertion(a, rel, active);
CREATE INDEX edge_assertion_b ON edge_assertion(b, rel, active);
CREATE TABLE edge_override (
  a TEXT NOT NULL REFERENCES entity(id), rel TEXT NOT NULL, b TEXT NOT NULL REFERENCES entity(id),
  verdict TEXT NOT NULL, why TEXT, by TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (a, rel, b)
);
CREATE TABLE disposition (
  id TEXT PRIMARY KEY, principal TEXT NOT NULL, entity_id TEXT NOT NULL REFERENCES entity(id), scope TEXT NOT NULL,
  choice TEXT NOT NULL, until TEXT, reason TEXT, at TEXT NOT NULL, undone_at TEXT
);
CREATE INDEX disposition_entity ON disposition(entity_id, scope);
CREATE TABLE judgment (
  id TEXT PRIMARY KEY, entity_id TEXT NOT NULL REFERENCES entity(id), question TEXT NOT NULL REFERENCES question(id),
  question_ver INTEGER NOT NULL, input_rev TEXT NOT NULL, options TEXT NOT NULL, answer TEXT,
  p REAL CHECK (p BETWEEN 0 AND 1), dist TEXT, note TEXT, producer TEXT NOT NULL, runtime TEXT, model TEXT, run_id TEXT,
  state TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX judgment_selected ON judgment(entity_id, question, state);
CREATE TABLE action_run (
  id TEXT PRIMARY KEY, action TEXT NOT NULL REFERENCES action(id), action_ver INTEGER NOT NULL, principal TEXT NOT NULL,
  space TEXT NOT NULL, target TEXT REFERENCES entity(id), inputs TEXT NOT NULL, approval TEXT NOT NULL,
  idem_key TEXT NOT NULL UNIQUE, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, result TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE event (
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, at TEXT NOT NULL, kind TEXT NOT NULL, entity_id TEXT,
  principal TEXT NOT NULL, schema_ver INTEGER NOT NULL, data TEXT NOT NULL, run_id TEXT
);
CREATE INDEX event_entity ON event(entity_id, seq);
CREATE TABLE consumer_checkpoint (consumer TEXT PRIMARY KEY, seq INTEGER NOT NULL);
CREATE TABLE run_summary (run_id TEXT PRIMARY KEY, kind TEXT NOT NULL, runtime TEXT, model TEXT, at TEXT NOT NULL, summary TEXT);
CREATE VIRTUAL TABLE search USING fts5(entity_id UNINDEXED, space UNINDEXED, title, body, why);
CREATE TABLE access_grant (
  id TEXT PRIMARY KEY, who TEXT NOT NULL, role TEXT NOT NULL, scope TEXT NOT NULL, expires_at TEXT NOT NULL,
  revoked_at TEXT, granted_by TEXT NOT NULL, created_at TEXT NOT NULL
);
`;

const CORE_TYPES = [
  ['roadmap_item', 'Roadmap item'], ['project', 'Project'], ['task', 'Task'], ['plan_entry', 'Plan entry'],
  ['person', 'Person'], ['org', 'Organization'], ['message', 'Message'], ['meeting', 'Meeting'], ['doc', 'Doc'],
  ['decision', 'Decision'], ['context_note', 'Note'], ['session', 'Session'],
];
function seedV1(db) {
  const ins = db.prepare('INSERT INTO entity_type (type, label) VALUES (?, ?)');
  for (const [type, label] of CORE_TYPES) ins.run(type, label);
  db.prepare('INSERT INTO question (id, applies_to, prompt, options) VALUES (?, ?, ?, ?)').run(
    'inbox_box', 'message', 'Which inbox box does this thread belong in?', JSON.stringify(['reply', 'know', 'done']));
}

function migrateV2(db) {
  const type = db.prepare('INSERT OR IGNORE INTO entity_type (type, label) VALUES (?, ?)');
  for (const [t, l] of [['prep_item', 'Meeting prep item'], ['followup', 'Meeting follow-up'], ['waiting', 'Waiting on']]) type.run(t, l);
  const q = db.prepare("INSERT OR IGNORE INTO question (id, applies_to, prompt, options, tiers) VALUES (?, 'meeting', ?, '[]', '[\"smart\"]')");
  q.run('meeting_purpose', ('What does ' + ME + ' need from this meeting?'));
  q.run('meeting_outcome', 'What came out of this meeting?');
  db.exec('CREATE TABLE setting (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)');
}

function migrateV3(db) {
  db.exec('ALTER TABLE entity ADD COLUMN workspace TEXT');
  db.exec('CREATE INDEX entity_workspace ON entity(workspace, type)');
  const set = db.prepare('UPDATE entity SET workspace = ? WHERE source = ?');
  for (const { source } of db.prepare('SELECT DISTINCT source FROM entity').all()) set.run(workspaceOfSource(source), source);
}

export const MIGRATIONS = [
  { version: 1, name: 'core schema', up: db => { db.exec(SCHEMA_V1); seedV1(db); } },
  { version: 2, name: 'redesign records and settings', up: migrateV2 },
  { version: 3, name: 'workspace on every record', up: migrateV3 },
];
export const SCHEMA_VER = 1;

const JSON_COLS = new Set(['ext', 'evidence', 'data', 'scope', 'options', 'inputs', 'result', 'dist', 'attrs', 'patch', 'spec', 'tiers', 'value']);
const J = v => (v == null ? v : typeof v === 'string' ? v : JSON.stringify(v));
function parseRow(row) {
  if (!row) return row ?? null;
  const out = { ...row };
  for (const k of Object.keys(out)) if (JSON_COLS.has(k) && typeof out[k] === 'string') { try { out[k] = JSON.parse(out[k]); } catch {} }
  return out;
}
const FIELDS = ['title', 'source_status', 'status', 'due', 'starts_at', 'ends_at', 'all_day', 'tz', 'priority', 'href', 'body', 'ext'];
function normFields(f = {}) {
  const out = {};
  for (const k of FIELDS) {
    let v = f[k];
    if (v === '' && k !== 'title') v = null;
    if (k === 'ext') v = v && Object.keys(v).length ? v : {};
    else if (typeof v === 'boolean') v = v ? 1 : 0;
    out[k] = v ?? (k === 'ext' ? {} : null);
  }
  out.title = String(f.title ?? '');
  return out;
}
const rev = fields => crypto.createHash('sha1').update(JSON.stringify(fields)).digest('hex').slice(0, 16);
const TABLES = new Set(['entity', 'source_identity', 'edge_assertion', 'edge_override', 'disposition', 'judgment', 'event', 'sync_run', 'action_run', 'setting']);
function where(filter = {}) {
  const ks = Object.keys(filter).filter(k => /^[a-z_]+$/.test(k));
  return { sql: ks.length ? ' WHERE ' + ks.map(k => `${k} = ?`).join(' AND ') : '', args: ks.map(k => filter[k]) };
}

export async function open(opts = {}) {
  const s = new Store(opts);
  await s._init();
  return s;
}

class Store {
  constructor({ file, backupDir, keep = Infinity, now = () => new Date().toISOString(), migrations = MIGRATIONS, hooks = {} }) {
    if (!file) throw new Error('db.open needs a file');
    this.file = file;
    this.backupDir = backupDir || path.join(path.dirname(file), 'backups');
    this.keep = keep;
    this.now = now;
    this.migrations = migrations;
    this.hooks = hooks;
    this._q = Promise.resolve();
  }

  async _init() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    this._connect();
    const ver = this.version();
    const pending = this.migrations.filter(m => m.version > ver).sort((a, b) => a.version - b.version);
    if (pending.length && ver > 0) await this.backup(`pre-migration-v${pending[0].version}`);
    for (const m of pending) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        m.up(this.db);
        this.db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, this.now());
        this.db.exec('COMMIT');
      } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    }
  }
  _connect() {
    this.db = new DatabaseSync(this.file);
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
  }
  version() { return this.db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get().v; }

  _serial(fn) {
    const p = this._q.then(fn);
    this._q = p.catch(() => {});
    return p;
  }

  tx(fn) {
    return this._serial(async () => {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const r = await fn(new Tx(this));
        this.db.exec('COMMIT');
        return r;
      } catch (e) {
        if (this.db.isTransaction) this.db.exec('ROLLBACK');
        throw e;
      }
    });
  }

  async sync({ source, account, scope }, fn) {
    const id = ulid(), started = this.now();
    try {
      const result = await this.tx(async t => {
        this.db.prepare('INSERT INTO sync_run (id, source, account, scope, complete, started_at) VALUES (?, ?, ?, ?, 0, ?)').run(id, source, account, J(scope), started);
        const r = await fn(t, id);
        this.db.prepare('UPDATE sync_run SET complete = 1, ended_at = ? WHERE id = ?').run(this.now(), id);
        return r;
      });
      return { run: id, ok: true, result };
    } catch (e) {
      await this.tx(async () => {
        this.db.prepare('INSERT INTO sync_run (id, source, account, scope, complete, started_at, ended_at, error) VALUES (?, ?, ?, ?, 0, ?, ?, ?)').run(id, source, account, J(scope), started, this.now(), String(e?.message || e));
      });
      return { run: id, ok: false, error: String(e?.message || e) };
    }
  }

  entity(id) { return this._serial(() => parseRow(this.db.prepare('SELECT * FROM entity WHERE id = ?').get(id))); }
  entities(filter) { return this._serial(() => { const w = where(filter); return this.db.prepare('SELECT * FROM entity' + w.sql + ' ORDER BY id').all(...w.args).map(parseRow); }); }
  resolve(alias) { return this._serial(() => resolveAlias(this.db, alias)); }
  aliases(entityId) { return this._serial(() => this.db.prepare('SELECT * FROM source_identity WHERE entity_id = ? ORDER BY source, account, kind, external_id').all(entityId).map(parseRow)); }
  allAliases() { return this._serial(() => this.db.prepare('SELECT * FROM source_identity ORDER BY entity_id, source, kind, external_id').all().map(parseRow)); }
  count(table, filter) {
    if (!TABLES.has(table)) throw new Error(`count: unknown table ${table}`);
    return this._serial(() => { const w = where(filter); return this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}` + w.sql).get(...w.args).n; });
  }
  rows(table, filter) {
    if (!TABLES.has(table)) throw new Error(`rows: unknown table ${table}`);
    return this._serial(() => { const w = where(filter); return this.db.prepare(`SELECT * FROM ${table}` + w.sql).all(...w.args).map(parseRow); });
  }
  events(filter) { return this._serial(() => { const w = where(filter); return this.db.prepare('SELECT * FROM event' + w.sql + ' ORDER BY seq').all(...w.args).map(parseRow); }); }
  runs(filter) { return this._serial(() => { const w = where(filter); return this.db.prepare('SELECT * FROM sync_run' + w.sql + ' ORDER BY started_at, id').all(...w.args).map(parseRow); }); }
  assertions(filter) { return this._serial(() => { const w = where(filter); return this.db.prepare('SELECT * FROM edge_assertion' + w.sql + ' ORDER BY a, rel, b, producer, scope').all(...w.args).map(parseRow); }); }

  selected(question) { return this._serial(() => this.db.prepare("SELECT * FROM judgment WHERE question = ? AND state = 'selected' ORDER BY created_at DESC, id DESC").all(question).map(parseRow)); }

  settings() { return this._serial(() => Object.fromEntries(this.db.prepare('SELECT key, value FROM setting ORDER BY key').all().map(parseRow).map(r => [r.key, r.value]))); }
  overrides() { return this._serial(() => this.db.prepare('SELECT * FROM edge_override ORDER BY a, rel, b').all().map(parseRow)); }

  links() { return this._serial(() => effectiveLinks(this.db)); }

  async backup(reason = 'manual') {
    fs.mkdirSync(this.backupDir, { recursive: true });
    const stamp = this.now().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const dest = path.join(this.backupDir, `helm-${stamp}-${reason}.db`);
    await this._serial(() => sqliteBackup(this.db, dest));
    return dest;
  }
  backups() {
    try { return fs.readdirSync(this.backupDir).filter(f => /^helm-\d{8}T\d{6}Z-[\w.-]+\.db$/.test(f)).sort().map(f => path.join(this.backupDir, f)); }
    catch { return []; }
  }

  async dailyBackup() {
    const day = this.now().slice(0, 10).replace(/-/g, '');
    const daily = () => this.backups().filter(f => /-daily\.db$/.test(f));
    let made = null;
    if (!daily().some(f => path.basename(f).startsWith(`helm-${day}T`))) made = await this.backup('daily');

    const old = daily().slice(0, Math.max(0, daily().length - this.keep));
    for (const f of old) fs.unlinkSync(f);
    return { made, pruned: old };
  }

  async restore(file) {
    const src = file || this.backups().filter(f => !/-pre-restore\.db$/.test(f)).at(-1);
    if (!src) throw new Error('no backup to restore');
    const check = new DatabaseSync(src, { readOnly: true });
    const ok = check.prepare('PRAGMA integrity_check').get();
    check.close();
    if (Object.values(ok)[0] !== 'ok') throw new Error(`backup ${src} failed its integrity check`);
    await this.backup('pre-restore');
    await this._serial(() => {
      this.db.close();
      for (const ext of ['-wal', '-shm']) fs.rmSync(this.file + ext, { force: true });
      const tmp = this.file + '.restoring';
      fs.copyFileSync(src, tmp);
      fs.renameSync(tmp, this.file);
      this._connect();
    });
    return src;
  }
  close() { return this._serial(() => { if (this.db.isOpen) this.db.close(); }); }
}

class Tx {
  constructor(store) { this.s = store; this.db = store.db; }
  now() { return this.s.now(); }
  event(kind, entityId, data, { principal = 'helm', run_id = null } = {}) {
    this.s.hooks.beforeEvent?.(kind);
    this.db.prepare(`INSERT INTO event (id, seq, at, kind, entity_id, principal, schema_ver, data, run_id)
      VALUES (?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM event), ?, ?, ?, ?, ?, ?, ?)`)
      .run(ulid(), this.now(), kind, entityId ?? null, principal, SCHEMA_VER, J(data), run_id);
  }
  async resolve(alias) { return resolveAlias(this.db, alias); }
  async entity(id) { return parseRow(this.db.prepare('SELECT * FROM entity WHERE id = ?').get(id)); }
  async entities(filter) { const w = where(filter); return this.db.prepare('SELECT * FROM entity' + w.sql + ' ORDER BY id').all(...w.args).map(parseRow); }
  async aliases(entityId) { return this.db.prepare('SELECT * FROM source_identity WHERE entity_id = ?').all(entityId).map(parseRow); }

  async upsert(rec) {
    const db = this.db, now = this.now(), principal = rec.principal || 'helm';
    const aliases = (rec.aliases || []).map(a => ({ source: rec.source, account: rec.account, ...a }));
    const strong = aliases.filter(a => a.strength === 'strong');
    const found = [];
    for (const a of [...strong, ...aliases.filter(a => a.strength !== 'strong')]) {
      const id = resolveAlias(db, a);
      if (id && !found.some(f => f.id === id)) found.push({ id, by: a });
    }

    const conflicts = id => strong.some(a => db.prepare('SELECT 1 FROM source_identity WHERE entity_id = ? AND source = ? AND kind = ? AND NOT (account = ? AND external_id = ?) AND strength = \'strong\'').get(id, a.source, a.kind, a.account, String(a.external_id)));
    const compatible = found.filter(f => f.by.strength === 'strong' || !conflicts(f.id)).map(f => f.id);
    let id, created = false, merged = [];
    if (!compatible.length) {
      id = ulid();
      created = true;
    } else if (strong.length) {
      id = [...compatible].sort()[0];
      for (const other of compatible.filter(x => x !== id)) { mergeInto(this, id, other, principal, rec.run); merged.push(other); }
    } else {
      id = compatible[0];
    }

    const fields = normFields(rec.fields), r = rev(fields);
    let promoted = false, changed = false;
    if (created) {
      db.prepare(`INSERT INTO entity (id, type, title, source_status, status, due, starts_at, ends_at, all_day, tz, priority, href, body, ext, source, source_rev, stub, last_seen_run, updated_at, workspace)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, rec.type, fields.title, fields.source_status, fields.status, fields.due, fields.starts_at, fields.ends_at, fields.all_day, fields.tz, fields.priority, fields.href, fields.body, J(fields.ext), rec.source, r, rec.stub || rec.ref ? 1 : 0, rec.ref ? null : rec.run || null, now, rec.workspace || workspaceOfSource(rec.source));
      changed = true;
    }
    writeAliases(db, id, aliases);
    if (created) {
      this.event('entity.synced', id, { sync_run: rec.run || null, before: null, after: { type: rec.type, source: rec.source, stub: rec.stub || rec.ref ? 1 : 0, ...fields } }, { principal, run_id: rec.run });
      return { id, created, promoted, merged, changed };
    }
    const cur = parseRow(db.prepare('SELECT * FROM entity WHERE id = ?').get(id));

    if (rec.ref || (rec.stub && !cur.stub)) return { id, created, promoted, merged, changed };

    if (cur.gone_at && rec.run) {
      db.prepare('UPDATE entity SET gone_at = NULL, updated_at = ? WHERE id = ?').run(now, id);
      this.event('entity.back', id, { gone_at: cur.gone_at }, { principal, run_id: rec.run });
      changed = true;
    }
    if (cur.stub && !rec.stub) {
      db.prepare('UPDATE entity SET stub = 0 WHERE id = ?').run(id);
      this.event('entity.promoted', id, { id, strong_alias: strong[0] || null }, { principal, run_id: rec.run });
      promoted = true;
    }
    if (cur.source_rev !== r || cur.type !== rec.type) {
      const before = {}, after = {};
      for (const k of FIELDS) if (JSON.stringify(cur[k] ?? null) !== JSON.stringify(fields[k] ?? null)) { before[k] = cur[k]; after[k] = fields[k]; }
      db.prepare(`UPDATE entity SET title = ?, source_status = ?, status = ?, due = ?, starts_at = ?, ends_at = ?, all_day = ?, tz = ?, priority = ?, href = ?, body = ?, ext = ?, source_rev = ?, updated_at = ? WHERE id = ?`)
        .run(fields.title, fields.source_status, fields.status, fields.due, fields.starts_at, fields.ends_at, fields.all_day, fields.tz, fields.priority, fields.href, fields.body, J(fields.ext), r, now, id);
      if (Object.keys(after).length) { this.event('entity.synced', id, { sync_run: rec.run || null, before, after }, { principal, run_id: rec.run }); changed = true; }
    }

    if (rec.run) db.prepare('UPDATE entity SET last_seen_run = ? WHERE id = ?').run(rec.run, id);
    return { id, created, promoted, merged, changed };
  }

  async markGone(id, signal, { principal = 'helm', run_id = null } = {}) {
    const cur = this.db.prepare('SELECT gone_at FROM entity WHERE id = ?').get(id);
    if (!cur || cur.gone_at) return false;
    this.db.prepare('UPDATE entity SET gone_at = ?, updated_at = ? WHERE id = ?').run(this.now(), this.now(), id);
    this.event('entity.gone', id, { signal }, { principal, run_id });
    return true;
  }

  async reconcile({ producer, scopes, generation, run_id = null, assertions = [] }) {
    const db = this.db, covered = new Set(scopes), seen = new Set();
    let asserted = 0, withdrawn = 0;
    for (const x of assertions) {
      const scope = x.scope || (scopes.length === 1 ? scopes[0] : null);
      if (!covered.has(scope)) throw new Error(`assertion outside the run's scopes: ${scope}`);
      const { a, rel, b } = orient(x.a, x.rel, x.b);
      if (a === b) continue;
      const key = [a, rel, b, scope].join('\u0001');
      if (seen.has(key)) continue;
      seen.add(key);
      const evidence = J(x.evidence || []), why = x.why ?? null, confidence = x.confidence ?? null;
      const cur = db.prepare('SELECT * FROM edge_assertion WHERE a = ? AND rel = ? AND b = ? AND producer = ? AND scope = ?').get(a, rel, b, producer, scope);
      if (!cur) {
        const id = ulid();
        db.prepare('INSERT INTO edge_assertion (id, a, rel, b, producer, scope, why, evidence, confidence, run_id, generation, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)')
          .run(id, a, rel, b, producer, scope, why, evidence, confidence, run_id, generation);
        this.event('edge.asserted', a, { id, a, rel, b, producer, scope, why, evidence: JSON.parse(evidence), confidence, generation }, { run_id });
        asserted++;
      } else if (!cur.active || cur.why !== why || cur.evidence !== evidence || cur.confidence !== confidence) {
        db.prepare('UPDATE edge_assertion SET why = ?, evidence = ?, confidence = ?, run_id = ?, generation = ?, active = 1 WHERE id = ?').run(why, evidence, confidence, run_id, generation, cur.id);
        this.event('edge.asserted', a, { id: cur.id, a, rel, b, producer, scope, why, evidence: JSON.parse(evidence), confidence, generation }, { run_id });
        asserted++;
      } else {
        db.prepare('UPDATE edge_assertion SET generation = ?, run_id = ? WHERE id = ?').run(generation, run_id, cur.id);
      }
    }
    if (scopes.length) {
      const rows = db.prepare(`SELECT * FROM edge_assertion WHERE producer = ? AND active = 1 AND scope IN (${scopes.map(() => '?').join(',')})`).all(producer, ...scopes);
      for (const e of rows) {
        if (seen.has([e.a, e.rel, e.b, e.scope].join('\u0001'))) continue;
        withdraw(this, e, { generation, run_id });
        withdrawn++;
      }
    }
    return { asserted, withdrawn };
  }

  async addAlias(id, alias, { principal = 'helm', run_id = null, why = null } = {}) {
    if (alias.strength === 'strong') throw new Error('addAlias: strong aliases only move by merge');
    writeAliases(this.db, id, [{ ...alias, strength: 'provisional' }]);
    this.event('entity.aliased', id, { id, alias: { ...alias, strength: 'provisional' }, why }, { principal, run_id });
  }

  async activeLinks() { return this.db.prepare('SELECT a, rel, b, producer FROM edge_assertion WHERE active = 1').all(); }

  async scopes(producer, prefix = '') {
    return this.db.prepare('SELECT DISTINCT scope FROM edge_assertion WHERE producer = ? AND active = 1 AND scope LIKE ?').all(producer, prefix.replace(/[%_]/g, '\\$&') + '%').map(r => r.scope);
  }

  async expirePlans(before) {
    const rows = this.db.prepare("SELECT * FROM edge_assertion WHERE active = 1 AND scope LIKE 'plan:%' AND substr(scope, 6) < ?").all(before);
    for (const e of rows) withdraw(this, e, { generation: `expired:${before}`, reason: 'plan date passed' });
    return rows.length;
  }

  async override({ a: a0, rel: r0, b: b0, verdict, why = null, by, at }) {
    if (!['confirmed', 'removed'].includes(verdict)) throw new Error(`bad verdict ${verdict}`);
    if (!by) throw new Error('override needs a principal');
    const { a, rel, b } = orient(a0, r0, b0);
    at = at || this.now();
    const cur = this.db.prepare('SELECT * FROM edge_override WHERE a = ? AND rel = ? AND b = ?').get(a, rel, b);

    if (cur && cur.verdict === verdict && cur.why === why && cur.by === by) return false;
    this.db.prepare('INSERT INTO edge_override (a, rel, b, verdict, why, by, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (a, rel, b) DO UPDATE SET verdict = excluded.verdict, why = excluded.why, by = excluded.by, at = excluded.at')
      .run(a, rel, b, verdict, why, by, at);
    this.event('edge.overridden', a, { a, rel, b, verdict, why, before: cur ? { verdict: cur.verdict, why: cur.why, at: cur.at } : null }, { principal: by });
    return true;
  }

  async overridesOn(x, y) {
    return this.db.prepare('SELECT * FROM edge_override WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)').all(x, y, y, x).map(parseRow);
  }

  async disposition({ principal, entity_id, scope, choice, until = null, reason = null, at }) {
    at = at || this.now();
    const same = this.db.prepare('SELECT id FROM disposition WHERE principal = ? AND entity_id = ? AND scope = ? AND choice = ? AND at = ?').get(principal, entity_id, scope, choice, at);
    if (same) return { id: same.id, created: false };
    const id = ulid();
    this.db.prepare('INSERT INTO disposition (id, principal, entity_id, scope, choice, until, reason, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, principal, entity_id, scope, choice, until, reason, at);
    this.event('disposition.set', entity_id, { id, entity_id, scope, choice, until, reason }, { principal });
    return { id, created: true };
  }

  async setSetting(key, value, { principal = 'owner' } = {}) {
    const cur = this.db.prepare('SELECT value FROM setting WHERE key = ?').get(key), v = JSON.stringify(value ?? null);
    if (cur && cur.value === v) return false;
    this.db.prepare('INSERT INTO setting (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(key, v, this.now());
    this.event('setting.set', null, { key, before: cur ? JSON.parse(cur.value) : null, after: value ?? null }, { principal });
    return true;
  }

  async judgmentsOn(entityId) { return this.db.prepare("SELECT * FROM judgment WHERE entity_id = ? AND state = 'selected'").all(entityId).map(parseRow); }
  async dispositionsOn(entityId, scope) { return this.db.prepare('SELECT * FROM disposition WHERE entity_id = ? AND scope = ? AND undone_at IS NULL ORDER BY at').all(entityId, scope); }
  async undoDisposition(entityId, scope) { this.db.prepare('UPDATE disposition SET undone_at = ? WHERE entity_id = ? AND scope = ? AND undone_at IS NULL').run(this.now(), entityId, scope); }

  async ensureQuestion({ id, applies_to, prompt, options = [], version = 1, pack = 'core', threshold = 0.8, tiers = ['rule'] }) {
    const cur = this.db.prepare('SELECT version FROM question WHERE id = ?').get(id);
    if (!cur) this.db.prepare('INSERT INTO question (id, pack, version, applies_to, prompt, options, threshold, tiers) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, pack, version, applies_to, prompt, J(options), threshold, J(tiers));
    else if (cur.version < version) this.db.prepare('UPDATE question SET version = ?, prompt = ?, options = ? WHERE id = ?').run(version, prompt, J(options), id);
    return !cur || cur.version < version;
  }

  async selected(question) { return this.db.prepare("SELECT * FROM judgment WHERE question = ? AND state = 'selected' ORDER BY created_at DESC, id DESC").all(question).map(parseRow); }

  async judgment(j) {
    const db = this.db, at = j.created_at || this.now();
    const state = j.state || 'selected';
    const q = db.prepare('SELECT version, options FROM question WHERE id = ?').get(j.question);
    if (!q) throw new Error(`unknown question ${j.question}`);
    const ver = j.question_ver ?? q.version, options = J(j.options ?? JSON.parse(q.options));
    if (state === 'selected') {
      const cur = db.prepare("SELECT * FROM judgment WHERE entity_id = ? AND question = ? AND question_ver = ? AND input_rev = ? AND state = 'selected'").get(j.entity_id, j.question, ver, j.input_rev);
      if (cur && cur.answer === (j.answer ?? null) && cur.producer === j.producer) return { id: cur.id, created: false };
      if (cur) db.prepare("UPDATE judgment SET state = 'superseded' WHERE id = ?").run(cur.id);

      if (j.replaces === 'any-input') db.prepare("UPDATE judgment SET state = 'superseded' WHERE entity_id = ? AND question = ? AND state = 'selected'").run(j.entity_id, j.question);
    }
    const id = ulid();
    db.prepare(`INSERT INTO judgment (id, entity_id, question, question_ver, input_rev, options, answer, p, dist, note, producer, runtime, model, run_id, state, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, j.entity_id, j.question, ver, j.input_rev, options, j.answer ?? null, j.p ?? null, J(j.dist ?? null), j.note ?? null, j.producer, j.runtime ?? null, j.model ?? null, j.run_id ?? null, state, at);
    this.event('judgment.made', j.entity_id, { id, question: j.question, question_ver: ver, input_rev: j.input_rev, answer: j.answer ?? null, p: j.p ?? null, producer: j.producer, model: j.model ?? null, state }, { principal: j.producer === 'owner' ? 'owner' : 'helm', run_id: j.run_id ?? null });
    return { id, created: true };
  }
}

function resolveAlias(db, { source, account, kind, external_id }) {
  let id = db.prepare('SELECT entity_id FROM source_identity WHERE source = ? AND account = ? AND kind = ? AND external_id = ?').get(source, account, kind, String(external_id))?.entity_id || null;

  for (let i = 0; id && i < 8; i++) {
    const next = db.prepare("SELECT entity_id FROM source_identity WHERE source = 'helm' AND account = 'local' AND kind = 'merged_into' AND external_id = ?").get(id)?.entity_id;
    if (!next || next === id) break;
    id = next;
  }
  return id;
}

const STRENGTH = { strong: 2, provisional: 1 };
function writeAliases(db, id, aliases) {
  for (const a of aliases) {
    const cur = db.prepare('SELECT * FROM source_identity WHERE source = ? AND account = ? AND kind = ? AND external_id = ?').get(a.source, a.account, a.kind, String(a.external_id));
    if (!cur) db.prepare('INSERT INTO source_identity (source, account, kind, external_id, entity_id, strength) VALUES (?, ?, ?, ?, ?, ?)').run(a.source, a.account, a.kind, String(a.external_id), id, a.strength);
    else if (cur.entity_id !== id || (STRENGTH[a.strength] || 0) > (STRENGTH[cur.strength] || 0)) {

      db.prepare('UPDATE source_identity SET entity_id = ?, strength = ? WHERE source = ? AND account = ? AND kind = ? AND external_id = ?')
        .run(id, (STRENGTH[a.strength] || 0) > (STRENGTH[cur.strength] || 0) ? a.strength : cur.strength, a.source, a.account, a.kind, String(a.external_id));
    }
  }
}

function withdraw(tx, e, { generation, run_id = null, reason = null }) {
  tx.db.prepare('UPDATE edge_assertion SET active = 0, generation = ? WHERE id = ?').run(generation, e.id);
  tx.event('edge.withdrawn', e.a, { id: e.id, a: e.a, rel: e.rel, b: e.b, producer: e.producer, scope: e.scope, why: e.why, evidence: JSON.parse(e.evidence || '[]'), confidence: e.confidence, generation, ...(reason ? { reason } : {}) }, { run_id });
}

function mergeInto(tx, keep, gone, principal, run_id) {
  const db = tx.db, moved = { edges: 0, overrides: 0, dispositions: 0, judgments: 0 };
  for (const e of db.prepare('SELECT * FROM edge_assertion WHERE a = ? OR b = ?').all(gone, gone)) {
    moved.edges++;
    const { a, rel, b } = orient(e.a === gone ? keep : e.a, e.rel, e.b === gone ? keep : e.b);
    const dup = db.prepare('SELECT * FROM edge_assertion WHERE a = ? AND rel = ? AND b = ? AND producer = ? AND scope = ? AND id <> ?').get(a, rel, b, e.producer, e.scope, e.id);
    if (a === b) db.prepare('DELETE FROM edge_assertion WHERE id = ?').run(e.id);
    else if (dup) {
      if (e.active && !dup.active) db.prepare('UPDATE edge_assertion SET active = 1, why = ?, evidence = ?, generation = ? WHERE id = ?').run(e.why, e.evidence, e.generation, dup.id);
      db.prepare('DELETE FROM edge_assertion WHERE id = ?').run(e.id);
    } else db.prepare('UPDATE edge_assertion SET a = ?, rel = ?, b = ? WHERE id = ?').run(a, rel, b, e.id);
  }
  for (const o of db.prepare('SELECT * FROM edge_override WHERE a = ? OR b = ?').all(gone, gone)) {
    moved.overrides++;
    const { a, rel, b } = orient(o.a === gone ? keep : o.a, o.rel, o.b === gone ? keep : o.b);
    db.prepare('DELETE FROM edge_override WHERE a = ? AND rel = ? AND b = ?').run(o.a, o.rel, o.b);
    if (a === b) continue;
    const dup = db.prepare('SELECT * FROM edge_override WHERE a = ? AND rel = ? AND b = ?').get(a, rel, b);

    if (!dup) db.prepare('INSERT INTO edge_override (a, rel, b, verdict, why, by, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(a, rel, b, o.verdict, o.why, o.by, o.at);
    else if (o.at > dup.at) db.prepare('UPDATE edge_override SET verdict = ?, why = ?, by = ?, at = ? WHERE a = ? AND rel = ? AND b = ?').run(o.verdict, o.why, o.by, o.at, a, rel, b);
  }
  moved.dispositions = Number(db.prepare('UPDATE disposition SET entity_id = ? WHERE entity_id = ?').run(keep, gone).changes);
  moved.judgments = Number(db.prepare('UPDATE judgment SET entity_id = ? WHERE entity_id = ?').run(keep, gone).changes);
  db.prepare('UPDATE source_identity SET entity_id = ? WHERE entity_id = ?').run(keep, gone);
  db.prepare('UPDATE entity SET owner = ? WHERE owner = ?').run(keep, gone);

  const k = db.prepare('SELECT * FROM entity WHERE id = ?').get(keep), g = db.prepare('SELECT * FROM entity WHERE id = ?').get(gone);
  if (k.stub && !g.stub) {
    db.prepare(`UPDATE entity SET title = ?, source_status = ?, status = ?, due = ?, starts_at = ?, ends_at = ?, all_day = ?, tz = ?, priority = ?, href = ?, body = ?, ext = ?, source_rev = ?, stub = 0, last_seen_run = ?, updated_at = ? WHERE id = ?`)
      .run(g.title, g.source_status, g.status, g.due, g.starts_at, g.ends_at, g.all_day, g.tz, g.priority, g.href, g.body, g.ext, g.source_rev, g.last_seen_run, tx.now(), keep);
  }
  db.prepare('DELETE FROM search WHERE entity_id = ?').run(gone);
  db.prepare('DELETE FROM entity WHERE id = ?').run(gone);
  writeAliases(db, keep, [{ source: 'helm', account: 'local', kind: 'merged_into', external_id: gone, strength: 'strong' }]);
  tx.event('entity.merged', keep, { kept: keep, merged: gone, moved }, { principal, run_id });
}

function effectiveLinks(db) {
  const removed = new Set(), out = new Map();
  const pair = (x, y) => (x < y ? x + '|' + y : y + '|' + x);
  const ovs = db.prepare('SELECT * FROM edge_override').all();
  for (const o of ovs) if (o.verdict === 'removed') removed.add(pair(o.a, o.b));
  for (const e of db.prepare('SELECT * FROM edge_assertion WHERE active = 1 ORDER BY a, rel, b, producer, scope').all()) {
    if (removed.has(pair(e.a, e.b))) continue;
    const k = [e.a, e.rel, e.b].join('|');
    const l = out.get(k) || { a: e.a, rel: e.rel, b: e.b, by: [], why: e.why, confirmed: false };
    l.by.push({ producer: e.producer, scope: e.scope, why: e.why, evidence: JSON.parse(e.evidence || '[]'), confidence: e.confidence });
    out.set(k, l);
  }
  for (const o of ovs) {
    if (o.verdict !== 'confirmed') continue;

    const rm = ovs.find(x => x.verdict === 'removed' && pair(x.a, x.b) === pair(o.a, o.b));
    if (rm && rm.at > o.at) continue;
    const k = [o.a, o.rel, o.b].join('|');
    const l = out.get(k) || { a: o.a, rel: o.rel, b: o.b, by: [], why: null };
    Object.assign(l, { confirmed: true, why: o.why || l.why, override: { by: o.by, at: o.at, why: o.why } });
    out.set(k, l);
  }
  return [...out.values()];
}
