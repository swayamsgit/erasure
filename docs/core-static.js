'use strict';
// Static build: every answer below is the recorded result of one real run of the
// engine, made when this export was built. No server is contacted.
const Core = (() => {
  const D = window.__STATIC;
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const DEFAULT_SUBJECT = {"fullName":"Anwesha Rath","emails":["anwesha.rath@gmail.com","a.rath@northstar.co.in"],"phones":["+919845021734","+919008433120"],"address":"412, 12th Main, Indiranagar, Bengaluru 560038","city":"Bengaluru","requester":"Anwesha Rath","requestRef":"web-form-8842"};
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
