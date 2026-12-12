'use strict';

const $ = (id) => document.getElementById(id);
const state = { hunt: null, plan: null, decisions: {}, approval: null, receipt: null };

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status}`);
  return data;
}

function toast(msg, ms = 3200) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('on'), ms);
}

function show(stage) {
  document.querySelectorAll('.stage').forEach((s) => s.classList.remove('active'));
  $(`stage-${stage}`).classList.add('active');
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmt(n) { return Number(n || 0).toLocaleString('en-IN'); }

/* ---------------- intake ---------------- */

async function boot() {
  try {
    const data = await api('/api/systems');
    const rows = data.systems.reduce((a, s) => a + s.rows, 0);
    $('scopeList').innerHTML = data.systems
      .map(
        (s) => `<div class="sysrow">
          <div class="glyph">${esc(s.glyph)}</div>
          <div><div class="nm">${esc(s.name)}</div><div class="eng">${esc(s.engine)}</div></div>
          <div class="cnt">${fmt(s.rows)} rows<br/>${s.tables} tables</div>
        </div>`
      )
      .join('');
    $('scopeCount').textContent = String(data.systems.length);
    $('ctaMeta').textContent = `${data.systems.length} SYSTEMS · ${fmt(rows)} RECORDS`;
    $('receivedAt').textContent = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    state.manifest = data.manifest;
  } catch (err) {
    toast(`could not reach the systems: ${err.message}`);
  }
}

function subjectFromForm() {
  const val = (id) => ($(id).value || '').trim();
  return {
    fullName: val('f-name'),
    emails: [val('f-email1'), val('f-email2')].filter(Boolean),
    phones: [val('f-phone1'), val('f-phone2')].filter(Boolean),
    address: val('f-address'),
    city: val('f-city'),
    requester: val('f-name'),
    requestRef: `web-form-${Date.now().toString(36)}`,
  };
}

/* ---------------- hunt ---------------- */

async function startHunt(fast) {
  const btn = $('btnHunt');
  btn.disabled = true;
  $('ctaMeta').textContent = 'SEARCHING';
  try {
    const { hunt } = await api('/api/hunt', subjectFromForm());
    state.hunt = hunt;
    state.decisions = {};
    $('huntRequest').textContent = `REQUEST ${hunt.requestId} · OPENED ${new Date(hunt.huntedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
    $('topRequest').textContent = hunt.requestId;
    $('topStatus').innerHTML = '<span class="dot red"></span>hunting';
    $('huntName').textContent = hunt.identity.fullName;
    show('hunt');
    await animateHunt(hunt, fast);
    $('btnPlan').disabled = false;
    $('topStatus').innerHTML = '<span class="dot amber"></span>awaiting signature';
  } catch (err) {
    toast(`hunt failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    $('ctaMeta').textContent = '4 SYSTEMS';
  }
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function animateHunt(hunt, fast) {
  $('trace').innerHTML = hunt.trace
    .map((t) => `<div class="tstep" data-step="${t.step}"><span class="mono">${esc(t.tool)}</span><span class="ms" hidden>${t.ms}ms</span></div>`)
    .join('');

  $('cols').innerHTML = hunt.systems
    .map(
      (s) => `<div class="col" data-sys="${s.id}">
        <div class="col-head"><div class="nm">${esc(s.name)}</div><div class="cnt" data-count>0</div></div>
        <div class="col-meta">${esc(s.engine)}<br/><span data-meta>waiting</span></div>
        <div class="recs"></div>
      </div>`
    )
    .join('');

  const bySys = {};
  for (const r of hunt.records) (bySys[r.system] = bySys[r.system] || []).push(r);

  let found = 0;
  for (const step of hunt.trace) {
    const el = document.querySelector(`.tstep[data-step="${step.step}"]`);
    if (el) {
      el.classList.add('on');
      el.querySelector('.ms').hidden = false;
    }
    if (step.tool.includes('.')) {
      const sysId = step.tool.split('.')[0];
      const col = document.querySelector(`.col[data-sys="${sysId}"]`);
      if (col && bySys[sysId]) {
        const meta = col.querySelector('[data-meta]');
        const recs = bySys[sysId];
        if (meta) meta.textContent = `${recs.length} records · ${step.ms}ms`;
        await renderRecords(col, recs, () => {
          found += 1;
          $('tallyRecords').textContent = fmt(found);
        }, fast);
        const tally = new Set(hunt.records.filter((r) => hunt.systems.find((s) => s.id === sysId))).size;
        $('tallySystems').textContent = String(hunt.systems.filter((s) => s.found > 0).length);
      }
    }
    if (!fast) await sleep(90);
  }

  $('tallyRecords').textContent = fmt(hunt.records.length);
  $('tallySystems').textContent = String(hunt.systems.length);
  $('tallyRejected').textContent = String(hunt.rejected);

  if (hunt.rejected > 0) {
    const names = hunt.systems.filter((s) => s.rejected > 0).map((s) => `${s.name}: ${s.rejected}`);
    $('rejectedNote').style.display = 'block';
    $('rejectedNote').innerHTML = `<b>${hunt.rejected} name-only matches rejected.</b> A name is not an identity. These rows matched “${esc(
      hunt.identity.fullName
    )}” but carried no email, phone or customer key of this person, so the agent refused them. (${esc(names.join(' · '))})`;
  }

  renderVerdictBar(hunt);
  $('huntNote').innerHTML = `${fmt(hunt.scanned)} rows scanned across ${hunt.systems.length} systems in ${hunt.systems.reduce(
    (a, s) => a + s.ms,
    0
  )}ms. Every record below is a real row in a real store, matched on a strong identifier.`;
}

function renderVerdictBar(hunt) {
  const order = ['DESTROY', 'PSEUDONYMIZE', 'RETAIN', 'SUPPRESS', 'ASK'];
  const total = hunt.records.length || 1;
  $('verdictBar').style.display = 'block';
  $('vbTotal').textContent = `${fmt(hunt.records.length)} records · 4 systems`;
  $('vbTrack').innerHTML = order
    .map((v) => {
      const n = hunt.counts[v] || 0;
      if (!n) return '';
      return `<div class="vb-seg ${v}" style="width:${(n / total) * 100}%" title="${v}: ${n}"></div>`;
    })
    .join('');
  $('vbLegend').innerHTML = order
    .filter((v) => hunt.counts[v])
    .map((v) => `<div class="lg"><span class="sw ${v}"></span>${v.toLowerCase()} ${fmt(hunt.counts[v])}</div>`)
    .join('');
}

async function renderRecords(col, records, onEach, fast) {
  const box = col.querySelector('.recs');
  const limit = fast ? 8 : 12;
  const shown = records.slice(0, limit);
  for (let i = 0; i < shown.length; i++) {
    const r = shown[i];
    const div = document.createElement('div');
    div.className = 'rec';
    div.innerHTML = `<div><span class="tb">${esc(r.table)}</span><div class="sm">${esc(r.summary)}</div></div><span class="chip ${esc(
      r.verdict
    )}">${esc(r.verdict)}</span>`;
    box.appendChild(div);
    if (onEach) onEach();
    if (!fast && i % 4 === 0) await sleep(16);
  }
  if (records.length > limit) {
    const more = document.createElement('div');
    more.className = 'more';
    more.textContent = `+ ${records.length - limit} more in ${records[0].system}`;
    box.appendChild(more);
  }
  const cnt = col.querySelector('[data-count]');
  if (cnt) cnt.textContent = String(records.length);
}

/* ---------------- plan + gate ---------------- */

async function buildPlan() {
  const btn = $('btnPlan');
  btn.disabled = true;
  try {
    const { plan } = await api('/api/plan', { requestId: state.hunt.requestId, decisions: state.decisions });
    state.plan = plan;
    renderPlan(plan);
    $('gateRequest').textContent = `REQUEST ${plan.requestId}`;
    show('gate');
  } catch (err) {
    toast(`plan failed: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
}

const VERDICTS = [
  ['DESTROY', 'destroy', 'irreversible'],
  ['PSEUDONYMIZE', 'pseudonymise', 'identifiers replaced'],
  ['RETAIN', 'retain', 'legal obligation'],
  ['SUPPRESS', 'suppress', 'sealed backups'],
  ['ASK', 'ask', 'needs you'],
];

function renderPlan(plan) {
  $('planTotals').innerHTML = VERDICTS.map(
    ([v, k, sub]) => `<div class="pt ${k}"><div class="n">${fmt(plan.counts[v] || 0)}</div><div class="k">${k}</div><div class="k" style="margin-top:3px;opacity:.7">${sub}</div></div>`
  ).join('');

  const order = ['ASK', 'DESTROY', 'PSEUDONYMIZE', 'RETAIN', 'SUPPRESS'];
  const groups = order
    .map((v) => {
      const items = plan.items.filter((i) => i.verdict === v);
      if (!items.length) return '';
      const rows = items
        .slice(0, 40)
        .map((i) => {
          const decision = state.decisions[i.ref];
          const ask = v === 'ASK'
            ? `<div class="askbtns"><button data-ask="${esc(i.ref)}" data-v="DESTROY" class="${decision === 'DESTROY' ? 'sel' : ''}">destroy</button><button data-ask="${esc(i.ref)}" data-v="RETAIN" class="${decision === 'RETAIN' ? 'sel' : ''}">retain</button></div>`
            : `<div class="rule">${esc(i.ruleId)}</div>`;
          return `<div class="gitem ${v === 'ASK' ? 'ask' : ''}"><div class="sys">${esc(i.system)}</div><div class="sm" title="${esc(i.basis)}">${esc(
            i.summary
          )}</div>${ask}</div>`;
        })
        .join('');
      const more = items.length > 40 ? `<div class="more">+ ${items.length - 40} more</div>` : '';
      const rule = items[0].ruleId;
      return `<div class="group-head"><div class="t">${v.toLowerCase()} · ${items.length}</div><div class="r">${esc(rule)} · ${esc(
        items[0].basis.slice(0, 96)
      )}${items[0].basis.length > 96 ? '…' : ''}</div></div><div class="gitems">${rows}${more}</div>`;
    })
    .join('');
  $('planGroups').innerHTML = groups;

  const d = plan.counts.DESTROY || 0;
  const p = plan.counts.PSEUDONYMIZE || 0;
  const r = plan.counts.RETAIN || 0;
  const s = plan.counts.SUPPRESS || 0;
  const sysWithDeletes = Object.entries(plan.bySystem).filter(([, c]) => c.DESTROY > 0).map(([k]) => k);
  $('gateHeadline').textContent = `Destroy ${fmt(d)} records`;
  $('gateWarn').innerHTML = `Permanently deletes <b>${fmt(d)}</b> rows across <b>${sysWithDeletes.length}</b> systems, replaces identifiers on <b>${fmt(
    p
  )}</b> analytics rows, keeps <b>${fmt(r)}</b> under legal obligation, and registers <b>${fmt(s)}</b> suppression markers in sealed backups. None of it is reversible.`;
  $('planHash').textContent = plan.hash;
  $('planNote').innerHTML = `Plan built ${new Date(plan.createdAt).toLocaleTimeString('en-IN')} · valid for 15 minutes · ${
    plan.unresolved
  } item(s) still need an operator decision.`;

  document.querySelectorAll('[data-ask]').forEach((b) => {
    b.addEventListener('click', async () => {
      state.decisions[b.dataset.ask] = b.dataset.v;
      await buildPlan();
    });
  });

  refreshSignState();
}

function refreshSignState() {
  const operator = ($('operator').value || '').trim();
  const ok = state.plan && state.plan.unresolved === 0 && operator.length >= 3;
  $('btnSign').disabled = !ok;
  if (state.plan && state.plan.unresolved > 0) $('signLabel').textContent = 'Resolve the open item first';
  else $('signLabel').textContent = 'Hold to sign and destroy';
}

let holdTimer = null;
let holdStart = 0;
const HOLD_MS = 1100;

function startHold(e) {
  if ($('btnSign').disabled) return;
  e.preventDefault();
  holdStart = performance.now();
  const fill = $('signFill');
  const tick = () => {
    const pct = Math.min(1, (performance.now() - holdStart) / HOLD_MS);
    fill.style.width = `${pct * 100}%`;
    if (pct >= 1) { stopHold(); signAndExecute(); return; }
    holdTimer = requestAnimationFrame(tick);
  };
  holdTimer = requestAnimationFrame(tick);
}

function stopHold() {
  if (holdTimer) cancelAnimationFrame(holdTimer);
  holdTimer = null;
  $('signFill').style.width = '0%';
}

async function signAndExecute() {
  const operator = ($('operator').value || '').trim();
  $('btnSign').disabled = true;
  $('signError').textContent = '';
  try {
    const { approval } = await api('/api/approve', {
      requestId: state.plan.requestId,
      planHash: state.plan.hash,
      operator,
      confirm: 'IRREVERSIBLE',
    });
    state.approval = approval;
    $('signLabel').textContent = 'Executing…';
    await redactAnimation();
    const { receipt } = await api('/api/execute', {
      requestId: state.plan.requestId,
      token: approval.token,
      operator,
    });
    state.receipt = receipt;
    await renderReceipt(receipt);
    $('topStatus').innerHTML = '<span class="dot"></span>erased';
  } catch (err) {
    $('signError').textContent = err.message;
    toast(err.message, 5000);
    $('btnSign').disabled = false;
    stopHold();
  }
}

async function redactAnimation() {
  const items = [...document.querySelectorAll('.gitem')].slice(0, 60);
  items.forEach((el, i) => {
    const bar = document.createElement('div');
    bar.style.cssText = 'position:absolute;left:0;top:0;bottom:0;width:0;background:var(--ink);z-index:2';
    el.style.position = 'relative';
    el.appendChild(bar);
    setTimeout(() => {
      bar.style.transition = 'width 260ms cubic-bezier(.7,0,.3,1)';
      bar.style.width = '100%';
    }, i * 9);
  });
  await sleep(Math.min(900, items.length * 9 + 300));
}

/* ---------------- receipt ---------------- */

async function renderReceipt(receipt) {
  $('rRequest').textContent = `${receipt.requestId} · ${new Date(receipt.executedAt).toLocaleString('en-IN')}`;
  const t = receipt.totals;
  $('rTotals').innerHTML = [
    ['Records destroyed', fmt(t.destroyed), 'big'],
    ['Identifiers replaced', fmt(t.pseudonymized)],
    ['Retained under legal obligation', fmt(t.retained)],
    ['Backups suppressed', fmt(t.suppressed)],
    ['Operator', esc(receipt.operator)],
    ['Plan hash', esc(receipt.planHash.slice(0, 32)) + '…'],
  ]
    .map(([k, v, cls]) => `<div class="trow ${cls || ''}"><div class="k">${k}</div><div class="v">${v}</div></div>`)
    .join('');

  $('rSystems').innerHTML = Object.entries(receipt.systems)
    .map(([sys, c]) => `<div class="trow"><div class="k">${esc(sys)}</div><div class="v">${fmt(c.destroyed)} destroyed · ${fmt(c.pseudonymized)} pseudonymised · ${fmt(
      c.retained
    )} retained · ${fmt(c.suppressed)} suppressed</div></div>`)
    .join('');

  $('rLedger').textContent = receipt.ledger ? `${receipt.ledger.seq} · ${receipt.ledger.hash}` : '—';
  $('rMeta').textContent = `Executed in ${receipt.durationMs}ms · ledger entry ${receipt.ledger ? receipt.ledger.seq : '—'}`;

  const v = receipt.verification;
  let chain = { ok: false, count: 0 };
  try { chain = (await api('/api/ledger')).chain; } catch { /* ignore */ }
  const checks = [
    ['Live copies remaining', v.residual, v.residual === 0, `${v.residual} found on re-hunt`],
    ['Retained records still present', `${v.retainedPresent}/${v.retained}`, v.retainedPresent === v.retained, 'verified row by row'],
    ['Suppression markers', v.suppressed, true, 'restores re-apply erasure'],
    ['Ledger chain', chain.ok ? 'valid' : 'broken', chain.ok, `${chain.count} entries`],
  ];
  $('checks').innerHTML = checks
    .map(
      ([k, val, ok, note]) =>
        `<div class="check"><div class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'}</div><div>${k}<div class="v">${note}</div></div><div class="v">${esc(
          String(val)
        )}</div></div>`
    )
    .join('');
  $('verifyNote').innerHTML = `The verification is not a claim, it is a re-run: the agent hunted the same identifiers again after execution and found <b>${
    v.residual
  }</b> live copies. The ${v.retained} retained records were checked individually and are still there, which is the point, the law does not let us delete them.`;
  renderKept(receipt);
  show('receipt');
}

function renderKept(receipt) {
  const plan = state.plan;
  if (!plan) { $('keptList').innerHTML = ''; return; }
  const groups = {};
  for (const i of plan.items) {
    if (i.verdict !== 'RETAIN' && i.verdict !== 'SUPPRESS') continue;
    const key = `${i.verdict}|${i.ruleId}|${i.table}`;
    groups[key] = groups[key] || { verdict: i.verdict, ruleId: i.ruleId, table: i.table, basis: i.basis, n: 0, systems: new Set() };
    groups[key].n += 1;
    groups[key].systems.add(i.system);
  }
  const rows = Object.values(groups)
    .sort((a, b) => b.n - a.n)
    .slice(0, 8)
    .map(
      (g) => `<div class="krow"><div class="kt"><b>${g.n} ${esc(g.table.replace(/_/g, ' '))}</b> · ${esc([...g.systems].join(', '))}</div><div class="kc">${esc(
        g.verdict.toLowerCase()
      )}</div><div class="kb">${esc(g.ruleId)} · ${esc(g.basis.slice(0, 110))}${g.basis.length > 110 ? '…' : ''}</div></div>`
    )
    .join('');
  $('keptList').innerHTML = rows || '<div class="krow"><div class="kt">Nothing was retained.</div></div>';
}

function downloadReceipt() {
  const payload = {
    receipt: state.receipt,
    subject: state.hunt ? state.hunt.identity : null,
    plan: state.plan ? { hash: state.plan.hash, counts: state.plan.counts } : null,
    issuedAt: new Date().toISOString(),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `erasure-receipt-${state.receipt ? state.receipt.requestId : 'draft'}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function restorePreview() {
  try {
    const { restore } = await api('/api/restore-preview', {});
    $('restoreNote').style.display = 'block';
    $('restoreNote').innerHTML = `<b>${restore.markers.length} suppression marker(s) on file.</b> ${esc(restore.note)}`;
  } catch (err) {
    toast(err.message);
  }
}

async function resetDemo() {
  try {
    await api('/api/reset', {});
    location.reload();
  } catch (err) {
    toast(err.message);
  }
}

/* ---------------- wiring ---------------- */

$('btnHunt').addEventListener('click', startHunt);
$('btnPlan').addEventListener('click', buildPlan);
$('operator').addEventListener('input', refreshSignState);
$('btnSign').addEventListener('pointerdown', startHold);
$('btnSign').addEventListener('pointerup', stopHold);
$('btnSign').addEventListener('pointerleave', stopHold);
$('btnSign').addEventListener('pointercancel', stopHold);
$('btnDownload').addEventListener('click', downloadReceipt);
$('btnRestore').addEventListener('click', restorePreview);
$('btnAgain').addEventListener('click', resetDemo);

/* demo mode: /?stage=hunt|gate|receipt drives the flow for stills and video */
async function autoRun() {
  const stage = new URLSearchParams(location.search).get('stage');
  if (!stage) return;
  await startHunt(true);
  if (stage === 'hunt') return;
  await buildPlan();
  if (stage === 'gate') return;
  for (const i of state.plan.items.filter((x) => x.verdict === 'ASK')) state.decisions[i.ref] = 'DESTROY';
  if (Object.keys(state.decisions).length) await buildPlan();
  $('operator').value = 'Swayams Mohanty';
  refreshSignState();
  await signAndExecute();
}

boot().then(autoRun);
