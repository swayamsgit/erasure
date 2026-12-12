'use strict';

// The gate: signed manifest, plan hash, single-use operator approval tokens,
// and an append-only hash-chained ledger. Nothing here deletes anything; it
// decides whether a deletion is allowed to happen.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { MANIFEST } = require('./policy');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const CONTROL_DB = () => path.join(DATA_DIR, 'control.sqlite');

function getSecret() {
  if (process.env.APP_SECRET) return process.env.APP_SECRET;
  const file = path.join(DATA_DIR, 'secret.key');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sign(value) {
  return crypto.createHmac('sha256', getSecret()).update(canonical(value)).digest('hex');
}

function signManifest() {
  return { manifest: MANIFEST, signature: sign(MANIFEST), algorithm: 'HMAC-SHA256' };
}

function verifyManifest(signed) {
  if (!signed || !signed.manifest || !signed.signature) return false;
  return crypto.timingSafeEqual(Buffer.from(sign(signed.manifest), 'hex'), Buffer.from(signed.signature, 'hex'));
}

function planHash(plan) {
  const shape = plan.items.map((i) => ({ r: i.ref, v: i.verdict, s: i.system, t: i.table }));
  return crypto.createHash('sha256').update(canonical(shape)).digest('hex');
}

function controlDb() {
  const db = new DatabaseSync(CONTROL_DB());
  db.exec(`
    CREATE TABLE IF NOT EXISTS requests (
      id TEXT PRIMARY KEY, subject_json TEXT, created_at TEXT, status TEXT,
      plan_hash TEXT, completed_at TEXT, operator TEXT
    );
    CREATE TABLE IF NOT EXISTS ledger (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, type TEXT, payload_json TEXT,
      prev_hash TEXT, hash TEXT
    );
    CREATE TABLE IF NOT EXISTS nonces (nonce TEXT PRIMARY KEY, used_at TEXT, request_id TEXT, operator TEXT);
    CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON ledger
      BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS ledger_no_delete BEFORE DELETE ON ledger
      BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
  `);
  return db;
}

function lastHash(db) {
  const row = db.prepare('SELECT hash FROM ledger ORDER BY seq DESC LIMIT 1').get();
  return row ? row.hash : 'GENESIS';
}

function appendLedger(type, payload, db = controlDb()) {
  const prev = lastHash(db);
  const ts = new Date().toISOString();
  const hash = crypto.createHash('sha256').update(canonical({ ts, type, payload, prev })).digest('hex');
  db.prepare('INSERT INTO ledger (ts, type, payload_json, prev_hash, hash) VALUES (?,?,?,?,?)').run(ts, type, JSON.stringify(payload), prev, hash);
  const seq = db.prepare('SELECT seq FROM ledger ORDER BY seq DESC LIMIT 1').get().seq;
  return { seq, ts, type, hash, prev };
}

function readLedger(limit = 200) {
  const db = controlDb();
  const rows = db.prepare('SELECT * FROM ledger ORDER BY seq DESC LIMIT ?').all(limit);
  db.close();
  return rows.map((r) => ({ seq: r.seq, ts: r.ts, type: r.type, payload: JSON.parse(r.payload_json), prev: r.prev_hash, hash: r.hash }));
}

function verifyChain() {
  const db = controlDb();
  const rows = db.prepare('SELECT * FROM ledger ORDER BY seq ASC').all();
  db.close();
  let prev = 'GENESIS';
  for (const r of rows) {
    const expected = crypto.createHash('sha256').update(canonical({ ts: r.ts, type: r.type, payload: JSON.parse(r.payload_json), prev })).digest('hex');
    if (r.prev_hash !== prev || expected !== r.hash) {
      return { ok: false, count: rows.length, brokenAt: r.seq };
    }
    prev = r.hash;
  }
  return { ok: true, count: rows.length, head: prev };
}

function mintApproval({ planHashValue, operator, requestId, ttlSeconds = MANIFEST.approvalTtlSeconds }) {
  const payload = {
    planHash: planHashValue,
    operator: String(operator || '').trim(),
    requestId,
    nonce: crypto.randomUUID(),
    iat: Date.now(),
    exp: Date.now() + ttlSeconds * 1000,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = sign(payload);
  const token = `${body}.${sig}`;
  appendLedger('approval.minted', { requestId, operator: payload.operator, planHash: planHashValue, nonce: payload.nonce, exp: payload.exp });
  return { token, payload };
}

function verifyApproval(token, { planHashValue, requestId }) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return { ok: false, error: 'malformed approval token' };
  const [body, sig] = token.split('.');
  let payload;
  try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return { ok: false, error: 'malformed approval payload' }; }
  const expected = sign(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return { ok: false, error: 'approval signature invalid' };
  }
  if (payload.exp < Date.now()) return { ok: false, code: 'E_APPROVAL_EXPIRED', error: 'approval expired' };
  if (payload.planHash !== planHashValue) return { ok: false, error: 'approval was signed for a different plan' };
  if (requestId && payload.requestId !== requestId) return { ok: false, error: 'approval belongs to a different request' };
  if (!payload.operator) return { ok: false, code: 'E_NO_OPERATOR', error: 'approval has no named operator' };
  const db = controlDb();
  const used = db.prepare('SELECT nonce FROM nonces WHERE nonce = ?').get(payload.nonce);
  db.close();
  if (used) return { ok: false, error: 'approval already used' };
  // The nonce is NOT spent here. Verification must be free of side effects so a
  // rejected attempt (wrong operator, drifted rows) cannot burn the operator's
  // single-use approval. It is spent by consumeApproval, immediately before the
  // first mutation, once every check has passed.
  return { ok: true, operator: payload.operator, nonce: payload.nonce, exp: payload.exp };
}

function consumeApproval({ nonce, requestId, operator }) {
  const db = controlDb();
  const used = db.prepare('SELECT nonce FROM nonces WHERE nonce = ?').get(nonce);
  if (used) { db.close(); return { ok: false, error: 'approval already used' }; }
  db.prepare('INSERT INTO nonces (nonce, used_at, request_id, operator) VALUES (?,?,?,?)').run(nonce, new Date().toISOString(), requestId, operator);
  db.close();
  return { ok: true };
}

// DPDP Act 2023 s.12(3): the data fiduciary must act on an erasure request within
// a reasonable period, and the Rules read that as thirty days. The clock starts when
// the request is received, so it is recorded at intake and never recomputed later.
const SLA_DAYS = 30;
function deadlineFor(createdAtIso) {
  const received = new Date(createdAtIso || Date.now());
  const due = new Date(received.getTime() + SLA_DAYS * 24 * 60 * 60 * 1000);
  const daysRemaining = Math.floor((due.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
  return { receivedAt: received.toISOString(), dueAt: due.toISOString(), slaDays: SLA_DAYS, daysRemaining, overdue: due.getTime() < Date.now() };
}

function createRequest(subject) {
  const db = controlDb();
  const id = `DSR-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  db.prepare('INSERT INTO requests (id, subject_json, created_at, status) VALUES (?,?,?,?)').run(id, JSON.stringify(subject), new Date().toISOString(), 'open');
  db.close();
  appendLedger('request.opened', { requestId: id, subject: { name: subject.fullName, emails: subject.emails, phones: subject.phones }, legalBasis: subject.legalBasis });
  return id;
}

function updateRequest(id, fields) {
  const db = controlDb();
  const cur = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
  if (!cur) { db.close(); throw new Error('request not found'); }
  const next = { ...cur, ...fields };
  db.prepare('UPDATE requests SET status = ?, plan_hash = ?, completed_at = ?, operator = ? WHERE id = ?').run(next.status, next.plan_hash, next.completed_at, next.operator, id);
  db.close();
  return next;
}

function getRequest(id) {
  const db = controlDb();
  const row = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
  db.close();
  if (!row) return null;
  return { id: row.id, subject: JSON.parse(row.subject_json), createdAt: row.created_at, deadline: deadlineFor(row.created_at), status: row.status, planHash: row.plan_hash, completedAt: row.completed_at, operator: row.operator };
}

// Claim a request for execution. SQLite does the arbitration in one statement, so two
// processes (or two clicks) cannot both get through: the second sees zero rows changed.
function claimRequest(requestId, operator) {
  const db = controlDb();
  try {
    const row = db.prepare('SELECT status FROM requests WHERE id = ?').get(requestId);
    if (!row) return { ok: false, code: 'E_UNKNOWN_REQUEST', error: 'unknown request' };
    if (row.status === 'completed') return { ok: false, code: 'E_ALREADY_EXECUTED', error: 'this request has already been executed' };
    if (row.status === 'executing') return { ok: false, code: 'E_BUSY', error: 'this request is already being executed' };
    const res = db.prepare("UPDATE requests SET status = 'executing', operator = ? WHERE id = ? AND status IN ('planned','aborted','open','interrupted')").run(String(operator || ''), requestId);
    if (res.changes !== 1) return { ok: false, code: 'E_BUSY', error: 'this request is already being executed' };
    return { ok: true, previous: row.status };
  } finally { db.close(); }
}

function releaseRequest(requestId, backTo = 'planned') {
  const db = controlDb();
  try {
    db.prepare("UPDATE requests SET status = ? WHERE id = ? AND status = 'executing'").run(backTo, requestId);
  } finally { db.close(); }
}

module.exports = {
  claimRequest, releaseRequest,
  getSecret, canonical, sign, signManifest, verifyManifest, planHash,
  controlDb, appendLedger, readLedger, verifyChain,
  mintApproval, verifyApproval, consumeApproval, createRequest, updateRequest, getRequest, deadlineFor, SLA_DAYS,
};
