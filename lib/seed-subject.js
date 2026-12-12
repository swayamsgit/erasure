'use strict';

// Plants the data subject (Anwesha Rath) and two name-collision decoys across all
// four systems, so the hunt has something real to find and something real to
// reject. Idempotent: re-running on a seeded database is a no-op.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');

const SUBJECT = {
  contactId: 'C-88213',
  customerKey: 88213,
  fullName: 'Anwesha Rath',
  emails: ['anwesha.rath@gmail.com', 'a.rath@northstar.co.in'],
  phones: ['+919845021734', '+919008433120'],
  city: 'Bengaluru',
  address: '412, 12th Main, Indiranagar, Bengaluru 560038',
  since: '2023-02-14T09:12:00Z',
};

const DECOYS = [
  { contactId: 'C-77120', customerKey: 77120, fullName: 'Anwesha Rath', email: 'anwesha.rath@outlook.com', phone: '+919820011223', city: 'Pune', address: '7, Koregaon Park, Pune 411001' },
  { contactId: 'C-64188', customerKey: 64188, fullName: 'Anwesha Rath', email: 'anwesha.rath92@yahoo.in', phone: '+919701144556', city: 'Hyderabad', address: '22, Jubilee Hills, Hyderabad 500033' },
];

function db(file) {
  return new DatabaseSync(path.join(DATA_DIR, file));
}

function plantSubject() {
  const marker = path.join(DATA_DIR, '.subject-planted');
  if (fs.existsSync(marker)) return { planted: false };
  const crm = db('crm.sqlite');

  crm.exec('BEGIN');
  crm.prepare('INSERT INTO contacts VALUES (?,?,?,?,?,?,?,?,?,?)').run(
    SUBJECT.contactId, SUBJECT.fullName, SUBJECT.emails[0], SUBJECT.phones[0], SUBJECT.city, SUBJECT.address,
    SUBJECT.since, 'shopify', 'customer', 'agent-3'
  );
  crm.prepare('INSERT INTO contact_emails VALUES (?,?,?,?,?)').run('E-88213-1', SUBJECT.contactId, SUBJECT.emails[0], 1, SUBJECT.since);
  crm.prepare('INSERT INTO contact_emails VALUES (?,?,?,?,?)').run('E-88213-2', SUBJECT.contactId, SUBJECT.emails[1], 0, '2024-08-19T11:04:00Z');
  crm.prepare('INSERT INTO contact_phones VALUES (?,?,?,?,?)').run('P-88213-1', SUBJECT.contactId, SUBJECT.phones[0], 'mobile', SUBJECT.since);
  crm.prepare('INSERT INTO contact_phones VALUES (?,?,?,?,?)').run('P-88213-2', SUBJECT.contactId, SUBJECT.phones[1], 'home', '2024-01-08T17:22:00Z');

  const notes = [
    ['N-88213-1', 'agent-3', 'Called about the Indiranagar delivery slot, asked for the 4-7pm window.', '2025-03-11T10:15:00Z'],
    ['N-88213-2', 'agent-5', 'Prefers WhatsApp. Do not call during work hours.', '2025-06-02T14:40:00Z'],
    ['N-88213-3', 'agent-3', 'Asked for a GST invoice for the study desk, office address on file.', '2025-09-21T09:05:00Z'],
    ['N-88213-4', 'agent-7', 'Return raised: sofa fabric defect. Replaced, customer satisfied.', '2025-12-03T18:30:00Z'],
  ];
  for (const [id, author, body, ts] of notes) crm.prepare('INSERT INTO notes VALUES (?,?,?,?,?)').run(id, SUBJECT.contactId, author, body, ts);

  const consents = [
    ['K-88213-1', 'marketing_email', 'withdrawn', 'email', '2025-11-02T08:12:00Z', 'preference centre, ip 49.207.14.88'],
    ['K-88213-2', 'analytics', 'granted', 'web', '2023-02-14T09:12:00Z', 'signup form v3'],
    ['K-88213-3', 'whatsapp_updates', 'granted', 'whatsapp', '2024-03-04T12:00:00Z', 'opt-in reply YES'],
  ];
  for (const [id, purpose, status, channel, ts, evidence] of consents) {
    crm.prepare('INSERT INTO consent_records VALUES (?,?,?,?,?,?,?)').run(id, SUBJECT.contactId, purpose, status, channel, ts, evidence);
  }

  const tickets = [
    ['T-88213-1', 'Damaged on arrival: Marlow coffee table', 'Table top arrived with a cracked corner. Customer has threatened a chargeback and asked for a written response.', 'open', 'product', '2026-12-04T16:20:00Z', null],
    ['T-88213-2', 'Refund not received', 'Refund of 8,499 initiated, customer confirmed receipt.', 'closed', 'billing', '2025-11-18T11:00:00Z', '2025-11-25T09:30:00Z'],
    ['T-88213-3', 'Assembly kit missing', 'Missing four cam locks, kit shipped separately.', 'closed', 'product', '2025-07-09T13:45:00Z', '2025-07-16T10:00:00Z'],
  ];
  for (const t of tickets) crm.prepare('INSERT INTO tickets VALUES (?,?,?,?,?,?,?,?)').run(t[0], SUBJECT.contactId, t[1], t[2], t[3], t[4], t[5], t[6]);
  crm.exec('COMMIT');
  crm.close();

  const wh = db('warehouse.sqlite');
  wh.exec('BEGIN');
  wh.prepare('INSERT INTO dim_customer VALUES (?,?,?,?,?,?,?,?,?)').run(
    SUBJECT.customerKey, SUBJECT.emails[0], SUBJECT.phones[0], SUBJECT.fullName, SUBJECT.city,
    SUBJECT.since, '2026-12-09T19:41:00Z', 'high_value', 341850
  );
  const orders = [
    ['ARC-100441', '2023-03-02T10:00:00Z', 24999, 'delivered', 'upi'],
    ['ARC-101876', '2023-08-14T15:30:00Z', 12499, 'delivered', 'card'],
    ['ARC-104220', '2024-01-08T12:10:00Z', 48990, 'delivered', 'netbanking'],
    ['ARC-108993', '2024-06-21T09:45:00Z', 8499, 'returned', 'card'],
    ['ARC-112004', '2024-11-02T18:20:00Z', 15999, 'delivered', 'upi'],
    ['ARC-118221', '2025-03-11T11:05:00Z', 62990, 'delivered', 'card'],
    ['ARC-121450', '2025-07-09T13:10:00Z', 21999, 'delivered', 'upi'],
    ['ARC-124880', '2025-09-21T09:00:00Z', 31999, 'delivered', 'netbanking'],
    ['ARC-128004', '2025-12-03T17:50:00Z', 45990, 'delivered', 'card'],
    ['ARC-131228', '2026-04-18T14:25:00Z', 11999, 'delivered', 'upi'],
    ['ARC-134902', '2026-11-28T20:15:00Z', 18999, 'cancelled', 'cod'],
  ];
  let ok = 510000;
  for (const [orderId, placedAt, amount, status, method] of orders) {
    ok++;
    wh.prepare('INSERT INTO fct_orders VALUES (?,?,?,?,?,?,?,?,?)').run(ok, SUBJECT.customerKey, orderId, placedAt, amount, status, method, SUBJECT.address, `INV/26/${ok}`);
  }
  const evNames = ['page_view', 'product_view', 'add_to_cart', 'checkout_start', 'purchase', 'search'];
  let ek = 990000;
  for (let i = 0; i < 380; i++) {
    ek++;
    const d = new Date(Date.parse(SUBJECT.since) + i * 3.1 * 86400000);
    wh.prepare('INSERT INTO fct_events VALUES (?,?,?,?,?,?,?,?)').run(
      ek, SUBJECT.customerKey, d.toISOString().replace('.000Z', 'Z'), evNames[i % evNames.length],
      `/collections/${i % 2 ? 'living' : 'bedroom'}/oakline-sofa`,
      `49.207.${14 + (i % 3)}.${88 + (i % 40)}`,
      i % 2 ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2)' : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      JSON.stringify({ device: i % 2 ? 'ios' : 'web', utm_source: i % 5 ? 'ig' : 'google' })
    );
  }
  wh.prepare('INSERT INTO fct_support VALUES (?,?,?,?,?,?,?)').run(990101, SUBJECT.customerKey, 'chat', '2025-12-03T18:00:00Z', 'Sofa fabric defect, return requested', 'resolved', 'agent-7');
  wh.prepare('INSERT INTO fct_support VALUES (?,?,?,?,?,?,?)').run(990102, SUBJECT.customerKey, 'email', '2026-12-04T16:05:00Z', 'Damaged coffee table, asks for written response', 'chargeback filed with bank', 'agent-2');
  wh.prepare('INSERT INTO segment_membership VALUES (?,?,?)').run(SUBJECT.customerKey, 'high_value', SUBJECT.since);
  wh.prepare('INSERT INTO segment_membership VALUES (?,?,?)').run(SUBJECT.customerKey, 'furniture_buyer', '2024-01-08T12:10:00Z');
  wh.exec('COMMIT');
  wh.close();

  const logs = db('logs.sqlite');
  logs.exec('BEGIN');
  const services = ['api-gateway', 'payments', 'auth', 'notifications', 'search'];
  for (let i = 0; i < 260; i++) {
    const d = new Date(Date.now() - (i * 11.4 + 3) * 3600000);
    const service = services[i % services.length];
    const fields = { path: `/api/v2/${['orders', 'account', 'cart', 'checkout', 'search'][i % 5]}`, status: i % 17 === 0 ? 500 : 200, latency_ms: 40 + (i * 7) % 400 };
    if (i % 3 === 0) fields.customer_email = SUBJECT.emails[0];
    if (i % 7 === 0) fields.phone = SUBJECT.phones[0];
    if (service === 'payments' && i % 23 === 0) fields.card_last4 = '4242';
    const held = i === 41;
    logs.prepare('INSERT INTO log_events VALUES (?,?,?,?,?,?,?,?,?)').run(
      `L-88213-${i}`, d.toISOString().replace('.000Z', 'Z'), service, i % 13 === 0 ? 'ERROR' : 'INFO',
      `${service} request for ${SUBJECT.emails[0]} (${SUBJECT.contactId})`,
      JSON.stringify(fields), crypto.randomUUID(), SUBJECT.contactId,
      held ? 'investigation hold: payment fraud case FR-2291' : null
    );
  }
  logs.exec('COMMIT');
  logs.close();

  // Backups: her records sit inside four sealed snapshots. The monthly snapshot
  // has passed its retention window; the tape and weekly snapshots are immutable.
  const backups = db('backups.sqlite');
  backups.exec('BEGIN');
  const plantedIn = ['SNP-2025-12-01-tape', 'SNP-2026-06-01-monthly', 'SNP-2026-11-01-weekly', 'SNP-2026-12-07-nightly'];
  plantedIn.forEach((snapId, idx) => {
    const dir = path.join(DATA_DIR, 'backup-objects', snapId);
    fs.mkdirSync(dir, { recursive: true });
    const lines = [];
    for (let r = 0; r < 30; r++) {
      lines.push(JSON.stringify({ customer_id: SUBJECT.contactId, name: SUBJECT.fullName, email: SUBJECT.emails[0], phone: SUBJECT.phones[0], city: SUBJECT.city, updated_at: `2026-0${(idx % 9) + 1}-14T02:00:00Z` }));
    }
    lines.push(JSON.stringify({ customer_id: SUBJECT.contactId, order_id: 'ARC-128004', amount_inr: 45990, shipping_address: SUBJECT.address }));
    const body = lines.join('\n') + '\n';
    const rel = path.join('backup-objects', snapId, 'part-0099.jsonl');
    fs.writeFileSync(path.join(DATA_DIR, rel), body);
    backups.prepare('INSERT INTO objects VALUES (?,?,?,?,?)').run(`${snapId}-0099`, snapId, rel, lines.length, crypto.createHash('sha256').update(body).digest('hex'));
  });
  backups.exec('COMMIT');
  backups.close();

  // Decoys: same name, different people. The hunt must reject these.
  const crm2 = db('crm.sqlite');
  const wh2 = db('warehouse.sqlite');
  crm2.exec('BEGIN');
  wh2.exec('BEGIN');
  for (const d of DECOYS) {
    crm2.prepare('INSERT INTO contacts VALUES (?,?,?,?,?,?,?,?,?,?)').run(d.contactId, d.fullName, d.email, d.phone, d.city, d.address, '2024-05-02T10:00:00Z', 'google_ads', 'lead', 'agent-1');
    crm2.prepare('INSERT INTO contact_emails VALUES (?,?,?,?,?)').run(`E-${d.customerKey}-1`, d.contactId, d.email, 1, '2024-05-02T10:00:00Z');
    crm2.prepare('INSERT INTO contact_phones VALUES (?,?,?,?,?)').run(`P-${d.customerKey}-1`, d.contactId, d.phone, 'mobile', '2024-05-02T10:00:00Z');
    wh2.prepare('INSERT INTO dim_customer VALUES (?,?,?,?,?,?,?,?,?)').run(d.customerKey, d.email, d.phone, d.fullName, d.city, '2024-05-02T10:00:00Z', '2026-11-30T10:00:00Z', 'new', 4999);
  }
  crm2.exec('COMMIT');
  wh2.exec('COMMIT');
  crm2.close();
  wh2.close();

  fs.writeFileSync(marker, new Date().toISOString());
  return { planted: true };
}

module.exports = { plantSubject, SUBJECT, DECOYS };
