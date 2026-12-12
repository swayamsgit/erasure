// Records the gate's own refusal sentences, produced by the real engine, for the
// console to display. Every message below is what lib/gate.js and lib/agent.js
// actually returned; nothing here is typed by hand.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { ensureSeeded } = require('./lib/seed.js');
const agent = require('./lib/agent.js');
const gate = require('./lib/gate.js');

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const OPERATOR = 'Swayams Mohanty';
const SUBJECT = {
  fullName: 'Anwesha Rath',
  emails: ['anwesha.rath@gmail.com', 'a.rath@northstar.co.in'],
  phones: ['+919845021734', '+919008433120'],
  address: '412, 12th Main, Indiranagar, Bengaluru 560038',
  city: 'Bengaluru',
  requester: 'Anwesha Rath',
  requestRef: 'web-form-8842',
};

ensureSeeded();
const hunt = agent.runHunt(SUBJECT);
const decisions = {};
let plan = agent.buildPlan(hunt, {});
for (const item of plan.items) if (item.verdict === 'ASK') decisions[item.ref] = 'KEEP';
plan = agent.buildPlan(hunt, decisions);
if (plan.unresolved > 0) throw new Error('plan still unresolved');

const run = (o) => agent.executePlan(Object.assign({ requestId: plan.requestId, plan, operator: OPERATOR }, o));
const cases = [];
const record = (key, title, claim, res) => {
  if (!res || res.ok) throw new Error(`refusal case "${key}" did not refuse: ${JSON.stringify(res).slice(0, 200)}`);
  cases.push({ key, title, claim, message: res.error });
};

// 1. no approval at all
record('no-token', 'execute with no approval', 'Nothing runs until a named operator signs.', run({ approvalToken: null }));

// 2. approval signed for a different plan
const drifted = Object.assign({}, plan, { items: plan.items.map((i, n) => (n === 0 ? Object.assign({}, i, { verdict: 'RETAIN' }) : i)) });
const driftHash = gate.planHash(drifted);
const driftToken = gate.mintApproval({ planHashValue: driftHash, operator: OPERATOR, requestId: plan.requestId });
record('plan-drift', 'sign one plan, execute another', 'The approval is bound to the exact fingerprint that was signed.', run({ approvalToken: driftToken.token }));

// 3. a different operator tries to use the signature
const otherToken = gate.mintApproval({ planHashValue: plan.hash, operator: 'R. Iyer', requestId: plan.requestId });
record('other-operator', 'a different person uses the signature', 'Only the person who signed may execute.', run({ approvalToken: otherToken.token, operator: OPERATOR }));

// 4. expired approval
const staleToken = gate.mintApproval({ planHashValue: plan.hash, operator: OPERATOR, requestId: plan.requestId, ttlSeconds: -1 });
record('expired', 'an approval past its ten minutes', 'A signature does not stay valid after its window.', run({ approvalToken: staleToken.token }));

// 5. an undecided record
const ask = hunt.records.find((r) => r.verdict === 'ASK');
if (ask) {
  const open = agent.buildPlan(hunt, {});
  record('unresolved', 'sign with a record still undecided', 'The engine will not guess on an ambiguous record.', agent.executePlan({
    requestId: open.requestId, plan: open, approvalToken: gate.mintApproval({ planHashValue: open.hash, operator: OPERATOR, requestId: open.requestId }).token, operator: OPERATOR,
  }));
}

// 6. an approval minted for a different request
const other = gate.createRequest({ subject: { fullName: 'Someone Else', emails: ['someone@example.com'] } });
const crossToken = gate.mintApproval({ planHashValue: plan.hash, operator: OPERATOR, requestId: other.id });
record('other-request', 'an approval from another request', 'A signature belongs to one request and one plan.', run({ approvalToken: crossToken.token }));

// 7. the run that succeeds, then the same approval used a second time
const good = gate.mintApproval({ planHashValue: plan.hash, operator: OPERATOR, requestId: plan.requestId });
const first = agent.executePlan({ requestId: plan.requestId, plan, approvalToken: good.token, operator: OPERATOR });
if (!first.ok) throw new Error('the clean run did not execute: ' + first.error);
record('replay', 'the same approval used twice', 'Single use: the token is spent the moment it works.', run({ approvalToken: good.token }));

const out = {
  builtAt: new Date().toISOString(),
  engine: 'lib/gate.js + lib/agent.js',
  note: 'Every sentence below is the engine\'s own error string, recorded by running the refusal.',
  cases,
};
fs.writeFileSync(path.join(ROOT, 'docs', 'refusals.json'), JSON.stringify(out, null, 2) + '\n');
fs.writeFileSync(path.join(ROOT, 'public', 'refusals.json'), JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify({ ok: true, cases: cases.map((c) => [c.key, c.message]), destroyed: first.totals }, null, 2));
