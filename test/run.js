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

test('the statutory clock and the rule ledger', async (t) => {
  freshWorld();
  const hunt = agent.runHunt(subject);
  const plan = agent.buildPlan(hunt, {});
  const decisions = {};
  for (const i of plan.items.filter((x) => x.verdict === 'ASK')) decisions[i.ref] = 'DESTROY';
  const signedPlan = agent.buildPlan(hunt, decisions);

  await t.test('the deadline is thirty days from intake', () => {
    assert.ok(hunt.deadline, 'the hunt must carry the clock');
    assert.strictEqual(hunt.deadline.slaDays, 30);
    const days = (new Date(hunt.deadline.dueAt) - new Date(hunt.deadline.receivedAt)) / 86400000;
    assert.strictEqual(Math.round(days), 30);
    assert.strictEqual(hunt.deadline.overdue, false);
  });

  await t.test('the receipt carries the same deadline and a rule breakdown', () => {
    const approval = gate.mintApproval({ planHashValue: signedPlan.hash, operator: 'Swayams Mohanty', requestId: hunt.requestId });
    const out = agent.executePlan({ requestId: hunt.requestId, plan: signedPlan, approvalToken: approval.token, operator: 'Swayams Mohanty' });
    assert.strictEqual(out.ok, true, out.error || '');
    const r = out.receipt;
    assert.ok(r.deadline && r.deadline.dueAt, 'the receipt must state the statutory deadline');
    assert.strictEqual(r.deadline.slaDays, 30);
    assert.ok(Array.isArray(r.coverage) && r.coverage.length > 0, 'every outcome must be traceable to a rule');
    const covered = r.coverage.reduce((a, c) => a + c.total, 0);
    assert.strictEqual(covered, signedPlan.items.length, 'every item in the plan is accounted for by a rule');
    for (const c of r.coverage) {
      const counted = Object.values(c.verdicts).reduce((a, n) => a + n, 0);
      assert.strictEqual(counted, c.total, 'a rule row must add up to its own total');
    }
  });
});

test('bad input is refused with a sentence, not a crash', async (t) => {
  const { validateSubject } = require('../lib/validate');
  const first = (body) => { const r = validateSubject(body); return r.ok ? null : r.errors[0].message; };
  await t.test('nothing at all is refused', () => {
    assert.match(first({}) || '', /name, an email address or a phone/i);
  });
  await t.test('a malformed email is refused', () => {
    assert.match(first({ fullName: 'A Person', emails: ['not-an-email'] }) || '', /does not look like an email/i);
  });
  await t.test('a stub phone number is refused', () => {
    assert.match(first({ fullName: 'A Person', phones: ['12'] }) || '', /does not look like a phone/i);
  });
  await t.test('a real subject passes', () => {
    assert.strictEqual(validateSubject({ fullName: 'A Person', emails: ['a@b.co'], phones: ['+919999888877'] }).ok, true);
  });
  await t.test('an absurdly long name is refused', () => {
    assert.match(first({ fullName: 'x'.repeat(200) }) || '', /too long/i);
  });
});

test('identity normalisation', async (t) => {
  await t.test('phone numbers compare on the last ten digits', () => {
    assert.strictEqual(normalizePhone('+91 98450 21734'), '9845021734');
    assert.strictEqual(normalizePhone('098450-21734'), '9845021734');
  });
  await t.test('emails are case and space insensitive', () => {
    assert.strictEqual(normalizeEmail('  Anwesha.Rath@Gmail.com '), 'anwesha.rath@gmail.com');
  });
  await t.test('a name alone is never a strong match', () => {
    const id = buildIdentity(subject);
    assert.ok(id.nameVariants.includes('anwesha r.'));
  });
});

test('a tool dying mid-run aborts the run instead of faking a finish', async (t) => {
  freshWorld();
  const hunt = agent.runHunt(subject);
  const decisions = {};
  for (const i of hunt.records.filter((x) => x.verdict === 'ASK')) decisions[i.ref] = 'DESTROY';
  const plan = agent.buildPlan(hunt, decisions);
  const approval = gate.mintApproval({ planHashValue: plan.hash, operator: 'Swayams Mohanty', requestId: hunt.requestId });

  process.env.ERASURE_FAULT = 'warehouse_down';
  let out;
  try {
    out = agent.executePlan({ requestId: hunt.requestId, plan, approvalToken: approval.token, operator: 'Swayams Mohanty' });
  } finally {
    delete process.env.ERASURE_FAULT;
  }

  await t.test('the run is refused, not reported as complete', () => {
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.aborted, true);
    assert.match(out.error, /warehouse stopped responding/i);
    assert.match(out.error, /never attempted/i);
  });

  await t.test('the request is left aborted, so it can be resumed rather than replayed', () => {
    const req = gate.getRequest(hunt.requestId);
    assert.strictEqual(req.status, 'aborted');
  });

  await t.test('the ledger records the exact point it stopped, not a completion', () => {
    const entries = gate.readLedger();
    const aborted = entries.filter((e) => e.type === 'erasure.aborted');
    assert.strictEqual(aborted.length, 1);
    assert.strictEqual(aborted[0].payload.stoppedAt.system, 'warehouse');
    assert.ok(aborted[0].payload.applied < aborted[0].payload.ofTotal);
    assert.strictEqual(entries.filter((e) => e.type === 'erasure.executed').length, 0);
    assert.strictEqual(gate.verifyChain().ok, true);
  });

  await t.test('what already landed is counted honestly and the rest is untouched', () => {
    const v = agent.verifyErasure(hunt.requestId, subject, { items: plan.items });
    assert.ok(v.residual > 0, 'the warehouse copies are still there and the report must say so');
    assert.strictEqual(v.clean, false);
  });
});

test('a third party can check a receipt without the operator key', async (t) => {
  const { verifyReceipt, verifyChain, entryHash } = require('../lib/verify');

  // a self-contained chain, built with the same canonical form the engine uses
  const build = () => {
    const rows = [
      ['request.opened', { requestId: 'DSR-TEST-1', subject: { name: 'Test Subject' } }],
      ['hunt.completed', { requestId: 'DSR-TEST-1', scanned: 100, records: 4 }],
      ['approval.minted', { requestId: 'DSR-TEST-1', operator: 'Swayams Mohanty', planHash: 'a'.repeat(64), nonce: 'n1', exp: 0 }],
      ['erasure.executed', { requestId: 'DSR-TEST-1', operator: 'Swayams Mohanty', planHash: 'a'.repeat(64), totals: { destroyed: 2, pseudonymized: 1, retained: 1 } }],
    ];
    const entries = [];
    let prev = 'GENESIS';
    rows.forEach(([type, payload], i) => {
      const ts = new Date(Date.UTC(2026, 11, 12, 10, 0, i)).toISOString();
      const hash = entryHash({ ts, type, payload, prev });
      entries.push({ seq: i + 1, ts, type, payload, prev, hash });
      prev = hash;
    });
    return entries;
  };

  const entries = build();
  const exec = entries[3];
  const receipt = {
    requestId: 'DSR-TEST-1',
    operator: 'Swayams Mohanty',
    planHash: 'a'.repeat(64),
    executedAt: '2026-12-12T10:03:30.000Z',
    totals: exec.payload.totals,
    verification: { residual: 0, retained: 1, retainedPresent: 1 },
    ledger: { seq: exec.seq, hash: exec.hash, prev: exec.prev },
    deadline: { receivedAt: '2026-12-12T10:00:00.000Z', dueAt: '2027-01-11T10:00:00.000Z', slaDays: 30, daysRemaining: 29, overdue: false },
  };

  await t.test('the chain the engine wrote is intact', () => {
    assert.strictEqual(verifyChain(build()).ok, true);
    const live = gate.readLedger(500).slice().sort((a, b) => a.seq - b.seq);
    assert.ok(live.length > 0);
    assert.strictEqual(verifyChain(live).ok, true);
  });

  await t.test('an honest receipt passes', () => {
    const out = verifyReceipt(receipt, entries);
    const failed = out.checks.filter((c) => !c.ok);
    assert.deepStrictEqual(failed, [], `unexpected failures: ${JSON.stringify(failed)}`);
    assert.strictEqual(out.ok, true);
    assert.strictEqual(out.chain.ok, true);
  });

  await t.test('a receipt claiming a different plan is caught', () => {
    const out = verifyReceipt(Object.assign({}, receipt, { planHash: 'f'.repeat(64) }), entries);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.checks.find((c) => c.key === 'plan').ok, false);
  });

  await t.test('a receipt with live copies left is caught', () => {
    const out = verifyReceipt(Object.assign({}, receipt, { verification: { residual: 3, retained: 1, retainedPresent: 1 } }), entries);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.checks.find((c) => c.key === 'residual').ok, false);
  });

  await t.test('a receipt naming an entry that is not there is caught', () => {
    const out = verifyReceipt(Object.assign({}, receipt, { ledger: { seq: 99, hash: 'b'.repeat(64), prev: 'c'.repeat(64) } }), entries);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.checks.find((c) => c.key === 'entry').ok, false);
  });

  await t.test('an edited ledger entry breaks the chain at that entry', () => {
    const tampered = entries.map((e) => (e.seq === exec.seq ? Object.assign({}, e, { payload: Object.assign({}, e.payload, { totals: { destroyed: 1 } }) }) : e));
    const chain = verifyChain(tampered);
    assert.strictEqual(chain.ok, false);
    assert.strictEqual(chain.brokenAt, exec.seq);
    assert.strictEqual(verifyReceipt(receipt, tampered).ok, false);
  });

  await t.test('a missing ledger entry breaks the chain', () => {
    const holed = entries.filter((e) => e.seq !== 3);
    assert.strictEqual(verifyChain(holed).ok, false);
  });

  await t.test('nothing at all is refused, not crashed', () => {
    assert.strictEqual(verifyReceipt(null, entries).ok, false);
    assert.strictEqual(verifyReceipt({}, entries).ok, false);
    assert.strictEqual(verifyChain([]).ok, false);
    assert.strictEqual(verifyChain(null).ok, false);
  });
});


test('the engine holds under load and failure', async (t) => {
  await t.test('a request can only be claimed once at a time', () => {
    const id = gate.createRequest({ subject: { fullName: 'Claim Test', emails: ['claim@example.com'] } });
    const req = { id };
    const first = gate.claimRequest(req.id, 'Swayams Mohanty');
    assert.strictEqual(first.ok, true);
    const second = gate.claimRequest(req.id, 'Someone Else');
    assert.strictEqual(second.ok, false);
    assert.strictEqual(second.code, 'E_BUSY');
    gate.releaseRequest(req.id, 'planned');
    assert.strictEqual(gate.claimRequest(req.id, 'Swayams Mohanty').ok, true);
    gate.releaseRequest(req.id, 'planned');
  });

  await t.test('a finished request cannot be claimed again', () => {
    const entries = gate.readLedger(500);
    const executed = entries.find((e) => e.type === 'erasure.executed');
    if (!executed) return; // nothing executed in this run yet
    const again = gate.claimRequest(executed.payload.requestId, 'Swayams Mohanty');
    assert.strictEqual(again.ok, false);
    assert.strictEqual(again.code, 'E_ALREADY_EXECUTED');
  });

  await t.test('a system slower than the budget is retried once, then typed as a timeout', () => {
    const started = Date.now();
    let calls = 0;
    const slow = () => { calls += 1; const until = Date.now() + 40; while (Date.now() < until) {} return 'late'; };
    assert.throws(() => agent.callSystem(slow, 'warehouse', 10), (err) => err.code === 'SYSTEM_TIMEOUT' && err.system === 'warehouse');
    assert.strictEqual(calls, 2, 'it must try once more before giving up');
    assert.ok(Date.now() - started >= 40);
  });

  await t.test('a system that answers inside the budget is not retried', () => {
    let calls = 0;
    const out = agent.callSystem(() => { calls += 1; return 'ok'; }, 'crm');
    assert.strictEqual(out, 'ok');
    assert.strictEqual(calls, 1);
  });
});

test('input at the boundary is validated in one place, with codes', async (t) => {
  const v = require('../lib/validate');
  const codes = (r) => r.errors.map((e) => e.code);

  await t.test('a good subject passes and is normalised', () => {
    const r = v.validateSubject({ fullName: '  Anwesha Rath  ', emails: [' a.rath@northstar.co.in '], phones: ['+91 98450 21734'] });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.value.fullName, 'Anwesha Rath');
    assert.deepStrictEqual(r.value.emails, ['a.rath@northstar.co.in']);
  });

  await t.test('an unknown field is refused by name', () => {
    const r = v.validateSubject({ fullName: 'Anwesha Rath', aadhaar: '1234' });
    assert.strictEqual(r.ok, false);
    assert.ok(codes(r).includes('E_UNKNOWN_FIELD'));
    assert.ok(r.errors.some((e) => e.field === 'aadhaar'));
  });

  await t.test('an empty subject, a bad email and a stub phone each get their own code', () => {
    assert.ok(codes(v.validateSubject({})).includes('E_SUBJECT_EMPTY'));
    assert.ok(codes(v.validateSubject({ emails: ['not-an-email'] })).includes('E_EMAIL_FORMAT'));
    assert.ok(codes(v.validateSubject({ phones: ['123'] })).includes('E_PHONE_FORMAT'));
  });

  await t.test('wrong types are refused rather than coerced', () => {
    assert.ok(codes(v.validateSubject({ fullName: 42 })).includes('E_NAME_NOT_STRING'));
    assert.ok(codes(v.validateSubject({ emails: 'a@b.co' })).includes('E_EMAILS_NOT_LIST'));
    assert.ok(codes(v.validateSubject(null)).includes('E_BODY_NOT_OBJECT'));
  });

  await t.test('decisions must name real records and real verdicts', () => {
    const refs = new Set(['r1', 'r2']);
    assert.strictEqual(v.validateDecisions({ r1: 'KEEP' }, refs).ok, false);
    assert.ok(v.validateDecisions({ r1: 'KEEP' }, refs).errors.some((e) => e.code === 'E_BAD_VERDICT'));
    assert.ok(v.validateDecisions({ r9: 'RETAIN' }, refs).errors.some((e) => e.code === 'E_UNKNOWN_RECORD'));
    assert.strictEqual(v.validateDecisions({ r1: 'RETAIN' }, refs).ok, true);
  });

  await t.test('an operator has to be a name', () => {
    assert.strictEqual(v.validateOperator('  ab ').errors[0].code, 'E_OPERATOR_SHORT');
    assert.strictEqual(v.validateOperator('Swayams Mohanty').value, 'Swayams Mohanty');
  });
});

test('a destroyed record cannot be brought back, and the probe proves it can find one', async (t) => {
  freshWorld();
  const hunt = agent.runHunt(subject);
  let plan = agent.buildPlan(hunt, {});
  const decisions = {};
  for (const it of plan.items) if (it.verdict === 'ASK') decisions[it.ref] = 'KEEP';
  plan = agent.buildPlan(hunt, decisions);
  const approval = gate.mintApproval({ planHashValue: plan.hash, operator: 'Swayams Mohanty', requestId: hunt.requestId });
  const out = agent.executePlan({ requestId: hunt.requestId, plan, approvalToken: approval.token, operator: 'Swayams Mohanty' });
  assert.strictEqual(out.ok, true, 'the erase itself has to succeed first');

  const probe = agent.resurrectionAttempt(plan.items, { requestId: hunt.requestId, limit: 3 });

  await t.test('every route back is refused, with a reason on each', () => {
    assert.ok(probe.attempted >= 1, 'at least one destroyed record is probed');
    assert.strictEqual(probe.clean, true);
    for (const a of probe.attempts) {
      assert.strictEqual(a.routes.length, 3, 'live table, sealed backup, re-insert');
      for (const r of a.routes) {
        assert.strictEqual(r.outcome, 'refused');
        assert.ok(r.reason && r.reason.length > 30, 'each refusal explains itself');
      }
      assert.strictEqual(a.routes[0].answer, '0 rows', 'the row is really not in the live table');
    }
  });

  await t.test('the same probe finds a record the law keeps', () => {
    assert.ok(probe.control, 'a retained record is probed as the control');
    assert.ok(probe.control.rows >= 1, 'the probe can find data when data is there');
  });
});

test('a run that dies mid-flight can say exactly what landed, and the request is not left locked', async () => {
  freshWorld();
  const hunt = agent.runHunt(subject);
  const plan = agent.buildPlan(hunt, {});
  const claim = gate.claimRequest(hunt.requestId, 'Swayams Mohanty');
  assert.strictEqual(claim.ok, true, 'the run takes the claim before it starts mutating');

  // stand in for a process that stopped after three items and died inside the fourth
  const dir = path.join(process.env.DATA_DIR, 'journal');
  fs.mkdirSync(dir, { recursive: true });
  const rows = [];
  for (let i = 0; i < 3; i += 1) {
    rows.push({ i, phase: 'begin', ref: plan.items[i].ref, verdict: plan.items[i].verdict, at: new Date().toISOString() });
    rows.push({ i, phase: 'done', ref: plan.items[i].ref, verdict: plan.items[i].verdict, at: new Date().toISOString() });
  }
  rows.push({ i: 3, phase: 'begin', ref: plan.items[3].ref, verdict: plan.items[3].verdict, at: new Date().toISOString() });
  fs.writeFileSync(path.join(dir, `${hunt.requestId}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');

  const rec = agent.recoverRun(hunt.requestId);
  assert.strictEqual(rec.ok, true);
  assert.strictEqual(rec.applied, 3, 'three items landed');
  assert.strictEqual(rec.inFlight, 1, 'one item was begun and never confirmed');
  assert.strictEqual(rec.resumeFrom, 4, 'the run resumes at the item that died');
  assert.strictEqual(rec.status, 'interrupted');
  assert.strictEqual(rec.resumeRequiresFreshSignature, true, 'a resumed run needs a new operator signature');

  const again = gate.claimRequest(hunt.requestId, 'Swayams Mohanty');
  assert.strictEqual(again.ok, true, 'a recovered request can be claimed again instead of staying locked forever');
});
