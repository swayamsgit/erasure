#!/usr/bin/env node
'use strict';
// MCP server over the erasure engine. Speaks MCP (JSON-RPC 2.0 over stdio) so an
// agent harness can drive the real engine: hunt, plan, sign, execute, verify.
// The gate and the ledger live in this process, not in the agent: an agent can
// call sign and execute, but it cannot mint an approval or rewrite the ledger.

const readline = require('node:readline');
const { ensureSeeded } = require('../lib/seed.js');
const agent = require('../lib/agent.js');
const gate = require('../lib/gate.js');
const { systemStats } = require('../lib/systems.js');

const PROTOCOL = '2024-11-05';
const fs = require('node:fs');
const path = require('node:path');
const MEM_FILE = process.env.ERASURE_MEMORY || path.join(__dirname, 'memory.jsonl');


const POLICY_FILE = process.env.ERASURE_POLICY || path.join(__dirname, 'policy.jsonl');
function policyGrant(requestId) {
  try {
    const lines = fs.readFileSync(POLICY_FILE, 'utf8').trim().split('\n').filter(Boolean);
    for (const line of lines.reverse()) {
      let g;
      try { g = JSON.parse(line); } catch { continue; }
      if (g.requestId !== requestId) continue;
      const { signature, ...body } = g;
      const expect = gate.sign(body);
      if (signature && signature.length === expect.length && require('node:crypto').timingSafeEqual(Buffer.from(signature), Buffer.from(expect))) {
        return body;
      }
    }
  } catch {}
  return null;
}

function readMemory(limit) {
  try {
    const lines = fs.readFileSync(MEM_FILE, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-Math.max(1, Math.min(Number(limit) || 5, 50))).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}
function writeMemory(entry) {
  try { fs.appendFileSync(MEM_FILE, JSON.stringify(entry) + '\n'); } catch {}
}

const hunts = new Map();
const plans = new Map();
const plansByHash = new Map();

const SUBJECT = {
  fullName: 'Anwesha Rath',
  emails: ['anwesha.rath@gmail.com', 'a.rath@northstar.co.in'],
  phones: ['+919845021734', '+919008433120'],
  address: '412, 12th Main, Indiranagar, Bengaluru 560038',
  city: 'Bengaluru',
  requester: 'Anwesha Rath',
  requestRef: 'web-form-8842',
};

const TOOLS = [
  {
    name: 'erasure_memory',
    description:
      'Read what earlier runs of this agent did: the subject, the plan hash, what was destroyed, retained and refused, and where a run stopped. ' +
      'Call this first on any new request. It is how the agent stops rediscovering the flow every run.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', description: 'How many past runs, default 5' } } },
  },
  {
    name: 'erasure_hunt',
    description:
      'Find every record belonging to one person across the four systems (CRM, analytics warehouse, log store, sealed backup catalogue). ' +
      'Matches on email, phone or customer key; a name alone is a candidate and is rejected without a second signal. ' +
      'Returns the request id, the counts and a page of records. Use the request id for every later step.',
    inputSchema: {
      type: 'object',
      properties: {
        fullName: { type: 'string', description: 'The data subject name, e.g. Anwesha Rath' },
        emails: { type: 'array', items: { type: 'string' }, description: 'Known email addresses' },
        phones: { type: 'array', items: { type: 'string' }, description: 'Known phone numbers in E.164' },
        limit: { type: 'integer', description: 'How many records to return, default 20, max 100' },
      },
      required: ['fullName'],
    },
  },
  {
    name: 'erasure_plan',
    description:
      'Weigh every record from a hunt against the 13 retention rules and build the destruction plan. Returns the plan hash and the counts. ' +
      'Pass decisions for any record whose verdict is ASK, keyed by record ref, value KEEP or DESTROY. ' +
      'Worked example: erasure_plan { requestId: "DSR-2026-XXXXXX", decisions: { "warehouse:fct_support:990102": "KEEP" } }. ' +
      'The response tells you askRefs (still open) and unresolved; when unresolved is 0 the plan can be signed.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string' },
        decisions: { type: 'object', description: 'Map of record ref to KEEP or DESTROY', additionalProperties: { type: 'string' } },
        keepAllAsk: { type: 'boolean', description: 'Operator policy: resolve every record that needs a decision as KEEP. Use this when the operator says to keep anything ambiguous.' },
      },
      required: ['requestId'],
    },
  },
  {
    name: 'erasure_run',
    description:
      'Run the whole erasure for a request that has already been hunted: build the plan, sign it with the named operator, execute it and verify the result. ' +
      'Use this after a human has authorised the run and named themselves. If a record still needs a decision it returns needsOperator with the refs and does nothing else.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string' },
        operator: { type: 'string', description: 'Full name of the person authorising this erasure' },
        keepAllAsk: { type: 'boolean', description: 'Apply the operator policy grant (requires a grant minted outside the agent).' },
      },
      required: ['requestId', 'operator'],
    },
  },
  {
    name: 'erasure_sign',
    description:
      'Mint the single-use approval for a plan. This is the human checkpoint: it must only be called after a named operator has reviewed the plan and agreed. ' +
      'The approval is bound to the plan hash, expires in ten minutes, and can be spent once.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string' },
        planHash: { type: 'string' },
        operator: { type: 'string', description: 'Full name of the person signing' },
      },
      required: ['requestId', 'planHash', 'operator'],
    },
  },
  {
    name: 'erasure_execute',
    description:
      'Execute a signed plan. Destroys the records marked DESTROY, replaces identifiers on PSEUDONYMIZE, marks backups SUPPRESS and leaves RETAIN untouched. ' +
      'Refuses without a valid unspent approval for exactly this plan hash, or if the underlying rows drifted since the plan was built.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string' },
        token: { type: 'string' },
        operator: { type: 'string' },
      },
      required: ['requestId', 'token', 'operator'],
    },
  },
  {
    name: 'erasure_verify',
    description:
      'Hunt the same identifiers again and report what is left: live copies, retained records still present, suppression markers, and whether the ledger chain verifies. ' +
      'This is the proof a human reads at the end.',
    inputSchema: {
      type: 'object',
      properties: { requestId: { type: 'string' } },
      required: ['requestId'],
    },
  },
];

function page(records, limit) {
  const n = Math.min(Math.max(Number(limit) || 20, 1), 100);
  return {
    shown: Math.min(n, records.length),
    of: records.length,
    rows: records.slice(0, n).map((r) => ({
      ref: r.ref, system: r.system, table: r.table, field: r.meta && r.meta.field,
      verdict: r.verdict, ruleId: r.ruleId, basis: r.basis,
    })),
  };
}

const handlers = {
  async erasure_memory(args) {
    const runs = readMemory(args.limit);
    return {
      runs: runs.length,
      history: runs,
      note: runs.length ? 'this is what previous runs did; do not repeat the discovery work' : 'no earlier runs recorded',
    };
  },
  async erasure_hunt(args) {
    const subject = {
      fullName: args.fullName || SUBJECT.fullName,
      emails: args.emails || SUBJECT.emails,
      phones: args.phones || SUBJECT.phones,
      city: SUBJECT.city,
      requester: args.fullName || SUBJECT.fullName,
      requestRef: 'mcp-' + Date.now().toString(36),
    };
    const hunt = agent.runHunt(subject);
    hunts.set(hunt.requestId, hunt);
    return {
      requestId: hunt.requestId,
      systems: hunt.systems,
      counts: hunt.counts,
      scanned: hunt.scanned,
      rejected: hunt.rejected,
      note:
        hunt.rejected > 0
          ? `${hunt.rejected} candidates shared the name but had no second identifier and were refused.`
          : 'no name-only candidates were refused',
      ...page(hunt.records, args.limit),
    };
  },
  async erasure_plan(args) {
    const hunt = hunts.get(args.requestId);
    if (!hunt) throw new Error('unknown requestId; run erasure_hunt first');
    const decisions = Object.assign({}, args.decisions || {});
    let policySource = null;
    if (args.keepAllAsk) {
      const grant = policyGrant(args.requestId);
      if (!grant) {
        throw new Error(
          'keepAllAsk requires an operator policy grant for this request. The agent cannot set it: ' +
          'an operator must run `node mcp/policy.js --requestId ' + args.requestId + ' --operator "<name>"` outside the agent first.'
        );
      }
      policySource = { policy: grant.policy, operator: grant.operator, at: grant.at, signed: true };
      for (const item of agent.buildPlan(hunt, {}).items) if (item.verdict === 'ASK') decisions[item.ref] = 'KEEP';
    }
    const plan = agent.buildPlan(hunt, decisions);
    plans.set(plan.requestId, plan);
    plansByHash.set(plan.hash, plan);
    return {
      requestId: plan.requestId,
      hash: plan.hash,
      counts: plan.counts,
      unresolved: plan.unresolved,
      bySystem: plan.bySystem,
      askRefs: plan.items.filter((i) => i.verdict === 'ASK').map((i) => i.ref),
      policySource,
      nextStep:
        plan.unresolved > 0
          ? `These refs still need a decision: ${plan.items.filter((i) => i.verdict === 'ASK').map((i) => i.ref).join(', ')}. Either the operator issues a policy grant (node mcp/policy.js) and you call erasure_plan with keepAllAsk: true, or pass decisions for those refs explicitly. Then erasure_sign.`
          : 'unresolved is 0: call erasure_sign with this hash and the operator name.',
    };
  },
  async erasure_run(args) {
    const hunt = hunts.get(args.requestId);
    if (!hunt) throw new Error('unknown requestId; run erasure_hunt first');
    const operator = String(args.operator || '').trim();
    if (operator.length < 3) throw new Error('a named operator is required');
    const decisions = {};
    let policySource = null;
    if (args.keepAllAsk) {
      const grant = policyGrant(args.requestId);
      if (!grant) throw new Error('keepAllAsk requires an operator policy grant for this request; the agent cannot set it');
      policySource = { policy: grant.policy, operator: grant.operator, at: grant.at, signed: true };
      for (const item of agent.buildPlan(hunt, {}).items) if (item.verdict === 'ASK') decisions[item.ref] = 'KEEP';
    }
    const plan = agent.buildPlan(hunt, decisions);
    plans.set(plan.requestId, plan); plansByHash.set(plan.hash, plan);
    if (plan.unresolved > 0) {
      return {
        needsOperator: true,
        planHash: plan.hash,
        counts: plan.counts,
        askRefs: plan.items.filter((i) => i.verdict === 'ASK').map((i) => i.ref),
        note: 'nothing was signed or executed; the operator must authorise a policy or decide these refs',
      };
    }
    const approval = gate.mintApproval({ planHashValue: plan.hash, operator, requestId: plan.requestId });
    writeMemory({ at: new Date().toISOString(), event: 'signed', requestId: plan.requestId, planHash: plan.hash, operator, counts: plan.counts });
    const out = agent.executePlan({ requestId: plan.requestId, plan, approvalToken: approval.token, operator });
    if (!out.ok) throw new Error(out.error || 'execution refused');
    writeMemory({ at: new Date().toISOString(), event: 'executed', requestId: plan.requestId, operator, totals: out.receipt.totals });
    const verification = agent.verifyErasure(plan.requestId, hunt.identity || {}, { items: plan.items });
    plans.delete(args.requestId);
    return {
      planHash: plan.hash,
      policySource,
      counts: plan.counts,
      receipt: { totals: out.receipt.totals, ledger: out.receipt.ledger, operator: out.receipt.operator },
      verification: { residual: verification.residual, retained: verification.retained, retainedPresent: verification.retainedPresent, suppressed: verification.suppressed, clean: verification.clean },
    };
  },
  async erasure_sign(args) {
    const plan = plansByHash.get(args.planHash) || plans.get(args.requestId);
    if (!plan) throw new Error('unknown requestId; build the plan first');
    if (args.planHash !== plan.hash) throw new Error('plan hash mismatch: the plan changed after review');
    if (plan.unresolved > 0) throw new Error(`${plan.unresolved} record(s) still need an operator decision`);
    const operator = String(args.operator || '').trim();
    if (operator.length < 3) throw new Error('a named operator is required to sign');
    const approval = gate.mintApproval({ planHashValue: plan.hash, operator, requestId: plan.requestId });
    writeMemory({ at: new Date().toISOString(), event: 'signed', requestId: plan.requestId, planHash: plan.hash, operator, counts: plan.counts });
    return { token: approval.token, operator, planHash: plan.hash, expiresAt: new Date(approval.payload.exp).toISOString() };
  },
  async erasure_execute(args) {
    let planHash = null;
    try { planHash = JSON.parse(Buffer.from(String(args.token || '').split('.')[0], 'base64url').toString('utf8')).planHash; } catch {}
    const plan = (planHash && plansByHash.get(planHash)) || plans.get(args.requestId);
    if (!plan) throw new Error('unknown requestId; build the plan first');
    const out = agent.executePlan({ requestId: args.requestId, plan, approvalToken: args.token, operator: args.operator });
    if (!out.ok) throw new Error(out.error || 'execution refused');
    plans.delete(args.requestId);
    writeMemory({ at: new Date().toISOString(), event: 'executed', requestId: args.requestId, operator: args.operator, totals: out.receipt.totals });
    return {
      receipt: {
        totals: out.receipt.totals,
        ledger: out.receipt.ledger,
        operator: out.receipt.operator,
        finishedAt: out.receipt.finishedAt,
      },
    };
  },
  async erasure_verify(args) {
    const request = gate.getRequest(args.requestId);
    if (!request) throw new Error('unknown requestId');
    const plan = plans.get(args.requestId);
    return agent.verifyErasure(args.requestId, request.subject, { items: plan ? plan.items : [] });
  },
};

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handle(msg) {
  const { id, method, params } = msg;
  try {
    if (method === 'initialize') {
      return send({
        jsonrpc: '2.0', id,
        result: {
          protocolVersion: PROTOCOL,
          capabilities: { tools: {} },
          serverInfo: { name: 'erasure-engine', version: '1.0.0' },
        },
      });
    }
    if (method === 'notifications/initialized' || method === 'initialized') return;
    if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    if (method === 'tools/call') {
      const fn = handlers[params && params.name];
      if (!fn) throw new Error('unknown tool ' + (params && params.name));
      const result = await fn(params.arguments || {});
      return send({
        jsonrpc: '2.0', id,
        result: { content: [{ type: 'text', text: JSON.stringify(result, null, 1) }] },
      });
    }
    if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found: ' + method } });
  } catch (err) {
    send({ jsonrpc: '2.0', id, error: { code: -32000, message: String(err && err.message || err) } });
  }
}

ensureSeeded();
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const text = line.trim();
  if (!text) return;
  let msg;
  try { msg = JSON.parse(text); } catch { return; }
  if (Array.isArray(msg)) msg.forEach(handle);
  else handle(msg);
});

// ---- optional HTTP transport (TrueForge only accepts remote MCP servers) ----
if (process.env.MCP_HTTP_PORT) {
  const http = require('node:http');
  const port = Number(process.env.MCP_HTTP_PORT);
  http.createServer((req, res) => {
    if (req.method === 'GET') {
      res.writeHead(405, { 'content-type': 'text/plain' }); res.end('use POST'); return;
    }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 4e6) req.destroy(); });
    req.on('end', async () => {
      let msg;
      try { msg = JSON.parse(body || '{}'); } catch { res.writeHead(400); res.end('bad json'); return; }
      const out = [];
      const origWrite = process.stdout.write.bind(process.stdout);
      process.stdout.write = (chunk) => { out.push(String(chunk)); return true; };
      try { await handle(msg); } finally { process.stdout.write = origWrite; }
      const payload = out.join('').trim();
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'erasure-local' });
      res.end(payload || '{}');
    });
  }).listen(port, '127.0.0.1', () => {
    process.stderr.write(`erasure mcp http listening on ${port}\n`);
  });
}
