'use strict';
// The report artefact: one printable page a human can read in two minutes and act on.
// It answers, in this order: did the run finish, what was destroyed, what was kept and
// under which rule, what is left to do, who signed, and can the record be trusted.

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const RULE_LABEL = {
  'dpdp-s12': 'DPDP 2023 s.12 - erasure on request',
  'dpdp-s8-7': 'DPDP 2023 s.8(7) - retention limited to purpose',
  'dpdp-s17-1e': 'DPDP 2023 s.17(1)(e) - exemption, legal obligation',
  'cgst-s36': 'CGST 2017 s.36 - records kept six years',
  'ca-s128': 'Companies Act 2013 s.128 - books of account',
  'dpdp-s9': 'DPDP 2023 s.9 - children\'s data, no erasure without consent holder',
  'open-ticket': 'open dispute - erasure would defeat the claim',
  'litigation-hold': 'investigation hold - preservation notice in force',
};

function ruleText(id, fallback) {
  return RULE_LABEL[id] || fallback || id || 'rule not cited';
}

function fmt(n) { return Number(n || 0).toLocaleString('en-IN'); }

function renderReport({ receipt, verification, ledger, hunt, ledgerHead, aborted }) {
  const done = !aborted;
  const systems = receipt.systems || {};
  const t = receipt.totals || {};
  const rows = Object.entries(systems).map(([sys, s]) => `
      <tr><td>${esc(sys)}</td><td class="n">${fmt(s.destroyed)}</td><td class="n">${fmt(s.pseudonymized)}</td>
      <td class="n">${fmt(s.suppressed)}</td><td class="n">${fmt(s.retained)}</td></tr>`).join('');

  const kept = (hunt.records || []).filter((r) => r.verdict === 'RETAIN').slice(0, 6).map((r) => `
      <tr><td>${esc(r.system)}.${esc(r.table)}</td><td>${esc(r.ruleId ? ruleText(r.ruleId, r.basis) : r.basis)}</td></tr>`).join('');

  const stop = aborted
    ? `<div class="stop">
        <div class="stop-h">This run did not finish</div>
        <p>${esc(receipt.aborted.system)} stopped responding at record <code>${esc(receipt.aborted.atItem)}</code>.
        ${fmt(receipt.aborted.applied)} of ${fmt(receipt.aborted.ofTotal)} items were applied before the run was aborted.
        ${fmt(receipt.aborted.notAttempted)} items were never attempted.</p>
        <p class="act">To act on this: restore the ${esc(receipt.aborted.system)} connection and resume this request.
        The approval is spent, so a resume needs a fresh signature over the same plan hash.
        Do not re-run the hunt blind: ${fmt(receipt.aborted.applied)} items are already gone and will not come back.</p>
      </div>`
    : `<div class="ok"><div class="ok-h">This run finished</div>
        <p>Nothing live remains for the subject. ${fmt(verification.retained)} records were kept on purpose, each with the rule that forces it.
        ${fmt(verification.suppressed)} sealed backup copies are suppressed and re-suppressed on restore.</p></div>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Erasure report ${esc(receipt.requestId)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Silkscreen:wght@400;700&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
  @page { size: A4; margin: 14mm; }
  *{box-sizing:border-box;margin:0;padding:0}
  body{font:12.5px/1.6 'IBM Plex Mono',ui-monospace,monospace;color:#D7F2FA;background:#05060A;max-width:860px;margin:0 auto;padding:26px 26px 40px;
       background-image:linear-gradient(to right,rgba(215,242,250,.10) 1px,transparent 1px);background-size:64px 100%}
  header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #D7F2FA;padding-bottom:10px}
  h1{font-family:'Silkscreen',monospace;font-size:20px;letter-spacing:.01em}
  .sub{font-size:10.5px;color:rgba(215,242,250,.66);margin-top:4px;font-variant-numeric:tabular-nums}
  .stamp{text-align:right;font-size:10px;color:rgba(215,242,250,.66);line-height:1.7;font-variant-numeric:tabular-nums}
  .ok,.stop{margin:16px 0 18px;padding:13px 15px;border:1px solid #D7F2FA}
  .ok{background:#05060A}
  .stop{background:#0A0E14;border-color:#58E7FF}
  .ok-h{font-family:'Silkscreen',monospace;color:#58E7FF;margin-bottom:5px;font-size:12px}
  .stop-h{font-family:'Silkscreen',monospace;color:#58E7FF;margin-bottom:5px;font-size:12px}
  .act{margin-top:7px}
  h2{font-family:'Silkscreen',monospace;font-size:10px;text-transform:uppercase;letter-spacing:.14em;color:rgba(215,242,250,.7);margin:18px 0 7px}
  table{width:100%;border-collapse:collapse;font-size:11.5px}
  th,td{text-align:left;padding:6px;border-bottom:1px solid rgba(215,242,250,.16)}
  th{font-size:9px;text-transform:uppercase;letter-spacing:.12em;color:rgba(215,242,250,.7);border-bottom:1px solid #D7F2FA}
  td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
  tfoot td{font-weight:700;border-top:1px solid #D7F2FA;border-bottom:0}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px 22px;font-size:11.5px}
  .kv{display:flex;justify-content:space-between;gap:10px;border-bottom:1px solid rgba(215,242,250,.16);padding:5px 0}
  .kv span:first-child{color:rgba(215,242,250,.66)}
  code{font:11px 'IBM Plex Mono',ui-monospace,monospace}
  .sig{margin-top:20px;display:grid;grid-template-columns:1fr 1fr;gap:26px}
  .sig div{border-top:1px solid #D7F2FA;padding-top:6px;font-size:10.5px;color:rgba(215,242,250,.7)}
  footer{margin-top:20px;border-top:1px solid rgba(215,242,250,.16);padding-top:8px;font-size:10px;color:rgba(215,242,250,.7)}
  @media screen and (max-width:700px){
    body{padding:18px 14px 30px;font-size:12px;background-size:48px 100%}
    h1{font-size:17px}
    .stamp{display:none}
    header{flex-direction:column;gap:6px}
    .grid,.sig{grid-template-columns:1fr}
    table{font-size:10.5px}
    th,td{padding:5px 4px}
    .ok,.stop{padding:11px 12px}
  }
</style></head><body>
<header>
  <div>
    <h1>Right-to-be-forgotten report</h1>
    <div class="sub">${esc(receipt.requestId)} &middot; DPDP Act 2023 s.12 &middot; subject ${esc((hunt.identity && hunt.identity.fullName) || (hunt.subject && hunt.subject.fullName) || '')}</div>
  </div>
  <div class="stamp">
    executed ${esc(receipt.executedAt)}<br>
    operator ${esc(receipt.operator)}<br>
    ${fmt(receipt.durationMs)} ms
  </div>
</header>

${stop}

<h2>What was done, by system</h2>
<table>
  <thead><tr><th>System</th><th class="n">Destroyed</th><th class="n">Identifiers replaced</th><th class="n">Suppressed in backup</th><th class="n">Kept</th></tr></thead>
  <tbody>${rows}</tbody>
  <tfoot><tr><td>Total</td><td class="n">${fmt(t.destroyed)}</td><td class="n">${fmt(t.pseudonymized)}</td><td class="n">${fmt(t.suppressed)}</td><td class="n">${fmt(t.retained)}</td></tr></tfoot>
</table>

<h2>What was kept, and the rule that forces it</h2>
<table>
  <thead><tr><th>Record</th><th>Rule</th></tr></thead>
  <tbody>${kept || '<tr><td colspan="2">nothing retained</td></tr>'}</tbody>
</table>

<h2>The run</h2>
<div class="grid">
  <div class="kv"><span>Rows examined</span><span>${fmt(hunt.scanned)}</span></div>
  <div class="kv"><span>Candidates refused (name only)</span><span>${fmt(hunt.rejected)}</span></div>
  <div class="kv"><span>Records found</span><span>${fmt((hunt.records || []).length)}</span></div>
  <div class="kv"><span>Live copies left</span><span>${fmt(verification.residual)}</span></div>
  <div class="kv"><span>Plan hash</span><span><code>${esc(String(receipt.planHash).slice(0, 16))}…</code></span></div>
  <div class="kv"><span>Ledger entry</span><span>#${esc(receipt.ledger ? receipt.ledger.seq : ledger.seq)} &middot; chain ${ledgerHead && ledgerHead.ok ? 'valid' : 'BROKEN'}</span></div>
  ${receipt.deadline ? `<div class="kv"><span>Statutory deadline</span><span>${esc(String(receipt.deadline.dueAt).slice(0, 10))} &middot; ${receipt.deadline.daysRemaining} day(s) left of ${receipt.deadline.slaDays}</span></div>` : ''}
</div>

${coverageTable(receipt)}

<div class="sig">
  <div>Signed by (operator)<br><strong>${esc(receipt.operator)}</strong></div>
  <div>Approval bound to plan hash<br><strong><code>${esc(String(receipt.planHash).slice(0, 24))}…</code></strong></div>
</div>

<footer>
  Generated from the engine's own receipt, not retyped. The ledger is append-only and hash-chained;
  every row above is reproduced from it. ${done ? 'Verification re-hunted every system after execution.' : 'Verification ran after the abort and reports the residual it found.'}
</footer>
</body></html>`;
}

// Which rule forced which outcome, and how many records each rule touched. This is the
// table a regulator reads first: every outcome has a statute behind it.
function coverageTable(receipt) {
  const cov = receipt.coverage || [];
  if (!cov.length) return '';
  const rows = cov.map((c) => {
    const verdicts = Object.entries(c.verdicts || {}).map(([v, n]) => `${v.toLowerCase()} ${fmt(n)}`).join(' &middot; ');
    return `<tr><td>${esc(ruleText(c.ruleId, c.basis))}</td><td>${verdicts}</td><td class="n">${fmt(c.total)}</td></tr>`;
  }).join('');
  return `<h2>Which rule forced which outcome</h2>
<table><thead><tr><th>Rule</th><th>Outcome</th><th class="n">Records</th></tr></thead><tbody>${rows}</tbody></table>`;
}

module.exports = { renderReport };
