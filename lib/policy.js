'use strict';

// The retention rulebook. Every rule cites the obligation it enforces. The agent
// may only propose what a rule allows; the gate only executes what the manifest
// permits and a named operator signs.

const RULES = [
  { id: 'R-01', scope: 'crm.contacts, contact_emails, contact_phones, notes', verdict: 'DESTROY', basis: 'DPDP Act 2023 s.12(1): no purpose survives withdrawal of consent; the contact graph is not needed for any statutory duty.' },
  { id: 'R-02', scope: 'crm.consent_records', verdict: 'RETAIN', basis: 'DPDP Act 2023 s.8(7): the controller must be able to demonstrate compliance, so consent and its withdrawal are kept as evidence.' },
  { id: 'R-03', scope: 'crm.tickets (closed)', verdict: 'DESTROY', basis: 'No statutory retention once a support case is resolved.' },
  { id: 'R-04', scope: 'crm.tickets (open)', verdict: 'RETAIN', basis: 'DPDP Act 2023 s.17(1)(e): records needed for the establishment, exercise or defence of legal claims.' },
  { id: 'R-05', scope: 'warehouse.dim_customer', verdict: 'DESTROY', basis: 'The analytics identity duplicates the CRM identity and has no independent lawful basis.' },
  { id: 'R-06', scope: 'warehouse.fct_orders', verdict: 'RETAIN', basis: 'CGST Act 2017 s.36 and Companies Act 2013 s.128: invoices and books of account kept 8 years.' },
  { id: 'R-07', scope: 'warehouse.fct_events', verdict: 'PSEUDONYMIZE', basis: 'DPDP Act 2023 s.12(3): analytics purpose survives erasure; direct identifiers are replaced with a non-reversible token.' },
  { id: 'R-08', scope: 'warehouse.fct_support', verdict: 'DESTROY', basis: 'Support interactions are not a statutory record once closed.', ask: 'chargeback|legal|court|notice' },
  { id: 'R-09', scope: 'warehouse.segment_membership', verdict: 'DESTROY', basis: 'Segment membership is derived marketing state with no retention duty.' },
  { id: 'R-10', scope: 'logs.log_events', verdict: 'DESTROY', basis: 'Operational logs: identifiers are unnecessary for the operational purpose; 180-day ceiling.' },
  { id: 'R-11', scope: 'logs.log_events (legal hold)', verdict: 'RETAIN', basis: 'DPDP Act 2023 s.17(1)(e) and an active investigation hold: retained until the hold is released.' },
  { id: 'R-12', scope: 'backups.objects (immutable)', verdict: 'SUPPRESS', basis: 'WORM snapshots cannot be edited in place. A suppression marker is registered so every restore re-applies the erasure; the marker expires with the snapshot.' },
  { id: 'R-13', scope: 'backups.objects (retention expired)', verdict: 'DESTROY', basis: 'The snapshot has passed its retention window, so the object is purged rather than suppressed.' },
];

const RULE_BY_ID = Object.fromEntries(RULES.map((r) => [r.id, r]));

function now() { return Date.now(); }

function classify(record) {
  const t = `${record.system}.${record.table}`;
  const meta = record.meta || {};
  switch (t) {
    case 'crm.contacts':
    case 'crm.contact_emails':
    case 'crm.contact_phones':
    case 'crm.notes':
      return verdict('DESTROY', 'R-01');
    case 'crm.consent_records':
      return verdict('RETAIN', 'R-02');
    case 'crm.tickets':
      return meta.status === 'open' ? verdict('RETAIN', 'R-04') : verdict('DESTROY', 'R-03');
    case 'warehouse.dim_customer':
      return verdict('DESTROY', 'R-05');
    case 'warehouse.fct_orders':
      return verdict('RETAIN', 'R-06');
    case 'warehouse.fct_events':
      return verdict('PSEUDONYMIZE', 'R-07');
    case 'warehouse.fct_support': {
      const text = `${record.summary} ${meta.resolution || ''}`.toLowerCase();
      if (/chargeback|legal|court|notice/.test(text)) return verdict('ASK', 'R-08', 'Resolution mentions a chargeback or legal action: operator decides.');
      return verdict('DESTROY', 'R-08');
    }
    case 'warehouse.segment_membership':
      return verdict('DESTROY', 'R-09');
    case 'logs.log_events':
      return meta.hold_reason ? verdict('RETAIN', 'R-11', meta.hold_reason) : verdict('DESTROY', 'R-10');
    case 'backups.objects': {
      const snap = record.snapshot || {};
      const expires = snap.expires_at ? Date.parse(snap.expires_at) : null;
      if (expires && expires < now()) return verdict('DESTROY', 'R-13', `snapshot retention ended ${snap.expires_at}`);
      return verdict('SUPPRESS', 'R-12', `sealed until ${snap.expires_at || 'unknown'}`);
    }
    default:
      return verdict('ASK', 'R-00', 'no rule covers this table; operator decides');
  }
}

function verdict(v, ruleId, note) {
  const rule = RULE_BY_ID[ruleId] || { id: ruleId, basis: 'unmapped' };
  return { verdict: v, ruleId, basis: rule.basis, note: note || '' };
}

// What the gate will execute, per system and table. Anything not listed is
// refused outright, whatever the plan says.
const MANIFEST = {
  version: 'erasure-manifest/1.2',
  issuedAt: '2026-12-12T00:00:00Z',
  operatorRequired: true,
  planFreshnessSeconds: 900,
  approvalTtlSeconds: 600,
  limits: { maxRecordsPerRun: 5000, maxPerTable: 4000 },
  allow: {
    crm: { contacts: ['delete'], contact_emails: ['delete'], contact_phones: ['delete'], notes: ['delete'], tickets: ['delete'], consent_records: [] },
    warehouse: { dim_customer: ['delete'], fct_orders: [], fct_events: ['pseudonymize'], fct_support: ['delete'], segment_membership: ['delete'] },
    logs: { log_events: ['delete'] },
    backups: { objects: ['delete'], suppression_register: ['insert'] },
  },
  never: {
    crm: ['audit_log'],
    warehouse: ['finance_ledger'],
    logs: ['security_incidents'],
    backups: ['snapshots'],
  },
};

function allows(system, table, op) {
  const sys = MANIFEST.allow[system];
  if (!sys) return false;
  const ops = sys[table];
  if (!ops) return false;
  return ops.includes(op);
}

function isForbidden(system, table) {
  return (MANIFEST.never[system] || []).includes(table);
}

module.exports = { RULES, RULE_BY_ID, classify, MANIFEST, allows, isForbidden };
