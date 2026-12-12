'use strict';

// Identity normalisation and matching.
// The hunt never trusts a name alone: a name match is a candidate, an identity
// match needs a strong identifier (email, phone, customer key) or a name plus
// one corroborating signal.

function normalizeEmail(value) {
  if (!value) return '';
  const s = String(value).trim().toLowerCase();
  if (!s.includes('@')) return '';
  return s;
}

function normalizePhone(value) {
  if (!value) return '';
  const digits = String(value).replace(/\D+/g, '');
  if (digits.length < 10) return '';
  return digits.slice(-10);
}

function normalizeName(value) {
  if (!value) return '';
  return String(value)
    .toLowerCase()
    .replace(/[^a-z\s.'-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// "Anwesha R." and "Anwesha Rath" are the same candidate name.
function nameVariants(fullName) {
  const n = normalizeName(fullName);
  if (!n) return [];
  const parts = n.split(' ').filter(Boolean);
  const out = new Set([n]);
  if (parts.length >= 2) {
    out.add(`${parts[0]} ${parts[parts.length - 1][0]}.`);
    out.add(`${parts[0]} ${parts[parts.length - 1][0]}`);
    out.add(parts[0]);
  }
  return [...out];
}

function buildIdentity(input) {
  const emails = new Set();
  const phones = new Set();
  for (const e of input.emails || []) {
    const n = normalizeEmail(e);
    if (n) emails.add(n);
  }
  for (const p of input.phones || []) {
    const n = normalizePhone(p);
    if (n) phones.add(n);
  }
  const name = normalizeName(input.fullName || '');
  return {
    fullName: String(input.fullName || '').trim(),
    name,
    nameVariants: nameVariants(input.fullName || ''),
    emails: [...emails],
    phones: [...phones],
    city: (input.city || '').trim(),
    address: (input.address || '').trim(),
    requestRef: input.requestRef || '',
    receivedAt: input.receivedAt || new Date().toISOString(),
    legalBasis: input.legalBasis || 'DPDP Act 2023, s.12 (right to erasure)',
    requester: input.requester || '',
  };
}

// Strength of a single record's match against the identity.
//   strong  - a unique identifier matched (email or phone)
//   medium  - name matched and the record carries a corroborating signal
//   weak    - name matched only (candidate, not confirmed)
function matchRecord(identity, record) {
  const matched = [];
  let strong = 0;
  let nameMatch = false;
  let corroborated = false;

  const emails = (record.emails || []).map(normalizeEmail).filter(Boolean);
  const phones = (record.phones || []).map(normalizePhone).filter(Boolean);
  const names = (record.names || []).map(normalizeName).filter(Boolean);

  for (const e of emails) {
    if (identity.emails.includes(e)) {
      strong += 1;
      matched.push(`email:${e}`);
    }
  }
  for (const p of phones) {
    if (identity.phones.includes(p)) {
      strong += 1;
      matched.push(`phone:${p}`);
    }
  }
  for (const n of names) {
    if (identity.nameVariants.includes(n)) nameMatch = true;
  }
  if (record.city && identity.city && normalizeName(record.city) === normalizeName(identity.city)) {
    corroborated = true;
  }
  if (record.address && identity.address) {
    const a = normalizeName(record.address);
    const b = normalizeName(identity.address);
    if (a && b && (a.includes(b) || b.includes(a))) corroborated = true;
  }

  let strength = 'none';
  if (strong > 0) strength = 'strong';
  else if (nameMatch && corroborated) strength = 'medium';
  else if (nameMatch) strength = 'weak';

  if (nameMatch) matched.push('name');
  if (corroborated) matched.push('city-or-address');

  return { strength, matched, nameMatch, strong };
}

module.exports = {
  normalizeEmail,
  normalizePhone,
  normalizeName,
  nameVariants,
  buildIdentity,
  matchRecord,
};
