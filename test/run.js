'use strict';

// The tests that matter: the gate holds, the hunt is real, and the law is obeyed.
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

process.env.DATA_DIR = path.join(__dirname, '..', 'data-test');

const { ensureSeeded } = require('../lib/seed');
const { SUBJECT } = require('../lib/seed-subject');
const agent = require('../lib/agent');
const gate = require('../lib/gate');
const { MANIFEST, allows, classify } = require('../lib/policy');
const { normalizePhone, normalizeEmail, buildIdentity } = require('../lib/identity');

const subject = {
  fullName: SUBJECT.fullName,
  emails: SUBJECT.emails,
  phones: SUBJECT.phones,
  city: SUBJECT.city,
  address: SUBJECT.address,
  requester: SUBJECT.fullName,
};

function freshWorld() {
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
  ensureSeeded();
}

test('seed and hunt', async (t) => {
  freshWorld();

  await t.test('hunt finds the subject in all four systems', () => {
    const hunt = agent.runHunt(subject);
    const systems = new Set(hunt.records.map((r) => r.system));
    assert.deepStrictEqual([...systems].sort(), ['backups', 'crm', 'logs', 'warehouse']);
    assert.ok(hunt.records.length > 500, 'expected a real footprint');
  });

  await t.test('name-only matches are rejected, not counted', () => {
    const hunt = agent.runHunt(subject);
    assert.ok(hunt.rejected >= 2, 'two decoys share the name');
    const names = hunt.records.map((r) => r.summary).join(' ');
    assert.ok(!names.includes('Pune'), 'a decoy in Pune must not be in the results');
    assert.ok(!names.includes('Hyderabad'), 'a decoy in Hyderabad must not be in the results');
  });

  await t.test('classification covers every record with a cited rule', () => {
    const hunt = agent.runHunt(subject);
    for (const r of hunt.records) {
      assert.ok(r.ruleId, 'every record has a rule');
      assert.ok(r.basis && r.basis.length > 20, 'every rule cites its obligation');
      assert.ok(['DESTROY', 'RETAIN', 'SUPPRESS', 'PSEUDONYMIZE', 'ASK'].includes(r.verdict));
    }
  });

  await t.test('tax invoices and consent proof are retained, not destroyed', () => {
    const hunt = agent.runHunt(subject);
    const orders = hunt.records.filter((r) => r.table === 'fct_orders');
    const consent = hunt.records.filter((r) => r.table === 'consent_records');
    assert.ok(orders.length >= 10 && orders.every((r) => r.verdict === 'RETAIN'));
    assert.ok(consent.length >= 3 && consent.every((r) => r.verdict === 'RETAIN'));
  });

  await t.test('an open dispute and an investigation hold are retained', () => {
    const hunt = agent.runHunt(subject);
    const openTicket = hunt.records.find((r) => r.table === 'tickets' && r.meta && r.meta.status === 'open');
    const held = hunt.records.find((r) => r.table === 'log_events' && r.meta && r.meta.hold_reason);
    assert.ok(openTicket && openTicket.verdict === 'RETAIN');
    assert.ok(held && held.verdict === 'RETAIN');
  });

  await t.test('the ambiguous record forces an operator decision', () => {
    const hunt = agent.runHunt(subject);
    const ask = hunt.records.filter((r) => r.verdict === 'ASK');
    assert.strictEqual(ask.length, 1);
  });
});

test('the gate holds', async (t) => {
  freshWorld();
  const hunt = agent.runHunt(subject);
  const plan = agent.buildPlan(hunt, {});
  const decisions = {};
  for (const i of plan.items.filter((x) => x.verdict === 'ASK')) decisions[i.ref] = 'DESTROY';
  const signedPlan = agent.buildPlan(hunt, decisions);

  await t.test('refuses to execute without a token', () => {
    const out = agent.executePlan({ requestId: hunt.requestId, plan: signedPlan, approvalToken: '', operator: 'Swayams Mohanty' });
    assert.strictEqual(out.ok, false);
  });

  await t.test('refuses an unresolved ASK item', () => {
    const out = agent.executePlan({ requestId: hunt.requestId, plan, approvalToken: gate.mintApproval({ planHashValue: plan.hash, operator: 'X Y', requestId: hunt.requestId }).token, operator: 'X Y' });
    assert.strictEqual(out.ok, false);
    assert.match(out.error, /unresolved/i);
  });

  await t.test('refuses a token signed for a different plan', () => {
    const other = gate.mintApproval({ planHashValue: 'deadbeef', operator: 'Swayams Mohanty', requestId: hunt.requestId });
    const out = agent.executePlan({ requestId: hunt.requestId, plan: signedPlan, approvalToken: other.token, operator: 'Swayams Mohanty' });
    assert.strictEqual(out.ok, false);
    assert.match(out.error, /different plan/i);
  });

  await t.test('refuses a tampered plan', () => {
    const tampered = JSON.parse(JSON.stringify(signedPlan));
    tampered.items[0].verdict = 'RETAIN';
    const approval = gate.mintApproval({ planHashValue: signedPlan.hash, operator: 'Swayams Mohanty', requestId: hunt.requestId });
    const out = agent.executePlan({ requestId: hunt.requestId, plan: tampered, approvalToken: approval.token, operator: 'Swayams Mohanty' });
    assert.strictEqual(out.ok, false);
  });

  await t.test('refuses a different operator than the one who signed', () => {
    const approval = gate.mintApproval({ planHashValue: signedPlan.hash, operator: 'Swayams Mohanty', requestId: hunt.requestId });
    const out = agent.executePlan({ requestId: hunt.requestId, plan: signedPlan, approvalToken: approval.token, operator: 'Someone Else' });
    assert.strictEqual(out.ok, false);
  });

  await t.test('refuses a token minted for another request', () => {
    const approval = gate.mintApproval({ planHashValue: signedPlan.hash, operator: 'Swayams Mohanty', requestId: 'DSR-OTHER' });
    const out = agent.executePlan({ requestId: hunt.requestId, plan: signedPlan, approvalToken: approval.token, operator: 'Swayams Mohanty' });
    assert.strictEqual(out.ok, false);
  });

  await t.test('refuses an expired token', () => {
    const approval = gate.mintApproval({ planHashValue: signedPlan.hash, operator: 'Swayams Mohanty', requestId: hunt.requestId, ttlSeconds: -1 });
    const out = agent.executePlan({ requestId: hunt.requestId, plan: signedPlan, approvalToken: approval.token, operator: 'Swayams Mohanty' });
    assert.strictEqual(out.ok, false);
    assert.match(out.error, /expired/i);
  });

  await t.test('manifest refuses an operation it does not allow', () => {
    assert.strictEqual(allows('warehouse', 'fct_orders', 'delete'), false);
    assert.strictEqual(allows('crm', 'consent_records', 'delete'), false);
    assert.strictEqual(allows('crm', 'contacts', 'delete'), true);
  });

  await t.test('a valid approval executes exactly once', () => {
    const approval = gate.mintApproval({ planHashValue: signedPlan.hash, operator: 'Swayams Mohanty', requestId: hunt.requestId });
    const out = agent.executePlan({ requestId: hunt.requestId, plan: signedPlan, approvalToken: approval.token, operator: 'Swayams Mohanty' });
    assert.strictEqual(out.ok, true, out.error || '');
    const again = agent.executePlan({ requestId: hunt.requestId, plan: signedPlan, approvalToken: approval.token, operator: 'Swayams Mohanty' });
    assert.strictEqual(again.ok, false, 'a replay must be refused');
  });
});

test('after execution', async (t) => {
  const hunt = agent.runHunt(subject);
  const plan = agent.buildPlan(hunt, {});

  await t.test('no live copies remain for the subject', () => {
    const v = agent.verifyErasure('check', subject, { items: plan.items });
    assert.strictEqual(v.residual, 0);
    assert.strictEqual(v.clean, true);
  });

  await t.test('retained records are still present', () => {
    const v = agent.verifyErasure('check', subject, { items: plan.items });
    assert.strictEqual(v.retainedPresent, v.retained);
  });

  await t.test('suppression markers exist for sealed backups', () => {
    const r = agent.restorePreview();
    assert.ok(r.markers.length >= 3);
  });

  await t.test('the ledger chain validates', () => {
    const chain = gate.verifyChain();
    assert.strictEqual(chain.ok, true);
    assert.ok(chain.count > 3);
  });

  await t.test('the ledger cannot be edited or deleted', () => {
    const db = gate.controlDb();
    assert.throws(() => db.exec("UPDATE ledger SET type = 'tampered' WHERE seq = 1"), /append-only/);
    assert.throws(() => db.exec('DELETE FROM ledger WHERE seq = 1'), /append-only/);
    db.close();
  });
});

test('identity normalisation', async (t) => {
  await t.test('phone numbers compare on the last ten digits', () => {
    assert.strictEqual(normalizePhone('+91 98450 21734'), '9845021734');
    assert.strictEqual(normalizePhone('098450-21734'), '9845021734');
  });
  await t.test('emails are case and space insensitive', () => {
    assert.strictEqual(normalizeEmail('  Ananya.Rao@Gmail.com '), 'ananya.rao@gmail.com');
  });
  await t.test('a name alone is never a strong match', () => {
    const id = buildIdentity(subject);
    assert.ok(id.nameVariants.includes('ananya r.'));
  });
});
