'use strict';

// Input validation at the boundary, in one place, returning codes as well as words.
// Every entry point that accepts a subject, a decision set or an operator name goes
// through here, so a caller gets the same answer and the same code wherever it asks.

const MAX_NAME = 120;
const MAX_LIST = 8;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DECISIONS = new Set(['DESTROY', 'PSEUDONYMIZE', 'RETAIN', 'SUPPRESS', 'ASK']);

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function validateSubject(body) {
  const errors = [];
  const fail = (code, field, message) => errors.push({ code, field, message });

  if (!isPlainObject(body)) {
    fail('E_BODY_NOT_OBJECT', 'subject', 'the subject must be a JSON object');
    return { ok: false, errors };
  }

  const allowed = new Set(['fullName', 'emails', 'phones', 'address', 'city', 'requester', 'requestRef']);
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) fail('E_UNKNOWN_FIELD', key, `"${key}" is not a field this endpoint accepts`);
  }

  const name = typeof body.fullName === 'string' ? body.fullName.trim() : '';
  if (body.fullName != null && typeof body.fullName !== 'string') fail('E_NAME_NOT_STRING', 'fullName', 'the name must be text');
  if (name.length > MAX_NAME) fail('E_NAME_TOO_LONG', 'fullName', `that name is too long to be a person: ${name.length} characters`);

  const emails = [];
  if (body.emails != null && !Array.isArray(body.emails)) fail('E_EMAILS_NOT_LIST', 'emails', 'emails must be a list');
  else for (const [i, e] of (body.emails || []).entries()) {
    if (typeof e !== 'string' || !e.trim()) { fail('E_EMAIL_NOT_STRING', `emails[${i}]`, 'an email address must be text'); continue; }
    if (!EMAIL.test(e.trim())) { fail('E_EMAIL_FORMAT', `emails[${i}]`, `"${e}" does not look like an email address`); continue; }
    emails.push(e.trim());
  }

  const phones = [];
  if (body.phones != null && !Array.isArray(body.phones)) fail('E_PHONES_NOT_LIST', 'phones', 'phones must be a list');
  else for (const [i, p] of (body.phones || []).entries()) {
    const digits = String(p == null ? '' : p).replace(/[^0-9]/g, '');
    if (typeof p !== 'string' || digits.length < 7 || digits.length > 15) { fail('E_PHONE_FORMAT', `phones[${i}]`, `"${p}" does not look like a phone number`); continue; }
    phones.push(p.trim());
  }

  if (emails.length > MAX_LIST) fail('E_TOO_MANY_EMAILS', 'emails', `at most ${MAX_LIST} addresses`);
  if (phones.length > MAX_LIST) fail('E_TOO_MANY_PHONES', 'phones', `at most ${MAX_LIST} numbers`);

  if (!name && !emails.length && !phones.length) {
    fail('E_SUBJECT_EMPTY', 'subject', 'give at least a name, an email address or a phone number');
  }

  return { ok: errors.length === 0, errors, value: errors.length ? null : { fullName: name, emails, phones, address: body.address, city: body.city, requester: body.requester, requestRef: body.requestRef } };
}

function validateDecisions(decisions, knownRefs) {
  const errors = [];
  if (decisions == null) return { ok: true, errors, value: {} };
  if (!isPlainObject(decisions)) return { ok: false, errors: [{ code: 'E_DECISIONS_NOT_OBJECT', field: 'decisions', message: 'decisions must be an object of record ref to verdict' }], value: null };
  const refs = knownRefs instanceof Set ? knownRefs : new Set(knownRefs || []);
  for (const [ref, verdict] of Object.entries(decisions)) {
    if (refs.size && !refs.has(ref)) { errors.push({ code: 'E_UNKNOWN_RECORD', field: ref, message: `"${ref}" is not a record in this plan` }); continue; }
    if (!DECISIONS.has(String(verdict))) errors.push({ code: 'E_BAD_VERDICT', field: ref, message: `"${verdict}" is not a verdict the engine knows` });
  }
  return { ok: errors.length === 0, errors, value: errors.length ? null : decisions };
}

function validateOperator(name) {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed.length < 3) return { ok: false, errors: [{ code: 'E_OPERATOR_SHORT', field: 'operator', message: 'a signature needs the name of the person giving it' }], value: null };
  if (trimmed.length > 80) return { ok: false, errors: [{ code: 'E_OPERATOR_LONG', field: 'operator', message: 'that name is too long to be an operator' }], value: null };
  return { ok: true, errors: [], value: trimmed };
}

module.exports = { validateSubject, validateDecisions, validateOperator, EMAIL, DECISIONS };
