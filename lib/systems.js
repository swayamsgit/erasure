'use strict';

// Four separate systems, four separate databases. Each adapter exposes real
// queries against its own store and returns records, not fixtures.

const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { normalizeEmail, normalizePhone, normalizeName, matchRecord } = require('./identity');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');

const SYSTEMS = [
  {
    id: 'crm',
    name: 'CRM',
    engine: 'PostgreSQL 15 · crm_prod',
    file: 'crm.sqlite',
    glyph: 'C',
    description: 'Customer records, contact channels, notes, consent and support tickets.',
    tools: ['crm.find_contacts', 'crm.read_contact_graph', 'crm.list_tickets'],
  },
  {
    id: 'warehouse',
    name: 'Warehouse',
    engine: 'BigQuery · arcadia_analytics',
    file: 'warehouse.sqlite',
    glyph: 'W',
    description: 'Analytics dimension and fact tables: customers, orders, events, support, segments.',
    tools: ['warehouse.dim_customer', 'warehouse.fct_orders', 'warehouse.fct_events', 'warehouse.fct_support', 'warehouse.segment_membership'],
  },
  {
    id: 'logs',
    name: 'Log store',
    engine: 'Elasticsearch · arcadia-logs',
    file: 'logs.sqlite',
    glyph: 'L',
    description: 'Application logs from six services, including request payloads with identifiers.',
    tools: ['logs.search', 'logs.trace_by_actor'],
  },
  {
    id: 'backups',
    name: 'Backups',
    engine: 'S3 + tape · WORM sealed',
    file: 'backups.sqlite',
    glyph: 'B',
    description: 'Sealed snapshot catalogue with object bodies on disk. Immutable by policy.',
    tools: ['backups.list_snapshots', 'backups.scan_objects'],
  },
];

function open(file) {
  return new DatabaseSync(path.join(DATA_DIR, file));
}

function elapsed(start) {
  return Number(process.hrtime.bigint() - start) / 1e6;
}

function crmHunt(identity, ctx) {
  const db = open('crm.sqlite');
  const t0 = process.hrtime.bigint();
  const nameList = identity.nameVariants.length ? identity.nameVariants : [identity.name];
  const emailList = identity.emails;
  const phoneSuffix = identity.phones.map((p) => `%${p}`);
  const where = [];
  const args = [];
  if (emailList.length) { where.push(`lower(primary_email) IN (${emailList.map(() => '?').join(',')})`); args.push(...emailList); }
  if (nameList.length) { where.push(`lower(full_name) IN (${nameList.map(() => '?').join(',')})`); args.push(...nameList); }
  for (const p of phoneSuffix) { where.push('primary_phone LIKE ?'); args.push(p); }
  const contacts = db.prepare(`SELECT * FROM contacts WHERE ${where.join(' OR ')}`).all(...args);
  const records = [];
  let rejected = 0;
  for (const c of contacts) {
    const emails = [c.primary_email];
    const phones = [c.primary_phone];
    const relatedEmails = db.prepare('SELECT id, email FROM contact_emails WHERE contact_id = ?').all(c.id);
    const relatedPhones = db.prepare('SELECT id, phone FROM contact_phones WHERE contact_id = ?').all(c.id);
    for (const r of relatedEmails) emails.push(r.email);
    for (const r of relatedPhones) phones.push(r.phone);
    const m = matchRecord(identity, { emails, phones, names: [c.full_name], city: c.city, address: c.address });
    if (m.strength === 'weak' || m.strength === 'none') { rejected++; continue; }
    ctx.matchedKeys.push(c.id);
    records.push({ system: 'crm', table: 'contacts', pk: c.id, summary: `${c.full_name} · ${c.lifecycle_stage} · ${c.city}`, ts: c.created_at, identifiers: { emails, phones, names: [c.full_name], city: c.city, address: c.address }, matched: m.matched, strength: m.strength });

    for (const e of relatedEmails) {
      records.push({ system: 'crm', table: 'contact_emails', pk: e.id, summary: e.email, ts: c.created_at, identifiers: { emails: [e.email] }, matched: ['email'], strength: 'strong', parent: c.id });
    }
    for (const p of relatedPhones) {
      records.push({ system: 'crm', table: 'contact_phones', pk: p.id, summary: p.phone, ts: c.created_at, identifiers: { phones: [p.phone] }, matched: ['phone'], strength: 'strong', parent: c.id });
    }
    for (const n of db.prepare('SELECT * FROM notes WHERE contact_id = ?').all(c.id)) {
      records.push({ system: 'crm', table: 'notes', pk: n.id, summary: n.body, ts: n.created_at, meta: { author: n.author }, matched: ['contact'], strength: 'strong', parent: c.id });
    }
    for (const k of db.prepare('SELECT * FROM consent_records WHERE contact_id = ?').all(c.id)) {
      records.push({ system: 'crm', table: 'consent_records', pk: k.id, summary: `${k.purpose} · ${k.status}`, ts: k.updated_at, meta: { channel: k.channel, evidence: k.evidence }, matched: ['contact'], strength: 'strong', parent: c.id });
    }
    for (const t of db.prepare('SELECT * FROM tickets WHERE contact_id = ?').all(c.id)) {
      records.push({ system: 'crm', table: 'tickets', pk: t.id, summary: t.subject, ts: t.opened_at, meta: { status: t.status, category: t.category, closed_at: t.closed_at }, matched: ['contact'], strength: 'strong', parent: c.id });
    }
  }
  db.close();
  return { records, rejected, scanned: contacts.length, ms: elapsed(t0), query: 'contacts ⋈ emails, phones, notes, consent, tickets' };
}

function warehouseHunt(identity, ctx) {
  const db = open('warehouse.sqlite');
  const t0 = process.hrtime.bigint();
  const nameList = identity.nameVariants.length ? identity.nameVariants : [identity.name];
  const args = [];
  const where = [];
  if (identity.emails.length) { where.push(`lower(email) IN (${identity.emails.map(() => '?').join(',')})`); args.push(...identity.emails); }
  if (nameList.length) { where.push(`lower(full_name) IN (${nameList.map(() => '?').join(',')})`); args.push(...nameList); }
  for (const p of identity.phones) { where.push('phone LIKE ?'); args.push(`%${p}`); }
  const dims = db.prepare(`SELECT * FROM dim_customer WHERE ${where.join(' OR ')}`).all(...args);
  const records = [];
  let rejected = 0;
  for (const d of dims) {
    const m = matchRecord(identity, { emails: [d.email], phones: [d.phone], names: [d.full_name], city: d.city });
    if (m.strength === 'weak' || m.strength === 'none') { rejected++; continue; }
    ctx.matchedKeys.push(String(d.customer_key));
    records.push({ system: 'warehouse', table: 'dim_customer', pk: String(d.customer_key), summary: `${d.full_name} · ${d.segment} · LTV ₹${d.lifetime_value_inr}`, ts: d.first_seen, identifiers: { emails: [d.email], phones: [d.phone], names: [d.full_name], city: d.city }, matched: m.matched, strength: m.strength });

    for (const o of db.prepare('SELECT * FROM fct_orders WHERE customer_key = ?').all(d.customer_key)) {
      records.push({ system: 'warehouse', table: 'fct_orders', pk: String(o.order_key), summary: `${o.order_id} · ₹${o.amount_inr} · ${o.status}`, ts: o.placed_at, meta: { invoice_no: o.invoice_no, payment_method: o.payment_method, shipping_address: o.shipping_address }, matched: ['customer_key'], strength: 'strong', parent: String(d.customer_key) });
    }
    for (const e of db.prepare('SELECT * FROM fct_events WHERE customer_key = ? ORDER BY occurred_at DESC').all(d.customer_key)) {
      records.push({ system: 'warehouse', table: 'fct_events', pk: String(e.event_key), summary: `${e.event_name} · ${e.url}`, ts: e.occurred_at, meta: { ip: e.ip, device: safeParse(e.props_json).device }, matched: ['customer_key'], strength: 'strong', parent: String(d.customer_key) });
    }
    for (const s of db.prepare('SELECT * FROM fct_support WHERE customer_key = ?').all(d.customer_key)) {
      records.push({ system: 'warehouse', table: 'fct_support', pk: String(s.interaction_key), summary: `${s.summary} · ${s.resolution}`, ts: s.occurred_at, meta: { channel: s.channel, resolution: s.resolution }, matched: ['customer_key'], strength: 'strong', parent: String(d.customer_key) });
    }
    for (const s of db.prepare('SELECT * FROM segment_membership WHERE customer_key = ?').all(d.customer_key)) {
      records.push({ system: 'warehouse', table: 'segment_membership', pk: `${s.customer_key}:${s.segment}`, summary: s.segment, ts: s.added_at, matched: ['customer_key'], strength: 'strong', parent: String(d.customer_key) });
    }
  }
  db.close();
  return { records, rejected, scanned: dims.length, ms: elapsed(t0), query: 'dim_customer ⋈ orders, events, support, segments' };
}

function logsHunt(identity, ctx) {
  const db = open('logs.sqlite');
  const t0 = process.hrtime.bigint();
  const conds = [];
  const args = [];
  for (const e of identity.emails) { conds.push('lower(fields_json) LIKE ?'); args.push(`%${e}%`); }
  for (const p of identity.phones) { conds.push('fields_json LIKE ?'); args.push(`%${p}%`); }
  for (const k of ctx.matchedKeys.filter((x) => x.startsWith('C-'))) { conds.push('actor_ref = ?'); args.push(k); }
  const rows = conds.length ? db.prepare(`SELECT * FROM log_events WHERE ${conds.join(' OR ')} ORDER BY ts DESC`).all(...args) : [];
  const records = rows.map((r) => ({
    system: 'logs',
    table: 'log_events',
    pk: r.id,
    summary: r.message,
    ts: r.ts,
    meta: { service: r.service, level: r.level, hold_reason: r.hold_reason, fields: safeParse(r.fields_json) },
    matched: ['identifier-in-payload'],
    strength: 'strong',
  }));
  const total = db.prepare('SELECT count(*) c FROM log_events').get().c;
  db.close();
  return { records, rejected: 0, scanned: total, ms: elapsed(t0), query: 'log_events where payload contains identifier' };
}

function backupsHunt(identity, ctx) {
  const db = open('backups.sqlite');
  const t0 = process.hrtime.bigint();
  const snapshots = db.prepare('SELECT * FROM snapshots').all();
  const objects = db.prepare('SELECT * FROM objects').all();
  const records = [];
  const strongIds = new Set([...identity.emails, ...identity.phones, ...ctx.matchedKeys]);
  let scannedLines = 0;
  for (const obj of objects) {
    const file = path.join(DATA_DIR, obj.object_path);
    if (!fs.existsSync(file)) continue;
    const snap = snapshots.find((s) => s.id === obj.snapshot_id) || {};
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    let hits = 0;
    const examples = [];
    for (const line of lines) {
      scannedLines++;
      let rec;
      try { rec = JSON.parse(line); } catch { continue; }
      const values = [rec.customer_id, rec.email, rec.phone, rec.name, rec.order_id].filter(Boolean).map(String);
      const hit = values.some((v) => strongIds.has(v) || strongIds.has(v.toLowerCase()) || strongIds.has(normalizePhone(v)) || strongIds.has(normalizeEmail(v)));
      if (hit) {
        hits++;
        if (examples.length < 2) examples.push(rec.email || rec.customer_id || 'record');
      }
    }
    if (hits > 0) {
      records.push({
        system: 'backups',
        table: 'objects',
        pk: obj.id,
        summary: `${obj.object_path.split('/').pop()} · ${hits} record${hits === 1 ? '' : 's'} · ${snap.kind} snapshot ${snap.taken_at.slice(0, 10)}`,
        ts: snap.taken_at,
        meta: { snapshot: snap.id, kind: snap.kind, immutable: !!snap.immutable, expires_at: snap.expires_at, examples, object_path: obj.object_path },
        matched: ['identifier-in-object-body'],
        strength: 'strong',
        snapshot: snap,
      });
    }
  }
  db.close();
  return { records, rejected: 0, scanned: scannedLines, ms: elapsed(t0), query: 'scan object bodies for identifiers' };
}

function safeParse(s) { try { return JSON.parse(s); } catch { return {}; } }

const HUNTERS = { crm: crmHunt, warehouse: warehouseHunt, logs: logsHunt, backups: backupsHunt };

function huntSystem(id, identity, ctx) {
  const fn = HUNTERS[id];
  if (!fn) throw new Error(`unknown system ${id}`);
  return fn(identity, ctx);
}

function systemStats() {
  return SYSTEMS.map((s) => {
    const db = open(s.file);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    let rows = 0;
    for (const t of tables) {
      try { rows += db.prepare(`SELECT count(*) c FROM "${t.name}"`).get().c; } catch { /* view */ }
    }
    db.close();
    return { id: s.id, name: s.name, engine: s.engine, glyph: s.glyph, description: s.description, tables: tables.length, rows };
  });
}

module.exports = { SYSTEMS, huntSystem, systemStats, open };
