// Build-time identifier lookup: runs the real engine's hunt once per person in the
// synthetic estate, then writes a compact index the hosted console can search.
// Every count below comes from lib/agent.js runHunt, not from a table scan of our own.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { ensureSeeded, DATA_DIR, openDb } = require('./lib/seed.js');
const agent = require('./lib/agent.js');

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const OUT = process.env.LOOKUP_OUT || path.join(ROOT, 'docs', 'lookup.json');
const STATE = process.env.LOOKUP_STATE || '/tmp/lookup-state.json';
const BUDGET_MS = Number(process.env.LOOKUP_BUDGET_MS || 100000);

ensureSeeded();
const crm = openDb('crm.sqlite');
const people = crm.prepare('SELECT id, full_name, primary_email, primary_phone, city FROM contacts ORDER BY id').all();
const extraEmails = new Map();
for (const r of crm.prepare('SELECT contact_id, email FROM contact_emails').all()) {
  if (!extraEmails.has(r.contact_id)) extraEmails.set(r.contact_id, []);
  extraEmails.get(r.contact_id).push(r.email);
}
const extraPhones = new Map();
for (const r of crm.prepare('SELECT contact_id, phone FROM contact_phones').all()) {
  if (!extraPhones.has(r.contact_id)) extraPhones.set(r.contact_id, []);
  extraPhones.get(r.contact_id).push(r.phone);
}

let state = { entries: [], index: {}, done: [], scanned: 0 };
if (fs.existsSync(STATE) && !process.env.LOOKUP_FRESH) state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const done = new Set(state.done);
const t0 = Date.now();
let added = 0;

for (const p of people) {
  if (done.has(p.id)) continue;
  if (Date.now() - t0 > BUDGET_MS) break;
  const emails = [...new Set([p.primary_email, ...(extraEmails.get(p.id) || [])].filter(Boolean))];
  const phones = [...new Set([p.primary_phone, ...(extraPhones.get(p.id) || [])].filter(Boolean))];
  let hunt;
  try {
    hunt = agent.runHunt({ fullName: p.full_name, emails, phones });
  } catch (e) {
    console.error('hunt failed for', p.primary_email, e.message);
    done.add(p.id);
    continue;
  }
  state.scanned = hunt.scanned;
  const sys = {};
  const rules = new Set();
  for (const r of hunt.records) {
    const s = (sys[r.system] = sys[r.system] || { n: 0, d: 0, p: 0, r: 0, s: 0, a: 0, top: [] });
    s.n++;
    const k = r.verdict === 'DESTROY' ? 'd' : r.verdict === 'PSEUDONYMIZE' ? 'p' : r.verdict === 'RETAIN' ? 'r' : r.verdict === 'SUPPRESS' ? 's' : 'a';
    s[k]++;
    if (r.ruleId) rules.add(r.ruleId);
    if (s.top.length < 2) s.top.push([String(r.summary || '').slice(0, 72), r.verdict, r.table, r.ruleId || '']);
  }
  for (const k of ['crm', 'warehouse', 'logs', 'backups']) if (!sys[k]) sys[k] = { n: 0, d: 0, p: 0, r: 0, s: 0, a: 0, top: [] };
  const totals = Object.values(sys).reduce((t, s) => ({ n: t.n + s.n, d: t.d + s.d, p: t.p + s.p, r: t.r + s.r, s: t.s + s.s, a: t.a + s.a }), { n: 0, d: 0, p: 0, r: 0, s: 0, a: 0 });
  const i = state.entries.length;
  state.entries.push({ n: p.full_name, city: p.city, e: emails, p: phones, sys, t: totals, rules: [...rules].sort() });
  for (const k of [...emails, ...phones]) state.index[String(k).toLowerCase()] = i;
  done.add(p.id);
  added++;
}
state.done = [...done];
fs.writeFileSync(STATE, JSON.stringify(state));
// compact wire form: [name, city, {system:[n,d,p,r,s,a]}, [rules]]
const V = { DESTROY: 1, PSEUDONYMIZE: 2, RETAIN: 3, SUPPRESS: 4, ASK: 5 };
const compact = state.entries.map((e) => {
  const sys = {};
  for (const k of ['crm', 'warehouse', 'logs', 'backups']) { const s = e.sys[k] || {}; sys[k] = [s.n || 0, s.d || 0, s.p || 0, s.r || 0, s.s || 0, s.a || 0]; }
  return [e.n, e.city, sys, e.rules];
});
const payload = {
  builtAt: new Date().toISOString(),
  engine: 'lib/agent.js runHunt + lib/policy.js',
  note: "One real hunt per person in the estate. Counts are the engine's own verdicts.",
  order: ['name', 'city', 'systems', 'rules'],
  systemsOrder: ['crm', 'warehouse', 'logs', 'backups'],
  verdictOrder: ['records', 'delete', 'replace', 'keep', 'mark', 'person'],
  scanned: state.scanned,
  people: state.entries.length,
  population: people.length,
  complete: state.entries.length >= people.length,
  identifiers: Object.keys(state.index).length,
  entries: compact,
  index: state.index,
};
fs.writeFileSync(OUT, JSON.stringify(payload));
console.log(JSON.stringify({ ok: true, added, people: payload.people, population: payload.population, identifiers: payload.identifiers, complete: payload.complete, secs: ((Date.now() - t0) / 1000).toFixed(1) }));
