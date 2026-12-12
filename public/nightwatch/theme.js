'use strict';
const $ = (id) => document.getElementById(id);
const S = { hunt: null, plan: null, decisions: {}, receipt: null };

function toast(m, ms = 3000) { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('on'), ms); }
function view(name) { ['intake', 'hunt', 'gate', 'receipt'].forEach((v) => $(`v-${v}`).classList.toggle('hidden', v !== name)); }

function subject() {
  const v = (id) => ($(id).value || '').trim();
  return { fullName: v('f-name'), emails: [v('f-email1'), v('f-email2')].filter(Boolean), phones: [v('f-phone1'), v('f-phone2')].filter(Boolean), address: v('f-address'), city: v('f-city'), requester: v('f-name'), requestRef: 'web-form-8842' };
}

async function boot() {
  const d = await Core.systems();
  $('iRows').textContent = Core.fmt(d.systems.reduce((a, s) => a + s.rows, 0));
  $('rail').innerHTML = d.systems.map((s) => `<div class="sys" data-sys="${s.id}"><div class="n">${Core.esc(s.name)}</div><div class="e">${Core.esc(s.engine)}</div><div class="r"><span>${Core.fmt(s.rows)} rows</span><span>${s.tables}t</span></div><div class="bar"><i></i></div></div>`).join('');
  setInterval(() => { $('clock').textContent = new Date().toLocaleTimeString('en-GB'); }, 1000);
  $('clock').textContent = new Date().toLocaleTimeString('en-GB');
}

async function startHunt(fast) {
  const btn = $('btnHunt'); btn.disabled = true; btn.textContent = 'hunting…';
  try {
    const h = await Core.hunt(subject());
    S.hunt = h; S.decisions = {};
    $('hReq').textContent = `Request ${h.requestId}`;
    $('topReq').textContent = h.requestId;
    $('topStatus').innerHTML = '<span class="led"></span>HUNTING';
    $('hName').textContent = h.identity.fullName;
    $('hRej').textContent = h.rejected;
    $('hMs').textContent = h.systems.reduce((a, s) => a + s.ms, 0);
    view('hunt');
    renderCounters(h.counts);
    await renderFeed(h, fast);
    $('hNote').textContent = `${Core.fmt(h.scanned)} rows scanned across 4 stores`;
    $('btnPlan').disabled = false;
    $('topStatus').innerHTML = '<span class="led"></span>AWAITING SIGNATURE';
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; btn.textContent = 'Begin hunt'; }
}

function renderCounters(c) {
  $('cDestroy').textContent = Core.fmt(c.DESTROY || 0);
  $('cPseudo').textContent = Core.fmt(c.PSEUDONYMIZE || 0);
  $('cRetain').textContent = Core.fmt(c.RETAIN || 0);
  $('cSuppress').textContent = Core.fmt(c.SUPPRESS || 0);
}

async function renderFeed(h, fast) {
  const feed = $('feed'); feed.innerHTML = '';
  let n = 0;
  for (const sys of h.systems) {
    document.querySelector(`.sys[data-sys="${sys.id}"]`)?.classList.add('hit');
    const recs = h.records.filter((r) => r.system === sys.id).slice(0, fast ? 7 : 16);
    for (const r of recs) {
      const row = document.createElement('div');
      row.className = 'frow';
      row.innerHTML = `<div class="t">${Core.esc(r.table)}</div><div class="s">${Core.esc(r.summary)}</div><div class="v ${r.verdict}">${Core.esc(r.verdict)}</div><div class="sweep"></div>`;
      feed.appendChild(row);
      n += 1; $('hFound').textContent = Core.fmt(n);
      if (!fast) await Core.sleep(12);
    }
  }
  $('hFound').textContent = Core.fmt(h.records.length);
}

async function buildPlan() {
  try {
    const p = await Core.plan(S.hunt.requestId, S.decisions);
    S.plan = p;
    $('gReq').textContent = `Request ${p.requestId}`;
    $('gDestroy').textContent = Core.fmt(p.counts.DESTROY || 0);
    $('gPseudo').textContent = Core.fmt(p.counts.PSEUDONYMIZE || 0);
    $('gRetain').textContent = Core.fmt(p.counts.RETAIN || 0);
    $('gateHash').textContent = `PLAN HASH · ${p.hash}`;
    $('gFoot').textContent = `${p.items.length} records in plan · ${p.unresolved} open decision(s) · plan valid 15 min`;
    renderPlan(p);
    view('gate');
    armState();
  } catch (e) { toast(e.message); }
}

const ORDER = ['ASK', 'DESTROY', 'PSEUDONYMIZE', 'RETAIN', 'SUPPRESS'];
function renderPlan(p) {
  $('plan').innerHTML = ORDER.map((v) => {
    const items = p.items.filter((i) => i.verdict === v);
    if (!items.length) return '';
    const rows = items.slice(0, 24).map((i) => {
      const ask = v === 'ASK'
        ? `<div class="ab"><button data-ref="${Core.esc(i.ref)}" data-v="DESTROY" class="${S.decisions[i.ref] === 'DESTROY' ? 'sel' : ''}">destroy</button> <button data-ref="${Core.esc(i.ref)}" data-v="RETAIN" class="${S.decisions[i.ref] === 'RETAIN' ? 'sel' : ''}">retain</button></div>`
        : `<div class="rule">${Core.esc(i.ruleId)}</div>`;
      return `<div class="prow ${v === 'ASK' ? 'ask' : ''}"><div class="sys">${Core.esc(i.system)}</div><div>${Core.esc(i.summary)}</div>${ask}</div>`;
    }).join('');
    const more = items.length > 24 ? `<div class="prow"><div class="sys">+${items.length - 24}</div><div class="lbl">more ${v.toLowerCase()}</div><div></div></div>` : '';
    return `<div class="prow" style="border-bottom-color:var(--line2);margin-top:8px"><div class="sys" style="color:var(--fg)">${v.toLowerCase()}</div><div class="lbl">${items.length} records · ${Core.esc(items[0].ruleId)} · ${Core.esc(items[0].basis.slice(0, 80))}…</div><div></div></div>${rows}${more}`;
  }).join('');
  document.querySelectorAll('[data-ref]').forEach((b) => b.addEventListener('click', async () => {
    S.decisions[b.dataset.ref] = b.dataset.v;
    await buildPlan();
  }));
}

function armState() {
  const op = ($('operator').value || '').trim();
  const ready = S.plan && S.plan.unresolved === 0 && op.length >= 3;
  $('arm').classList.toggle('off', !ready);
  $('gateText').textContent = S.plan && S.plan.unresolved > 0
    ? `${S.plan.unresolved} record needs your decision before this can be signed.`
    : 'Nothing is destroyed without a named operator. Drag the arm to sign a single-use approval bound to this plan.';
}

let dragging = false;
function armEvents() {
  const arm = $('arm'), knob = $('armKnob'), fill = $('armFill');
  const max = () => arm.clientWidth - knob.clientWidth - 8;
  const set = (x) => {
    const pct = Math.max(0, Math.min(1, x / max()));
    knob.style.left = `${4 + pct * max()}px`;
    fill.style.width = `${pct * 100}%`;
    return pct;
  };
  const down = (e) => { if (arm.classList.contains('off')) return; dragging = true; arm.setPointerCapture(e.pointerId); };
  const move = (e) => { if (!dragging) return; const r = arm.getBoundingClientRect(); const pct = set(e.clientX - r.left - 19); if (pct >= 0.985) { dragging = false; sign(); } };
  const up = () => { if (!dragging) return; dragging = false; set(0); };
  arm.addEventListener('pointerdown', down);
  arm.addEventListener('pointermove', move);
  arm.addEventListener('pointerup', up);
  arm.addEventListener('pointercancel', up);
}

async function sign() {
  const op = ($('operator').value || '').trim();
  $('gateErr').textContent = '';
  $('arm').classList.add('off');
  try {
    const approval = await Core.approve(S.plan, op);
    $('gateErr').textContent = 'APPROVAL MINTED · EXECUTING';
    await strike();
    const receipt = await Core.execute(S.plan, approval, op);
    S.receipt = receipt;
    await renderReceipt(receipt);
  } catch (e) {
    $('gateErr').textContent = e.message.toUpperCase();
    $('arm').classList.remove('off');
  }
}

async function strike() {
  const rows = [...document.querySelectorAll('.frow')].slice(0, 40);
  rows.forEach((r, i) => setTimeout(() => r.classList.add('dead'), i * 18));
  await Core.sleep(500);
}

async function renderReceipt(r) {
  view('receipt');
  $('rDestroyed').textContent = Core.fmt(r.totals.destroyed);
  $('rResidual').textContent = Core.fmt(r.verification.residual);
  $('rId').textContent = `${r.requestId} · ${new Date(r.executedAt).toLocaleString('en-IN')} · operator ${r.operator}`;
  $('rTotals').innerHTML = [
    ['Records destroyed', Core.fmt(r.totals.destroyed)],
    ['Identifiers replaced', Core.fmt(r.totals.pseudonymized)],
    ['Retained under obligation', Core.fmt(r.totals.retained)],
    ['Backups suppressed', Core.fmt(r.totals.suppressed)],
    ['Plan hash', r.planHash.slice(0, 40) + '…'],
  ].map(([k, v]) => `<div class="trow"><span>${k}</span><b>${v}</b></div>`).join('');
  $('rSystems').innerHTML = Object.entries(r.systems).map(([k, c]) => `<div class="trow"><span>${k}</span><span>${c.destroyed} destroyed · ${c.pseudonymized} pseudo · ${c.retained} kept · ${c.suppressed} suppressed</span></div>`).join('');
  $('rLedger').textContent = r.ledger ? `${r.ledger.seq} · ${r.ledger.hash}` : '—';
  let chain = { ok: false, count: 0 };
  try { chain = (await Core.ledger()).chain; } catch {}
  const v = r.verification;
  $('checks').classList.remove('hidden');
  $('checks').innerHTML = [
    ['Live copies remaining', v.residual, v.residual === 0, 're-hunt after execution'],
    ['Retained still present', `${v.retainedPresent}/${v.retained}`, v.retainedPresent === v.retained, 'row check'],
    ['Suppression markers', v.suppressed, true, 'restores re-apply'],
    ['Ledger chain', chain.ok ? 'valid' : 'broken', chain.ok, `${chain.count} entries`],
  ].map(([k, val, ok, note]) => `<div class="ck"><span class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'}</span><span>${k}<small>${note}</small></span><span class="mono">${val}</span></div>`).join('');
  $('topStatus').innerHTML = '<span class="led ok"></span>ERASED';
}

$('btnHunt').addEventListener('click', () => startHunt(false));
$('btnPlan').addEventListener('click', buildPlan);
$('operator').addEventListener('input', armState);
$('btnAgain').addEventListener('click', async () => { await Core.reset(); location.reload(); });
$('btnRestore').addEventListener('click', async () => { const r = await Core.restorePreview(); $('restoreNote').textContent = `${r.markers.length} markers · ${r.note}`; });
armEvents();

boot().then(async () => {
  const stage = Core.stageParam();
  if (!stage) return;
  await startHunt(true);
  if (stage === 'hunt') return;
  await buildPlan();
  if (stage === 'gate') {
    for (const i of S.plan.items.filter((x) => x.verdict === 'ASK')) S.decisions[i.ref] = 'DESTROY';
    if (Object.keys(S.decisions).length) await buildPlan();
    $('operator').value = 'Swayams Mohanty'; armState();
    return;
  }
  for (const i of S.plan.items.filter((x) => x.verdict === 'ASK')) S.decisions[i.ref] = 'DESTROY';
  if (Object.keys(S.decisions).length) await buildPlan();
  $('operator').value = 'Swayams Mohanty';
  armState();
  await sign();
});
