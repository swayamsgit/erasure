'use strict';

// Shared flow for every theme: the same engine, the same gate, different skin.

const Core = (() => {
  async function api(path, body) {
    const res = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `request failed (${res.status})`);
    return data;
  }

  const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const DEFAULT_SUBJECT = {
    fullName: 'Anwesha Rath',
    emails: ['anwesha.rath@gmail.com', 'a.rath@northstar.co.in'],
    phones: ['+919845021734', '+919008433120'],
    address: '412, 12th Main, Indiranagar, Bengaluru 560038',
    city: 'Bengaluru',
    requester: 'Anwesha Rath',
    requestRef: 'web-form-8842',
  };

  async function systems() { return api('/api/systems'); }
  async function hunt(subject) { return (await api('/api/hunt', subject || DEFAULT_SUBJECT)).hunt; }
  async function plan(requestId, decisions) { return (await api('/api/plan', { requestId, decisions: decisions || {} })).plan; }
  async function approve(planObj, operator) {
    return (await api('/api/approve', { requestId: planObj.requestId, planHash: planObj.hash, operator, confirm: 'IRREVERSIBLE' })).approval;
  }
  async function execute(planObj, approval, operator) {
    return (await api('/api/execute', { requestId: planObj.requestId, token: approval.token, operator })).receipt;
  }
  async function ledger() { return api('/api/ledger'); }
  async function restorePreview() { return (await api('/api/restore-preview', {})).restore; }
  async function reset() { return api('/api/reset', {}); }

  function stageParam() { return new URLSearchParams(location.search).get('stage'); }

  return { api, fmt, esc, sleep, DEFAULT_SUBJECT, systems, hunt, plan, approve, execute, ledger, restorePreview, reset, stageParam };
})();
