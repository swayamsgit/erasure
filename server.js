'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureSeeded } = require('./lib/seed');
const { systemStats } = require('./lib/systems');
const { RULES, MANIFEST } = require('./lib/policy');
const gate = require('./lib/gate');
const agent = require('./lib/agent');

const PORT = Number(process.env.PORT || 8080);
const PUBLIC_DIR = path.join(__dirname, 'public');
const huntCache = new Map();
const planCache = new Map();
const receiptCache = new Map();

// A hunt is only worth running on a subject that could exist. Bad input is refused
// here with a sentence a person can act on, not a stack trace from the engine.
function validateSubject(body) {
  if (!body || typeof body !== 'object') return 'the request body must be a JSON object';
  const name = typeof body.fullName === 'string' ? body.fullName.trim() : '';
  const emails = Array.isArray(body.emails) ? body.emails.filter((e) => typeof e === 'string' && e.trim()) : [];
  const phones = Array.isArray(body.phones) ? body.phones.filter((p) => typeof p === 'string' && p.trim()) : [];
  if (!name && !emails.length && !phones.length) return 'give at least a name, an email address or a phone number';
  if (name.length > 120) return 'that name is too long to be a person';
  for (const e of emails) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim())) return `"${e}" does not look like an email address`;
  }
  for (const p of phones) {
    const digits = String(p).replace(/[^0-9]/g, '');
    if (digits.length < 7 || digits.length > 15) return `"${p}" does not look like a phone number`;
  }
  return null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function json(res, code, body) {
  const payload = JSON.stringify(body);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(payload) });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 12 * 1024 * 1024) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(new Error('invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? 'v3/index.html' : pathname.replace(/^\/+/, '');
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    const ext = path.extname(file);
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=300' });
    res.end(data);
  });
}

const routes = {
  'GET /api/health': async () => ({ ok: true, service: 'erasure', version: require('./package.json').version, uptime: Math.round(process.uptime()) }),

  'GET /api/systems': async () => ({
    systems: systemStats(),
    manifest: gate.signManifest(),
    rules: RULES,
    subject: require('./lib/seed-subject').SUBJECT,
  }),

  'POST /api/hunt': async (body) => {
    const invalid = validateSubject(body);
    if (invalid) return { status: 400, body: { error: invalid, field: 'subject' } };
    const hunt = agent.runHunt(body);
    huntCache.set(hunt.requestId, hunt);
    return { hunt: publicHunt(hunt) };
  },

  'POST /api/plan': async (body) => {
    const hunt = huntCache.get(body.requestId);
    if (!hunt) return { status: 404, body: { error: 'hunt not found or expired; run the hunt again' } };
    const plan = agent.buildPlan(hunt, body.decisions || {});
    planCache.set(hunt.requestId, plan);
    return { plan: publicPlan(plan) };
  },

  'POST /api/approve': async (body) => {
    const plan = planCache.get(body.requestId);
    if (!plan) return { status: 404, body: { error: 'plan not found; build the plan first' } };
    if (body.planHash !== plan.hash) return { status: 409, body: { error: 'plan hash mismatch' } };
    if (plan.unresolved > 0) return { status: 409, body: { error: `${plan.unresolved} item(s) still need an operator decision` } };
    const operator = String(body.operator || '').trim();
    if (operator.length < 3) return { status: 400, body: { error: 'a named operator is required to sign' } };
    if (body.confirm !== 'IRREVERSIBLE') return { status: 400, body: { error: 'confirmation phrase missing' } };
    const approval = gate.mintApproval({ planHashValue: plan.hash, operator, requestId: plan.requestId });
    return { approval: { token: approval.token, operator, expiresAt: new Date(approval.payload.exp).toISOString(), planHash: plan.hash } };
  },

  'POST /api/execute': async (body) => {
    const done = receiptCache.get(body.requestId);
    if (done) return { receipt: done, idempotent: true, note: 'this request was already executed; the receipt below is the one written at the time' };
    const plan = planCache.get(body.requestId);
    if (!plan) {
      const known = gate.getRequest(body.requestId);
      if (known && known.status === 'completed') return { status: 409, body: { error: 'this request is already completed; open it in the ledger to read its receipt' } };
      return { status: 404, body: { error: 'plan not found; build the plan first' } };
    }
    const out = agent.executePlan({ requestId: body.requestId, plan, approvalToken: body.token, operator: body.operator });
    if (!out.ok) return { status: 409, body: out };
    planCache.delete(body.requestId);
    receiptCache.set(body.requestId, out.receipt);
    return { receipt: out.receipt };
  },

  'POST /api/verify': async (body) => {
    const request = gate.getRequest(body.requestId);
    if (!request) return { status: 404, body: { error: 'unknown request' } };
    const plan = planCache.get(body.requestId);
    const items = plan ? plan.items : [];
    return { verification: agent.verifyErasure(body.requestId, request.subject, { items }) };
  },

  'GET /api/ledger': async () => ({ entries: gate.readLedger(200), chain: gate.verifyChain() }),

  'POST /api/restore-preview': async () => ({ restore: agent.restorePreview() }),

  'POST /api/reset': async () => {
    huntCache.clear();
    planCache.clear();
    const result = resetDemo();
    return { reset: true, ...result };
  },
};

function publicHunt(hunt) {
  return {
    requestId: hunt.requestId,
    identity: hunt.identity,
    systems: hunt.systems,
    trace: hunt.trace,
    counts: hunt.counts,
    scanned: hunt.scanned,
    rejected: hunt.rejected,
    huntedAt: hunt.huntedAt,
    deadline: hunt.deadline,
    records: hunt.records.map((r) => ({
      ref: r.ref, system: r.system, table: r.table, summary: r.summary, ts: r.ts,
      verdict: r.verdict, ruleId: r.ruleId, basis: r.basis, note: r.note, matched: r.matched, meta: r.meta,
    })),
  };
}

function publicPlan(plan) {
  return {
    requestId: plan.requestId,
    hash: plan.hash,
    createdAt: plan.createdAt,
    counts: plan.counts,
    unresolved: plan.unresolved,
    bySystem: plan.bySystem,
    items: plan.items.map((i) => ({
      ref: i.ref, system: i.system, table: i.table, summary: i.summary, ts: i.ts,
      verdict: i.verdict, ruleId: i.ruleId, basis: i.basis, note: i.note, decidedBy: i.decidedBy || null,
    })),
  };
}

function resetDemo() {
  const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const seeded = ensureSeeded();
  return seeded;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const key = `${req.method} ${url.pathname}`;
  const handler = routes[key];
  if (!handler) {
    if (req.method === 'GET') return serveStatic(req, res, url.pathname);
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
    return;
  }
  try {
    const body = req.method === 'POST' ? await readBody(req) : {};
    const out = await handler(body);
    if (out && out.status && out.body) return json(res, out.status, out.body);
    return json(res, 200, out);
  } catch (err) {
    return json(res, 500, { error: err.message });
  }
});

function boot() {
  const t0 = Date.now();
  const seeded = ensureSeeded();
  const stats = systemStats();
  console.log(`erasure: ${seeded.seeded ? 'seeded' : 'existing data'} in ${Date.now() - t0}ms`);
  for (const s of stats) console.log(`  ${s.name.padEnd(12)} ${String(s.rows).padStart(7)} rows  ${s.engine}`);
  const chain = gate.verifyChain();
  console.log(`  ledger ${chain.count} entries, chain ${chain.ok ? 'valid' : 'BROKEN'}`);
  server.listen(PORT, () => console.log(`erasure listening on http://localhost:${PORT}`));
}

if (require.main === module) boot();

module.exports = { server, boot, validateSubject };
