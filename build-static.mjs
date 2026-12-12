// Build-time static export: runs the real engine once, then emits plain files
// that need no Node process. The hero, the record etch and the whole console
// replay that one real run.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { ensureSeeded } = require('./lib/seed.js');
const agent = require('./lib/agent.js');
const gate = require('./lib/gate.js');
const { systemStats } = require('./lib/systems.js');

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const DIST = path.join(ROOT, 'docs');
const SUBJECT = {
  fullName: 'Anwesha Rath',
  emails: ['anwesha.rath@gmail.com', 'a.rath@northstar.co.in'],
  phones: ['+919845021734', '+919008433120'],
  address: '412, 12th Main, Indiranagar, Bengaluru 560038',
  city: 'Bengaluru',
  requester: 'Anwesha Rath',
  requestRef: 'web-form-8842',
};
const OPERATOR = 'Swayams Mohanty';

ensureSeeded();
const hunt = agent.runHunt(SUBJECT);
let plan = agent.buildPlan(hunt, {});
const decisions = {};
for (const item of plan.items) if (item.verdict === 'ASK') decisions[item.ref] = 'KEEP';
plan = agent.buildPlan(hunt, decisions);
if (plan.unresolved > 0) throw new Error(`plan still has ${plan.unresolved} unresolved items`);

const approval = gate.mintApproval({ planHashValue: plan.hash, operator: OPERATOR, requestId: plan.requestId });
const out = agent.executePlan({ requestId: plan.requestId, plan, approvalToken: approval.token, operator: OPERATOR });
if (!out.ok) throw new Error('execute failed: ' + JSON.stringify(out).slice(0, 300));
const receipt = out.receipt;
const verification = agent.verifyErasure(plan.requestId, hunt.identity || SUBJECT, { items: plan.items });
const ledger = { entries: gate.readLedger(200), chain: gate.verifyChain() };
const restore = agent.restorePreview();
const resurrection = agent.resurrectionAttempt(plan.items, { requestId: plan.requestId, limit: 3 });
const systems = systemStats();

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
const staticHunt = {
  requestId: hunt.requestId, identity: hunt.identity, systems: hunt.systems, trace: hunt.trace,
  counts: hunt.counts, scanned: hunt.scanned, rejected: hunt.rejected, huntedAt: hunt.huntedAt,
  records: hunt.records.map((r) => pick(r, ['ref', 'system', 'table', 'summary', 'ts', 'verdict', 'ruleId', 'basis', 'note', 'matched', 'meta'])),
};
const staticPlan = {
  requestId: plan.requestId, hash: plan.hash, createdAt: plan.createdAt, counts: plan.counts,
  unresolved: plan.unresolved, bySystem: plan.bySystem,
  items: plan.items.map((i) => pick(i, ['ref', 'system', 'table', 'summary', 'ts', 'verdict', 'ruleId', 'basis', 'note', 'decidedBy'])),
};

const payload = {
  builtAt: new Date().toISOString(),
  mode: 'static',
  operator: OPERATOR,
  hunt: staticHunt,
  plan: staticPlan,
  approval: { token: 'static-replay', operator: OPERATOR, planHash: plan.hash, expiresAt: new Date(Date.now() + 86400000).toISOString() },
  receipt,
  verification,
  ledger,
  restore,
  resurrection,
  systems,
};

// The export owns only the files it writes. Everything else in docs/ (the console, the
// report pages, the app, the recorded refusal set) is hand-built and must survive a rebuild,
// so take a copy first and put back anything the build did not regenerate.
const hadIndex = fs.existsSync(path.join(DIST, 'index.html'));
const KEEP = path.join(ROOT, '.dist-keep');
fs.rmSync(KEEP, { recursive: true, force: true });
if (fs.existsSync(DIST)) fs.cpSync(DIST, KEEP, { recursive: true });

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(DIST, 'img'), { recursive: true });
fs.writeFileSync(path.join(DIST, '.nojekyll'), '');

fs.writeFileSync(path.join(DIST, 'static-data.js'), 'window.__STATIC=' + JSON.stringify(payload) + ';\n');

const coreStatic = `'use strict';
// Static build: every answer below is the recorded result of one real run of the
// engine, made when this export was built. No server is contacted.
const Core = (() => {
  const D = window.__STATIC;
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const DEFAULT_SUBJECT = ${JSON.stringify(SUBJECT)};
  async function api() { throw new Error('this is the static export: it replays one recorded run of the engine, there is no server'); }
  async function systems() { return clone(D.systems); }
  async function hunt() { return clone(D.hunt); }
  async function plan() { return clone(D.plan); }
  async function approve(p) { return Object.assign(clone(D.approval), { planHash: (p && p.hash) || D.plan.hash }); }
  async function execute() { return clone(D.receipt); }
  async function ledger() { return clone(D.ledger); }
  async function restorePreview() { return clone(D.restore); }
  async function reset() { return { ok: true, static: true }; }
  function stageParam() { return new URLSearchParams(location.search).get('stage'); }
  return { api, fmt, esc, sleep, DEFAULT_SUBJECT, systems, hunt, plan, approve, execute, ledger, restorePreview, reset, stageParam, STATIC: D };
})();
`;
fs.writeFileSync(path.join(DIST, 'core-static.js'), coreStatic);

// the landing page in docs/ is hand-built now; only generate it if it is not there
let html = hadIndex ? null : fs.readFileSync(path.join(ROOT, 'public/v3/index.html'), 'utf8');
html = html.replace('<script src="/core.js"></script>', '<script src="./static-data.js"></script>\n<script src="./core-static.js"></script>');
html = html.replace(/\/v3\/img\//g, './img/');
html = html.replace(/url\('\/assets\//g, "url('./assets/");
html = html.replace(/url\("\/assets\//g, 'url("./assets/');
html = html.replace('</body>', '<script>document.documentElement.setAttribute("data-build","static-export");</script>\n</body>');
if (html) fs.writeFileSync(path.join(DIST, 'index.html'), html);
fs.copyFileSync(path.join(ROOT, 'public/v3/img/material.jpg'), path.join(DIST, 'img/material.jpg'));
fs.cpSync(path.join(ROOT, 'public/assets'), path.join(DIST, 'assets'), { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, 'public/v3'))) {
  if (f.endsWith('.json')) fs.copyFileSync(path.join(ROOT, 'public/v3', f), path.join(DIST, f));
}

// restore the hand-built files the build did not write
const written = new Set(['static-data.js', 'core-static.js', 'index.html', '.nojekyll', 'img/material.jpg']);
if (fs.existsSync(KEEP)) {
  const walk = (dir, base = '') => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = base ? base + '/' + e.name : e.name;
      const from = path.join(dir, e.name);
      const to = path.join(DIST, rel);
      if (e.isDirectory()) { fs.mkdirSync(to, { recursive: true }); walk(from, rel); }
      else if (!written.has(rel) && !fs.existsSync(to)) fs.copyFileSync(from, to);
    }
  };
  walk(KEEP);
  fs.rmSync(KEEP, { recursive: true, force: true });
}

console.log(JSON.stringify({
  ok: true,
  records: staticHunt.records.length,
  counts: staticPlan.counts,
  scanned: staticHunt.scanned,
  rejected: staticHunt.rejected,
  receiptLedgerSeq: receipt && receipt.ledger && receipt.ledger.seq,
  residual: verification && verification.residual,
  retained: verification && verification.retained,
  chain: ledger.chain && ledger.chain.ok,
  files: fs.readdirSync(DIST),
}, null, 2));
