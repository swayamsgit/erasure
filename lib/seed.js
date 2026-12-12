'use strict';

// Deterministic seed for the four live systems.
// Everything here is generated from a fixed seed so a fresh boot always
// produces the same company, the same 3,000 customers and the same footprint
// for the data subject. The data directory is generated, never committed.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const SEED_VERSION = 'arcadia-2026-12-12';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['Aparna','Rohit','Priya','Arjun','Meera','Kabir','Sneha','Vikram','Divya','Aditya','Ishita','Rahul','Neha','Siddharth','Pooja','Karan','Anjali','Nikhil','Riya','Manish','Tanvi','Varun','Shreya','Harsh','Aishwarya','Dev','Lakshmi','Yash','Sanya','Rohan','Kavya','Aman','Nandini','Pranav','Radhika','Gaurav','Simran','Abhishek','Bhavna','Kunal','Trisha','Saurabh','Aditi','Rajesh','Swati','Vivek','Preeti','Aniket','Deepa','Mohit'];
const LAST = ['Rao','Sharma','Iyer','Nair','Patel','Reddy','Menon','Gupta','Singh','Joshi','Kulkarni','Banerjee','Chawla','Desai','Pillai','Verma','Mehta','Bhat','Kaur','Shetty','Mishra','Agarwal','Das','Roy','Krishnan','Saxena','Yadav','Chauhan','Bose','Kamath'];
const CITIES = ['Bengaluru','Mumbai','Pune','Hyderabad','Chennai','Delhi','Gurugram','Kolkata','Ahmedabad','Jaipur','Indore','Kochi','Chandigarh','Lucknow','Coimbatore'];
const PRODUCTS = ['Oakline 3-seater sofa','Marlow coffee table','Linen blackout curtain','Terracotta planter set','Aster floor lamp','Ridge bookshelf','Cloud mattress','Cotton throw blanket','Cane lounge chair','Brass wall sconce','Walnut study desk','Ceramic dinner set'];
const CHANNELS = ['shopify','amazon','retail_store','referral','instagram','google_ads'];
const SERVICES = ['api-gateway','payments','auth','notifications','search','orders'];
const EVENTS = ['page_view','product_view','add_to_cart','checkout_start','purchase','search','wishlist_add','review_submit'];

function iso(d) { return d.toISOString().replace('.000Z', 'Z'); }
function daysAgo(n) { return new Date(Date.now() - n * 86400000); }

function openDb(file) {
  const db = new DatabaseSync(path.join(DATA_DIR, file));
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = OFF');
  return db;
}

function createSchemas() {
  const crm = openDb('crm.sqlite');
  crm.exec(`
    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY, full_name TEXT, primary_email TEXT, primary_phone TEXT,
      city TEXT, address TEXT, created_at TEXT, source TEXT, lifecycle_stage TEXT, owner TEXT
    );
    CREATE TABLE IF NOT EXISTS contact_emails (id TEXT PRIMARY KEY, contact_id TEXT, email TEXT, verified INTEGER, added_at TEXT);
    CREATE TABLE IF NOT EXISTS contact_phones (id TEXT PRIMARY KEY, contact_id TEXT, phone TEXT, kind TEXT, added_at TEXT);
    CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, contact_id TEXT, author TEXT, body TEXT, created_at TEXT);
    CREATE TABLE IF NOT EXISTS consent_records (id TEXT PRIMARY KEY, contact_id TEXT, purpose TEXT, status TEXT, channel TEXT, updated_at TEXT, evidence TEXT);
    CREATE TABLE IF NOT EXISTS tickets (id TEXT PRIMARY KEY, contact_id TEXT, subject TEXT, body TEXT, status TEXT, category TEXT, opened_at TEXT, closed_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_contacts_email ON contacts(primary_email);
    CREATE INDEX IF NOT EXISTS idx_contacts_phone ON contacts(primary_phone);
    CREATE INDEX IF NOT EXISTS idx_contacts_name ON contacts(full_name);
    CREATE INDEX IF NOT EXISTS idx_emails_email ON contact_emails(email);
    CREATE INDEX IF NOT EXISTS idx_phones_phone ON contact_phones(phone);
  `);

  const wh = openDb('warehouse.sqlite');
  wh.exec(`
    CREATE TABLE IF NOT EXISTS dim_customer (
      customer_key INTEGER PRIMARY KEY, email TEXT, phone TEXT, full_name TEXT, city TEXT,
      first_seen TEXT, last_seen TEXT, segment TEXT, lifetime_value_inr INTEGER
    );
    CREATE TABLE IF NOT EXISTS fct_orders (
      order_key INTEGER PRIMARY KEY, customer_key INTEGER, order_id TEXT, placed_at TEXT,
      amount_inr INTEGER, status TEXT, payment_method TEXT, shipping_address TEXT, invoice_no TEXT
    );
    CREATE TABLE IF NOT EXISTS fct_events (
      event_key INTEGER PRIMARY KEY, customer_key INTEGER, occurred_at TEXT, event_name TEXT,
      url TEXT, ip TEXT, user_agent TEXT, props_json TEXT
    );
    CREATE TABLE IF NOT EXISTS fct_support (
      interaction_key INTEGER PRIMARY KEY, customer_key INTEGER, channel TEXT, occurred_at TEXT,
      summary TEXT, resolution TEXT, agent_name TEXT
    );
    CREATE TABLE IF NOT EXISTS segment_membership (customer_key INTEGER, segment TEXT, added_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_dim_email ON dim_customer(email);
    CREATE INDEX IF NOT EXISTS idx_dim_phone ON dim_customer(phone);
    CREATE INDEX IF NOT EXISTS idx_dim_name ON dim_customer(full_name);
    CREATE INDEX IF NOT EXISTS idx_orders_cust ON fct_orders(customer_key);
    CREATE INDEX IF NOT EXISTS idx_events_cust ON fct_events(customer_key);
    CREATE INDEX IF NOT EXISTS idx_support_cust ON fct_support(customer_key);
  `);

  const logs = openDb('logs.sqlite');
  logs.exec(`
    CREATE TABLE IF NOT EXISTS log_events (
      id TEXT PRIMARY KEY, ts TEXT, service TEXT, level TEXT, message TEXT,
      fields_json TEXT, trace_id TEXT, actor_ref TEXT, hold_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_logs_ts ON log_events(ts);
    CREATE INDEX IF NOT EXISTS idx_logs_actor ON log_events(actor_ref);
  `);

  const backups = openDb('backups.sqlite');
  backups.exec(`
    CREATE TABLE IF NOT EXISTS snapshots (
      id TEXT PRIMARY KEY, taken_at TEXT, kind TEXT, location TEXT, size_bytes INTEGER,
      immutable INTEGER, expires_at TEXT, status TEXT
    );
    CREATE TABLE IF NOT EXISTS objects (
      id TEXT PRIMARY KEY, snapshot_id TEXT, object_path TEXT, records INTEGER, sha256 TEXT
    );
    CREATE TABLE IF NOT EXISTS suppression_register (
      id TEXT PRIMARY KEY, snapshot_id TEXT, object_id TEXT, subject_ref TEXT, reason TEXT, applied_at TEXT
    );
  `);

  return { crm, wh, logs, backups };
}

function basePopulate() {
  const rnd = mulberry32(20261212);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const { crm, wh, logs, backups } = createSchemas();

  const cCount = Number(crm.prepare('SELECT count(*) c FROM contacts').get().c);
  if (cCount > 0) return { seeded: false };

  const customers = [];
  const insertContact = crm.prepare('INSERT INTO contacts VALUES (?,?,?,?,?,?,?,?,?,?)');
  const insertEmail = crm.prepare('INSERT INTO contact_emails VALUES (?,?,?,?,?)');
  const insertPhone = crm.prepare('INSERT INTO contact_phones VALUES (?,?,?,?,?)');
  const insertNote = crm.prepare('INSERT INTO notes VALUES (?,?,?,?,?)');
  const insertConsent = crm.prepare('INSERT INTO consent_records VALUES (?,?,?,?,?,?,?)');
  const insertTicket = crm.prepare('INSERT INTO tickets VALUES (?,?,?,?,?,?,?,?)');

  crm.exec('BEGIN');
  for (let i = 0; i < 3000; i++) {
    const first = pick(FIRST), last = pick(LAST);
    const name = `${first} ${last}`;
    const city = pick(CITIES);
    const key = 100000 + i;
    const email = `${first.toLowerCase()}.${last.toLowerCase()}${i % 97}@${pick(['gmail.com','outlook.com','yahoo.in','proton.me'])}`;
    const phone = `+9198${String(40000000 + Math.floor(rnd() * 9999999)).slice(0, 8)}`;
    const created = iso(daysAgo(Math.floor(rnd() * 1400) + 5));
    const contactId = `C-${key}`;
    insertContact.run(contactId, name, email, phone, city, `${Math.floor(rnd() * 200) + 1}, ${pick(['4th','7th','12th','3rd'])} Cross, ${pick(['Indiranagar','Koramangala','HSR Layout','Whitefield','Jayanagar'])}, ${city}`, created, pick(CHANNELS), pick(['lead','customer','customer','customer','churned']), `agent-${Math.floor(rnd() * 8) + 1}`);
    insertEmail.run(`E-${key}-1`, contactId, email, 1, created);
    insertPhone.run(`P-${key}-1`, contactId, phone, 'mobile', created);
    insertConsent.run(`K-${key}-1`, contactId, 'marketing_email', rnd() > 0.35 ? 'granted' : 'withdrawn', 'email', created, 'signup form v3');
    if (rnd() > 0.6) insertNote.run(`N-${key}-1`, contactId, `agent-${Math.floor(rnd() * 8) + 1}`, pick(['Called about delivery window.','Prefers WhatsApp over email.','Asked for GST invoice.','Wants fabric swatches.','Complained about courier.']), iso(daysAgo(Math.floor(rnd() * 400))));
    if (rnd() > 0.85) insertTicket.run(`T-${key}-1`, contactId, pick(['Damaged on arrival','Refund not received','Address change','Missing assembly kit']), 'Customer reported an issue.', rnd() > 0.4 ? 'closed' : 'open', pick(['logistics','billing','product']), iso(daysAgo(Math.floor(rnd() * 300))), rnd() > 0.4 ? iso(daysAgo(Math.floor(rnd() * 250))) : null);
    customers.push({ key, contactId, name, email, phone, city, created });
  }
  crm.exec('COMMIT');

  const insertDim = wh.prepare('INSERT INTO dim_customer VALUES (?,?,?,?,?,?,?,?,?)');
  const insertOrder = wh.prepare('INSERT INTO fct_orders VALUES (?,?,?,?,?,?,?,?,?)');
  const insertEvent = wh.prepare('INSERT INTO fct_events VALUES (?,?,?,?,?,?,?,?)');
  const insertSupport = wh.prepare('INSERT INTO fct_support VALUES (?,?,?,?,?,?,?)');
  const insertSegment = wh.prepare('INSERT INTO segment_membership VALUES (?,?,?)');

  wh.exec('BEGIN');
  let orderKey = 500000;
  let eventKey = 900000;
  let supportKey = 70000;
  for (const c of customers) {
    const orders = Math.floor(rnd() * 5);
    let ltv = 0;
    for (let o = 0; o < orders; o++) {
      const amount = 1499 + Math.floor(rnd() * 48000);
      ltv += amount;
      orderKey++;
      insertOrder.run(orderKey, c.key, `ARC-${100000 + orderKey}`, iso(daysAgo(Math.floor(rnd() * 900))), amount, pick(['delivered','delivered','delivered','returned','cancelled']), pick(['upi','card','cod','netbanking']), `${Math.floor(rnd() * 200) + 1}, ${c.city}`, `INV/26/${orderKey}`);
    }
    insertDim.run(c.key, c.email, c.phone, c.name, c.city, c.created, iso(daysAgo(Math.floor(rnd() * 10))), pick(['new','repeat','high_value','at_risk','dormant']), ltv);
    const evCount = 8 + Math.floor(rnd() * 14);
    for (let e = 0; e < evCount; e++) {
      eventKey++;
      insertEvent.run(eventKey, c.key, iso(daysAgo(Math.floor(rnd() * 700))), pick(EVENTS), `/${pick(['collections','product','cart','checkout','account'])}/${pick(PRODUCTS).toLowerCase().replace(/\s+/g, '-')}`, `49.${Math.floor(rnd() * 250)}.${Math.floor(rnd() * 250)}.${Math.floor(rnd() * 250)}`, pick(['Mozilla/5.0 (iPhone; CPU iPhone OS 17_2)','Mozilla/5.0 (Windows NT 10.0; Win64; x64)','Mozilla/5.0 (Linux; Android 14)']), JSON.stringify({ device: pick(['ios','android','web']), utm_source: pick(['ig','google','direct']) }));
    }
    if (rnd() > 0.75) {
      supportKey++;
      insertSupport.run(supportKey, c.key, pick(['chat','email','phone']), iso(daysAgo(Math.floor(rnd() * 500))), pick(['Delivery delayed','Assembly help','Refund query','Product question']), pick(['resolved','resolved','escalated']), `agent-${Math.floor(rnd() * 8) + 1}`);
    }
    if (rnd() > 0.8) insertSegment.run(c.key, pick(['high_value','furniture_buyer','newsletter','winback']), c.created);
  }
  wh.exec('COMMIT');

  const insertLog = logs.prepare('INSERT INTO log_events VALUES (?,?,?,?,?,?,?,?,?)');
  logs.exec('BEGIN');
  for (let i = 0; i < 30000; i++) {
    const c = customers[Math.floor(rnd() * customers.length)];
    const service = pick(SERVICES);
    const fields = { path: `/${pick(['api','v2','checkout','orders'])}/${Math.floor(rnd() * 999)}`, status: pick([200, 200, 200, 201, 400, 401, 404, 500]), latency_ms: Math.floor(rnd() * 900) };
    if (rnd() > 0.55) fields.customer_email = c.email;
    if (rnd() > 0.8) fields.phone = c.phone;
    insertLog.run(`L-${i}`, iso(daysAgo(Math.floor(rnd() * 240))), service, pick(['INFO','INFO','INFO','WARN','ERROR']), `${service} handled request for ${c.email}`, JSON.stringify(fields), crypto.randomUUID(), c.contactId, null);
  }
  logs.exec('COMMIT');

  // Backups: real object bodies on disk, catalogued in the backups database.
  const objectsDir = path.join(DATA_DIR, 'backup-objects');
  fs.rmSync(objectsDir, { recursive: true, force: true });
  fs.mkdirSync(objectsDir, { recursive: true });
  const insertSnapshot = backups.prepare('INSERT INTO snapshots VALUES (?,?,?,?,?,?,?,?)');
  const insertObject = backups.prepare('INSERT INTO objects VALUES (?,?,?,?,?)');
  const kinds = [
    ['SNP-2025-12-01-tape', 'tape', 380, 1, '2032-12-01'],
    ['SNP-2026-06-01-monthly', 'monthly', 190, 1, '2026-11-30'],
    ['SNP-2026-09-14-nightly', 'nightly', 89, 1, '2026-12-14'],
    ['SNP-2026-11-01-weekly', 'weekly', 41, 1, '2027-05-01'],
    ['SNP-2026-12-07-nightly', 'nightly', 5, 1, '2027-03-07'],
    ['SNP-2026-12-11-nightly', 'nightly', 1, 1, '2027-03-11'],
  ];
  for (const [id, kind, ageDays, immutable, expires] of kinds) {
    const dir = path.join(objectsDir, id);
    fs.mkdirSync(dir, { recursive: true });
    insertSnapshot.run(id, iso(daysAgo(ageDays)), kind, `s3://arcadia-backups/${id}`, 0, immutable, expires, 'sealed');
    for (let o = 0; o < 24; o++) {
      const rows = [];
      for (let r = 0; r < 60; r++) {
        const c = customers[Math.floor(rnd() * customers.length)];
        rows.push(JSON.stringify({ customer_id: c.contactId, name: c.name, email: c.email, phone: c.phone, city: c.city, updated_at: iso(daysAgo(ageDays - 1)) }));
      }
      const body = rows.join('\n') + '\n';
      const objPath = path.join(dir, `part-${String(o).padStart(4, '0')}.jsonl`);
      fs.writeFileSync(objPath, body);
      insertObject.run(`${id}-${o}`, id, path.relative(DATA_DIR, objPath), rows.length, crypto.createHash('sha256').update(body).digest('hex'));
    }
  }

  fs.writeFileSync(path.join(DATA_DIR, 'seed.json'), JSON.stringify({ version: SEED_VERSION, seededAt: new Date().toISOString() }, null, 2));
  return { seeded: true, customers: customers.length };
}

function ensureSeeded() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const result = basePopulate();
  const { plantSubject } = require('./seed-subject');
  plantSubject();
  return result;
}

if (require.main === module) {
  const r = ensureSeeded();
  console.log('seed:', JSON.stringify(r));
}

module.exports = { ensureSeeded, DATA_DIR, SEED_VERSION, mulberry32, openDb };
