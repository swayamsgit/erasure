'use strict';

// The agent. Four moves: hunt, classify, plan, execute behind the gate.
// Every move is a real tool call against a real store, and every move lands in
// the trace the interface streams and the ledger records.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { buildIdentity, normalizeEmail, normalizePhone } = require('./identity');
const { SYSTEMS, huntSystem } = require('./systems');
const { classify, MANIFEST, allows } = require('./policy');
const gate = require('./gate');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');

function open(file) { return new DatabaseSync(path.join(DATA_DIR, file)); }

function refOf(r) { return `${r.system}:${r.table}:${r.pk}`; }

function runHunt(subjectInput) {
  const identity = buildIdentity(subjectInput);
  const requestId = gate.createRequest(identity);
  const trace = [];
  const ctx = { matchedKeys: [] };
  const perSystem = [];

  const plan = [
    { step: 1, tool: 'identity.resolve', label: 'Resolve the data subject', target: identity.fullName },
    { step: 2, tool: 'crm.find_contacts', label: 'Search the CRM', target: 'contacts ⋈ emails ⋈ phones' },
    { step: 3, tool: 'crm.read_contact_graph', label: 'Pull the contact graph', target: 'notes · consent · tickets' },
    { step: 4, tool: 'warehouse.dim_customer', label: 'Search the warehouse', target: 'dim_customer ⋈ facts' },
    { step: 5, tool: 'logs.search', label: 'Search the log store', target: 'payloads · actor refs' },
    { step: 6, tool: 'backups.scan_objects', label: 'Scan sealed backups', target: 'object bodies' },
  ];

  trace.push({ ...plan[0], ms: 1, result: `${identity.emails.length} emails · ${identity.phones.length} phones · ${identity.nameVariants.length} name forms` });

  const allRecords = [];
  for (const sys of SYSTEMS) {
    const started = process.hrtime.bigint();
    const out = huntSystem(sys.id, identity, ctx);
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const step = plan.find((p) => p.tool.startsWith(sys.id));
    if (step) {
      trace.push({ ...step, ms: Math.round(ms), result: `${out.records.length} records · ${out.scanned.toLocaleString()} scanned · ${out.rejected} name-only rejected` });
    }
    perSystem.push({ id: sys.id, name: sys.name, engine: sys.engine, ms: Math.round(ms), scanned: out.scanned, found: out.records.length, rejected: out.rejected, query: out.query });
    allRecords.push(...out.records);
  }

  gate.appendLedger('hunt.completed', {
    requestId,
    subject: { name: identity.fullName, emails: identity.emails, phones: identity.phones },
    systems: perSystem.map((s) => ({ id: s.id, found: s.found, rejected: s.rejected })),
    total: allRecords.length,
  });

  const records = allRecords.map((r) => {
    const c = classify(r);
    return { ...r, ref: refOf(r), ...c };
  });

  return {
    requestId,
    identity,
    systems: perSystem,
    trace,
    records,
    counts: countVerdicts(records),
    rejected: perSystem.reduce((a, s) => a + s.rejected, 0),
    scanned: perSystem.reduce((a, s) => a + s.scanned, 0),
    huntedAt: new Date().toISOString(),
  };
}

function countVerdicts(records) {
  const c = { DESTROY: 0, RETAIN: 0, SUPPRESS: 0, PSEUDONYMIZE: 0, ASK: 0 };
  for (const r of records) c[r.verdict] = (c[r.verdict] || 0) + 1;
  return c;
}

function buildPlan(hunt, decisions = {}) {
  const items = hunt.records.map((r) => ({
    ref: r.ref, system: r.system, table: r.table, pk: r.pk, summary: r.summary, ts: r.ts,
    verdict: r.verdict, ruleId: r.ruleId, basis: r.basis, note: r.note, meta: r.meta, snapshot: r.snapshot,
  }));
  // Operator decisions resolve ASK items before signing.
  for (const item of items) {
    if (item.verdict === 'ASK' && decisions[item.ref]) {
      item.verdict = decisions[item.ref] === 'DESTROY' ? 'DESTROY' : 'RETAIN';
      item.decidedBy = 'operator';
    }
  }
  const counts = countVerdicts(items);
  const hash = gate.planHash({ items });
  return {
    requestId: hunt.requestId,
    items,
    counts,
    hash,
    createdAt: new Date().toISOString(),
    unresolved: items.filter((i) => i.verdict === 'ASK').length,
    bySystem: groupBySystem(items),
  };
}

function groupBySystem(items) {
  const out = {};
  for (const i of items) {
    out[i.system] = out[i.system] || { DESTROY: 0, RETAIN: 0, SUPPRESS: 0, PSEUDONYMIZE: 0, ASK: 0, total: 0 };
    out[i.system][i.verdict] += 1;
    out[i.system].total += 1;
  }
  return out;
}

function pseudonymToken() {
  return 900000000 + parseInt(crypto.randomBytes(4).toString('hex'), 16) % 90000000;
}

function executePlan({ requestId, plan, approvalToken, operator }) {
  const startedAt = Date.now();
  const request = gate.getRequest(requestId);
  if (!request) return { ok: false, error: 'unknown request' };
  if (request.status === 'completed') return { ok: false, error: 'this request has already been executed' };
  if (plan.requestId !== requestId) return { ok: false, error: 'plan does not belong to this request' };
  if (plan.unresolved > 0) return { ok: false, error: `${plan.unresolved} unresolved ASK item(s) must be decided before signing` };
  if (Date.now() - Date.parse(plan.createdAt) > MANIFEST.planFreshnessSeconds * 1000) {
    return { ok: false, error: 'plan is stale; re-run the hunt before signing' };
  }
  if (gate.planHash({ items: plan.items }) !== plan.hash) return { ok: false, error: 'plan was modified after it was built' };

  // Manifest check: every destructive item must be allowed, table by table.
  for (const item of plan.items) {
    const op = item.verdict === 'DESTROY' ? 'delete' : item.verdict === 'PSEUDONYMIZE' ? 'pseudonymize' : null;
    if (!op) continue;
    if (!allows(item.system, item.table, op)) {
      return { ok: false, error: `manifest does not allow ${op} on ${item.system}.${item.table}` };
    }
  }

  // Freshness of the underlying records: nothing may have moved since the plan.
  const drift = checkDrift(plan.items);
  if (drift.length) return { ok: false, error: `records changed since the plan was built (${drift.length} item(s)); re-run the hunt` };

  const approval = gate.verifyApproval(approvalToken, { planHashValue: plan.hash, requestId });
  if (!approval.ok) return { ok: false, error: approval.error };
  if (normalizeNameSafe(approval.operator) !== normalizeNameSafe(operator)) {
    return { ok: false, error: 'approval was signed by a different operator' };
  }

  // Spend the approval only now, with every check passed, and immediately before
  // the first mutation. A rejected attempt never consumes it.
  const spent = gate.consumeApproval({ nonce: approval.nonce, requestId, operator: approval.operator });
  if (!spent.ok) return { ok: false, error: spent.error };

  const result = { crm: tally(), warehouse: tally(), logs: tally(), backups: tally() };
  const errors = [];

  for (const item of plan.items) {
    try {
      if (item.verdict === 'DESTROY') result[item.system].destroyed += destroy(item);
      else if (item.verdict === 'PSEUDONYMIZE') result[item.system].pseudonymized += pseudonymize(item);
      else if (item.verdict === 'SUPPRESS') result[item.system].suppressed += suppress(item, requestId);
      else result[item.system].retained += 1;
    } catch (err) {
      errors.push({ ref: item.ref, error: err.message });
    }
  }

  const receipt = {
    requestId,
    operator: approval.operator,
    planHash: plan.hash,
    executedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    systems: result,
    totals: {
      destroyed: Object.values(result).reduce((a, s) => a + s.destroyed, 0),
      pseudonymized: Object.values(result).reduce((a, s) => a + s.pseudonymized, 0),
      suppressed: Object.values(result).reduce((a, s) => a + s.suppressed, 0),
      retained: Object.values(result).reduce((a, s) => a + s.retained, 0),
    },
    errors,
  };

  gate.updateRequest(requestId, { status: 'completed', plan_hash: plan.hash, completed_at: receipt.executedAt, operator: approval.operator });
  const ledgerEntry = gate.appendLedger('erasure.executed', {
    requestId,
    operator: approval.operator,
    planHash: plan.hash,
    totals: receipt.totals,
    systems: result,
    errors: errors.length,
  });
  receipt.ledger = ledgerEntry;

  const verification = verifyErasure(requestId, request.subject, plan);
  gate.appendLedger('erasure.verified', {
    requestId,
    residual: verification.residual,
    retained: verification.retained,
    suppressed: verification.suppressed,
    clean: verification.clean,
  });
  receipt.verification = verification;
  return { ok: errors.length === 0, receipt, errors };
}

function tally() { return { destroyed: 0, pseudonymized: 0, suppressed: 0, retained: 0 }; }

function normalizeNameSafe(v) { return String(v || '').trim().toLowerCase(); }

function checkDrift(items) {
  const drift = [];
  const dbs = {};
  for (const item of items) {
    if (item.verdict === 'RETAIN' || item.verdict === 'SUPPRESS') continue;
    const file = `${item.system}.sqlite`;
    dbs[file] = dbs[file] || open(file);
    const table = item.table;
    const count = tableExists(dbs[file], table) ? dbs[file].prepare(`SELECT count(*) c FROM "${table}" WHERE ${whereClause(item)}`).get(...whereArgs(item)).c : 0;
    if (count === 0) drift.push(item.ref);
  }
  for (const db of Object.values(dbs)) db.close();
  return drift;
}

function tableExists(db, table) {
  return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(table);
}

function whereClause(item) {
  if (item.system === 'warehouse' && item.table === 'segment_membership') return 'customer_key = ? AND segment = ?';
  if (item.table === 'contacts') return 'id = ?';
  if (item.table === 'contact_emails' || item.table === 'contact_phones' || item.table === 'notes' || item.table === 'consent_records' || item.table === 'tickets') return 'id = ?';
  if (item.table === 'dim_customer') return 'customer_key = ?';
  if (item.table === 'fct_orders' || item.table === 'fct_events' || item.table === 'fct_support') return item.table === 'fct_orders' ? 'order_key = ?' : item.table === 'fct_events' ? 'event_key = ?' : 'interaction_key = ?';
  if (item.table === 'log_events') return 'id = ?';
  if (item.table === 'objects') return 'id = ?';
  return '1 = 0';
}

function whereArgs(item) {
  if (item.system === 'warehouse' && item.table === 'segment_membership') {
    const [key, segment] = String(item.pk).split(':');
    return [Number(key), segment];
  }
  if (item.system === 'warehouse' && item.table !== 'dim_customer') return [Number(item.pk)];
  if (item.system === 'warehouse' && item.table === 'dim_customer') return [Number(item.pk)];
  return [item.pk];
}

function destroy(item) {
  const db = open(`${item.system}.sqlite`);
  db.exec('BEGIN');
  const stmt = db.prepare(`DELETE FROM "${item.table}" WHERE ${whereClause(item)}`);
  const info = stmt.run(...whereArgs(item));
  db.exec('COMMIT');
  db.close();
  if (item.system === 'backups' && item.table === 'objects' && item.meta && item.meta.object_path) {
    // The object body on disk is the copy that matters; remove it too.
    const candidate = path.join(DATA_DIR, item.meta.object_path);
    if (fs.existsSync(candidate)) fs.unlinkSync(candidate);
  }
  return info.changes;
}

function pseudonymize(item) {
  const db = open('warehouse.sqlite');
  db.exec('BEGIN');
  const token = pseudonymToken();
  const info = db.prepare("UPDATE fct_events SET customer_key = ?, ip = '0.0.0.0', props_json = ? WHERE event_key = ?")
    .run(token, JSON.stringify({ pseudonymized: true }), Number(item.pk));
  db.exec('COMMIT');
  db.close();
  return info.changes;
}

function suppress(item, requestId) {
  const db = open('backups.sqlite');
  const snapshotId = (item.snapshot && item.snapshot.id) || String(item.pk).replace(/-0099$/, '');
  const id = `SUP-${crypto.randomBytes(4).toString('hex')}`;
  db.prepare('INSERT INTO suppression_register VALUES (?,?,?,?,?,?)').run(
    id, snapshotId, item.pk, `sha256:${crypto.createHash('sha256').update(String(item.pk)).digest('hex').slice(0, 16)}`,
    `erasure ${requestId} · suppression re-applied on restore`, new Date().toISOString()
  );
  db.close();
  return 1;
}

function verifyErasure(requestId, subject, plan) {
  const identity = buildIdentity(subject);
  const ctx = { matchedKeys: [] };
  let residual = 0;
  const bySystem = {};
  for (const sys of SYSTEMS) {
    const out = huntSystem(sys.id, identity, ctx);
    let live = 0;
    for (const r of out.records) {
      const c = classify(r);
      if (c.verdict !== 'RETAIN' && c.verdict !== 'SUPPRESS') live += 1;
    }
    bySystem[sys.id] = { live, total: out.records.length };
    residual += live;
  }
  const retainedItems = plan.items.filter((i) => i.verdict === 'RETAIN');
  const suppressedItems = plan.items.filter((i) => i.verdict === 'SUPPRESS');
  const retainedPresent = retainedItems.filter((i) => rowExists(i)).length;
  return {
    checkedAt: new Date().toISOString(),
    residual,
    retained: retainedItems.length,
    retainedPresent,
    suppressed: suppressedItems.length,
    bySystem,
    clean: residual === 0 && retainedPresent === retainedItems.length,
    method: 'full re-hunt with the same identifiers, then a row check on every retained record',
  };
}

function rowExists(item) {
  const db = open(`${item.system}.sqlite`);
  const ok = tableExists(db, item.table) && db.prepare(`SELECT count(*) c FROM "${item.table}" WHERE ${whereClause(item)}`).get(...whereArgs(item)).c > 0;
  db.close();
  return ok;
}

function restorePreview() {
  const db = open('backups.sqlite');
  const markers = db.prepare('SELECT * FROM suppression_register').all();
  db.close();
  return {
    snapshots: markers.length,
    markers: markers.map((m) => ({ id: m.id, snapshot: m.snapshot_id, object: m.object_id, reason: m.reason, appliedAt: m.applied_at })),
    note: markers.length
      ? 'A restore of these snapshots re-applies the suppression register before the data is served.'
      : 'No suppression markers registered.',
  };
}

module.exports = { runHunt, buildPlan, executePlan, verifyErasure, restorePreview, countVerdicts };
