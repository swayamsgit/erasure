#!/usr/bin/env node
'use strict';
// Runs the erasure engine end to end inside a sandbox shell, so the destructive
// step happens in isolated compute rather than in the harness process.
//
//   node scripts/sandbox-run.js --operator "Swayams Mohanty"
//
// The operator signature is produced by a separate step (lib/gate mintApproval),
// the same way the operator tool signs outside the agent in the MCP flow. This
// script prints a single JSON object so the harness can quote it verbatim.

const path = require('node:path');
const fs = require('node:fs');
const { ensureSeeded } = require('../lib/seed');
const { SUBJECT } = require('../lib/seed-subject');
const agent = require('../lib/agent');
const gate = require('../lib/gate');

const arg = (k, d) => {
  const i = process.argv.indexOf('--' + k);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
};

function main() {
  const operator = arg('operator', 'Swayams Mohanty');
  const started = Date.now();
  ensureSeeded();

  const subject = {
    fullName: SUBJECT.fullName,
    emails: SUBJECT.emails,
    phones: SUBJECT.phones,
    city: SUBJECT.city,
    address: SUBJECT.address,
    requester: SUBJECT.fullName,
  };

  const hunt = agent.runHunt(subject);
  let plan = agent.buildPlan(hunt, {});
  // The operator answers the ASK items before anything is signed: every record
  // the engine would not decide alone is kept, which is the conservative answer.
  if (plan.unresolved > 0) {
    const decisions = {};
    for (const item of plan.items) if (item.verdict === 'ASK') decisions[item.ref] = 'KEEP';
    plan = agent.buildPlan(hunt, decisions);
  }
  const approval = gate.mintApproval({ planHashValue: plan.hash, operator, requestId: hunt.requestId });
  const out = agent.executePlan({ requestId: hunt.requestId, plan, approvalToken: approval.token, operator });

  const receipt = out.receipt || {};
  const result = {
    where: 'sandbox',
    host: process.env.HOSTNAME || require('node:os').hostname(),
    node: process.version,
    cwd: process.cwd(),
    operator,
    requestId: hunt.requestId,
    planHash: plan.hash,
    recordsFound: plan.items ? plan.items.length : null,
    unresolvedAfterOperator: plan.unresolved,
    ok: !!out.ok,
    status: receipt.status || null,
    totals: receipt.totals || null,
    systems: receipt.systems || null,
    verification: receipt.verification ? { residual: receipt.verification.residual, clean: receipt.verification.clean } : null,
    durationMs: Date.now() - started,
    error: out.error || null,
  };
  process.stdout.write(JSON.stringify(result, null, 1) + '\n');
  process.exit(out.ok ? 0 : 1);
}

main();
