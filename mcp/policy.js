#!/usr/bin/env node
'use strict';
// Operator-side tool. Run this OUTSIDE the agent, in a terminal, to authorise a
// policy for one request. The agent has no access to the signing secret, so it
// cannot mint one of these for itself.
//
//   node mcp/policy.js --requestId DSR-2026-XXXXXX --operator "Swayams Mohanty"
//   node mcp/policy.js --requestId DSR-2026-XXXXXX --operator "Swayams Mohanty" --policy keep-all-ask

const fs = require('node:fs');
const path = require('node:path');
const gate = require('../lib/gate.js');

const args = process.argv.slice(2);
const get = (k) => {
  const i = args.indexOf('--' + k);
  return i >= 0 ? args[i + 1] : null;
};
const requestId = get('requestId');
const operator = get('operator');
const policy = get('policy') || 'keep-all-ask';
if (!requestId || !operator) {
  console.error('usage: node mcp/policy.js --requestId <id> --operator "<name>" [--policy keep-all-ask]');
  process.exit(1);
}

const grant = { requestId, policy, operator, at: new Date().toISOString() };
grant.signature = gate.sign(grant);

const file = process.env.ERASURE_POLICY || path.join(__dirname, 'policy.jsonl');
fs.appendFileSync(file, JSON.stringify(grant) + '\n');
console.log('policy granted:', JSON.stringify({ requestId, policy, operator, at: grant.at }));
console.log('written to', file);
