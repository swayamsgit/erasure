'use strict';

// Third-party receipt check.
//
// A receipt is only worth something if someone who was not in the room can check
// it. This module recomputes the published ledger's hash chain and tests a receipt
// against it. It needs no secret: the chain is plain SHA-256 over a canonical form,
// so anyone holding the ledger can recompute it.
//
// What it cannot do, and says plainly: it cannot prove who signed. That is an
// HMAC over the plan hash with the operator's key, and only the operator holds
// that key. This checks that the record is intact and that the receipt matches it.

const crypto = require('node:crypto');

const SLA_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256(value) {
  return crypto.createHash('sha256').update(canonical(value)).digest('hex');
}

function entryHash(entry) {
  return sha256({ ts: entry.ts, type: entry.type, payload: entry.payload, prev: entry.prev });
}

// entries: ascending by seq, each {seq, ts, type, payload, prev, hash}
function verifyChain(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { ok: false, count: 0, head: null, reason: 'no ledger entries were supplied' };
  }
  const rows = entries.slice().sort((a, b) => a.seq - b.seq);
  let prev = 'GENESIS';
  for (const row of rows) {
    if (!row || typeof row !== 'object' || !row.type || !row.ts || !row.hash) {
      return { ok: false, count: rows.length, head: null, reason: `entry ${row && row.seq} is not a ledger entry` };
    }
    if (row.prev !== prev) {
      return { ok: false, count: rows.length, head: null, reason: `entry ${row.seq} does not follow the one before it`, brokenAt: row.seq };
    }
    if (entryHash(row) !== row.hash) {
      return { ok: false, count: rows.length, head: null, reason: `entry ${row.seq} has been changed since it was written`, brokenAt: row.seq };
    }
    prev = row.hash;
  }
  return { ok: true, count: rows.length, head: prev };
}

function daysBetween(a, b) {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / DAY_MS);
}

// receipt: the object the console exports (receipt, or {receipt, plan})
// ledger:   the published entries
function verifyReceipt(input, ledgerEntries) {
  const receipt = input && input.receipt ? input.receipt : input;
  const checks = [];
  const add = (key, label, ok, detail) => checks.push({ key, label, ok: !!ok, detail: detail || '' });

  if (!receipt || typeof receipt !== 'object') {
    add('shape', 'the receipt is readable', false, 'nothing was supplied, or it is not an object');
    return { ok: false, checks, chain: null, receipt: null };
  }

  const required = ['requestId', 'planHash', 'operator', 'executedAt', 'totals', 'verification', 'ledger'];
  const missing = required.filter((k) => receipt[k] == null);
  add('shape', 'the receipt carries the fields a check needs', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : `${required.length} fields present`);

  const chain = verifyChain(ledgerEntries);
  add('chain', 'the published ledger is intact', chain.ok, chain.ok ? `${chain.count} entries, head ${String(chain.head).slice(0, 16)}...` : chain.reason);

  // the entry the receipt names must exist, at that hash, with that predecessor
  const seq = receipt.ledger && receipt.ledger.seq;
  const named = Array.isArray(ledgerEntries) ? ledgerEntries.find((e) => e && e.seq === seq) : null;
  if (!named) {
    add('entry', 'the receipt names an entry in the ledger', false, `no entry ${seq == null ? '(none named)' : seq} in the published ledger`);
  } else {
    const sameHash = named.hash === receipt.ledger.hash;
    const samePrev = named.prev === receipt.ledger.prev;
    add('entry', 'the receipt names an entry in the ledger', sameHash && samePrev,
      sameHash && samePrev ? `entry ${seq} matches by hash and predecessor` : `entry ${seq} differs: ${sameHash ? 'predecessor' : 'hash'} does not match`);
  }

  // the executed entry must have been written for this exact plan
  const executed = Array.isArray(ledgerEntries) ? ledgerEntries.find((e) => e && e.type === 'erasure.executed' && e.payload && e.payload.requestId === receipt.requestId) : null;
  if (!executed) {
    add('plan', 'the ledger records an execution for this request', false, `no erasure.executed entry for ${receipt.requestId}`);
  } else {
    const samePlan = executed.payload.planHash === receipt.planHash;
    const sameOperator = !executed.payload.operator || executed.payload.operator === receipt.operator;
    add('plan', 'the ledger records an execution for this request', samePlan && sameOperator,
      samePlan && sameOperator ? `plan ${String(receipt.planHash).slice(0, 12)}... executed by ${receipt.operator}` : `${samePlan ? 'operator' : 'plan hash'} differs from the ledger entry`);
  }

  // nothing live may remain
  const v = receipt.verification || {};
  add('residual', 'no live copies remain for the subject', v.residual === 0, `residual ${v.residual == null ? 'not stated' : v.residual}`);
  add('retained', 'every retained record is still present', v.retained != null && v.retainedPresent === v.retained, `${v.retainedPresent} of ${v.retained} present`);

  // a named human signed it
  const op = String(receipt.operator || '').trim();
  add('operator', 'a named operator signed it', op.length >= 3, op ? op : 'no operator named');

  // the statutory clock
  const d = receipt.deadline;
  if (!d || !d.receivedAt || !d.dueAt) {
    add('deadline', 'the run finished inside the 30-day clock', false, 'the receipt carries no deadline');
  } else {
    const window = daysBetween(d.receivedAt, d.dueAt);
    const used = daysBetween(d.receivedAt, receipt.executedAt || d.receivedAt);
    const inWindow = window === SLA_DAYS && used <= SLA_DAYS && d.overdue !== true;
    add('deadline', 'the run finished inside the 30-day clock', inWindow, `${used} day(s) from request to execution, due ${String(d.dueAt).slice(0, 10)}`);
  }

  const ok = checks.every((c) => c.ok);
  return { ok, checks, chain, receipt: { requestId: receipt.requestId, operator: receipt.operator, planHash: receipt.planHash, executedAt: receipt.executedAt } };
}

module.exports = { verifyReceipt, verifyChain, entryHash, canonical, SLA_DAYS };
