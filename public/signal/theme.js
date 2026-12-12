'use strict';
const $ = (id) => document.getElementById(id);
const S = { hunt: null, plan: null, decisions: {}, receipt: null };
const esc = Core.esc, fmt = Core.fmt;

function stats(c) {
  $('sDestroy').textContent = fmt(c.DESTROY || 0);
  $('sPseudo').textContent = fmt(c.PSEUDONYMIZE || 0);
  $('sRetain').textContent = fmt(c.RETAIN || 0);
  $('sSuppress').textContent = fmt(c.SUPPRESS || 0);
}

async function startHunt(fast) {
  $('btnHunt').disabled = true;
  try {
    const h = await Core.hunt(Core.DEFAULT_SUBJECT);
    S.hunt = h; S.decisions = {};
    $('tReq').textContent = h.requestId;
    $('tState').textContent = 'HUNTING';
    $('heroName').textContent = h.identity.fullName;
    $('heroNum').innerHTML = `${fmt(h.records.length)}<span>.</span>`;
    $('heroSub').textContent = `Every place this person exists, one cell each. ${fmt(h.scanned)} rows scanned in ${h.systems.reduce((a, s) => a + s.ms, 0)}ms.`;
    stats(h.counts);
    renderLegend(h.counts);
    await renderWall(h, fast);
    $('gateTitle').textContent = 'Ready to plan';
    $('gateText').textContent = 'The agent has what it found. Next it decides what may be destroyed and what the law says must stay.';
    $('pIntake').classList.add('hidden');
    $('pPlan').classList.remove('hidden');
    $('planTitle').textContent = 'Build the erasure plan';
    $('planText').textContent = `${fmt(h.records.length)} records classified against 13 retention rules.`;
    $('planList').innerHTML = '';
    $('btnHunt').disabled = false;
    $('btnHunt').textContent = 'Build plan';
    $('btnHunt').onclick = buildPlan;
    $('tState').textContent = 'AWAITING SIGNATURE';
  } catch (e) { $('gateErr').textContent = e.message; }
}

function renderLegend(c) {
  const items = [['DESTROY', c.DESTROY], ['PSEUDONYMIZE', c.PSEUDONYMIZE], ['RETAIN', c.RETAIN], ['SUPPRESS', c.SUPPRESS], ['ASK', c.ASK]];
  $('legend').innerHTML = items.filter(([, n]) => n).map(([k, n]) => `<div class="k"><span class="sw cell ${k}" style="aspect-ratio:auto"></span>${k.toLowerCase()} ${fmt(n)}</div>`).join('');
}

async function renderWall(h, fast) {
  const wall = $('wall');
  const order = ['crm', 'warehouse', 'logs', 'backups'];
  const sorted = [...h.records].sort((a, b) => order.indexOf(a.system) - order.indexOf(b.system));
  wall.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const r of sorted) {
    const d = document.createElement('div');
    d.className = `cell ${r.verdict}`;
    d.title = `${r.system}.${r.table} · ${r.summary}`;
    frag.appendChild(d);
  }
  wall.appendChild(frag);
  if (fast) return;
  const cells = [...wall.children];
  for (let i = 0; i < cells.length; i += 12) {
    for (let j = i; j < Math.min(i + 12, cells.length); j++) cells[j].style.opacity = '1';
    await Core.sleep(8);
  }
}

async function buildPlan() {
  try {
    const p = await Core.plan(S.hunt.requestId, S.decisions);
    S.plan = p;
    $('planLbl').textContent = `Plan · ${p.requestId}`;
    $('planTitle').textContent = `Destroy ${fmt(p.counts.DESTROY)} records`;
    $('planText').textContent = `${fmt(p.counts.PSEUDONYMIZE)} pseudonymised, ${fmt(p.counts.RETAIN)} retained under legal obligation, ${fmt(p.counts.SUPPRESS)} suppressed in sealed backups. ${p.unresolved ? p.unresolved + ' needs your call.' : ''}`;
    const order = ['ASK', 'DESTROY', 'PSEUDONYMIZE', 'RETAIN', 'SUPPRESS'];
    $('planList').innerHTML = order.map((v) => {
      const items = p.items.filter((i) => i.verdict === v);
      if (!items.length) return '';
      const rows = items.slice(0, 14).map((i) => {
        const ask = v === 'ASK' ? ` <span><button class="mini" data-ref="${esc(i.ref)}" data-v="DESTROY">destroy</button><button class="mini" data-ref="${esc(i.ref)}" data-v="RETAIN">retain</button></span>` : `<span class="r">${esc(i.ruleId)}</span>`;
        return `<div class="pl"><div class="s">${esc(i.system)}</div><div class="t">${esc(i.summary)}</div>${ask}</div>`;
      }).join('');
      return `<div class="pl" style="border-bottom-color:#2A2A28"><div class="s" style="color:var(--fg)">${v.toLowerCase()} ${items.length}</div><div class="t" style="color:var(--dim)">${esc(items[0].basis.slice(0, 70))}…</div><div class="r">${esc(items[0].ruleId)}</div></div>${rows}`;
    }).join('');
    document.querySelectorAll('[data-ref]').forEach((b) => b.addEventListener('click', async () => { S.decisions[b.dataset.ref] = b.dataset.v; await buildPlan(); }));
    $('gateHash').textContent = `PLAN HASH · ${p.hash}`;
    $('gateTitle').textContent = `Destroy ${fmt(p.counts.DESTROY)} records`;
    $('gateText').textContent = 'Permanently deletes rows in three systems, replaces identifiers on the analytics rows, keeps what the law requires, and marks the sealed backups. Not reversible.';
    $('btnHunt').classList.add('hidden');
    gateState();
  } catch (e) { $('gateErr').textContent = e.message; }
}

function gateState() {
  const op = ($('operator').value || '').trim();
  $('btnSign').disabled = !(S.plan && S.plan.unresolved === 0 && op.length >= 3);
  if (S.plan && S.plan.unresolved > 0) $('signLabel').textContent = 'Resolve the open record first';
  else $('signLabel').textContent = 'Hold to destroy';
}

let holding = null;
function beginHold(e) {
  if ($('btnSign').disabled) return;
  e.preventDefault();
  const t0 = performance.now();
  const tick = () => {
    const p = Math.min(1, (performance.now() - t0) / 1100);
    $('holdFill').style.width = `${p * 100}%`;
    if (p >= 1) { endHold(); sign(); return; }
    holding = requestAnimationFrame(tick);
  };
  holding = requestAnimationFrame(tick);
}
function endHold() { if (holding) cancelAnimationFrame(holding); holding = null; $('holdFill').style.width = '0%'; }

async function sign() {
  $('gateErr').textContent = '';
  $('btnSign').disabled = true;
  try {
    const op = ($('operator').value || '').trim();
    const approval = await Core.approve(S.plan, op);
    $('gateErr').textContent = 'APPROVAL MINTED · EXECUTING';
    const cells = [...document.querySelectorAll('.cell.DESTROY')];
    for (let i = 0; i < cells.length; i++) {
      cells[i].classList.add('dead');
      if (i % 6 === 0) await Core.sleep(4);
    }
    const r = await Core.execute(S.plan, approval, op);
    S.receipt = r;
    renderReceipt(r);
  } catch (e) {
    $('gateErr').textContent = e.message;
    $('btnSign').disabled = false;
  }
}

async function renderReceipt(r) {
  $('tState').textContent = 'ERASED';
  $('gate').classList.add('hidden');
  $('pAfter').classList.remove('hidden');
  $('pPlan').classList.add('hidden');
  $('pReceipt').classList.remove('hidden');
  $('heroNum').innerHTML = `0<span>.</span>`;
  $('heroSub').textContent = `${fmt(r.totals.destroyed)} records destroyed · ${fmt(r.totals.pseudonymized)} identifiers replaced · ${fmt(r.totals.retained)} retained by law · ${fmt(r.totals.suppressed)} backups suppressed`;
  let chain = { ok: false, count: 0 };
  try { chain = (await Core.ledger()).chain; } catch {}
  const v = r.verification;
  const rows = [
    ['live copies remaining', v.residual, v.residual === 0],
    ['retained still present', `${v.retainedPresent}/${v.retained}`, v.retainedPresent === v.retained],
    ['suppression markers', v.suppressed, true],
    ['ledger chain', chain.ok ? 'valid' : 'broken', chain.ok],
  ];
  const html = rows.map(([k, val, ok]) => `<div class="ck"><span><span class="${ok ? 'ok' : 'bad'}">${ok ? 'OK' : '!!'}</span>${k}</span><b>${val}</b></div>`).join('');
  $('rChecks').innerHTML = html;
  $('aChecks').innerHTML = html;
  $('rNote').textContent = `Operator ${r.operator} · ${new Date(r.executedAt).toLocaleString('en-IN')} · plan ${r.planHash.slice(0, 18)}… · ledger ${r.ledger ? r.ledger.seq : '—'}`;
}

$('btnHunt').addEventListener('click', () => startHunt(false));
$('operator').addEventListener('input', gateState);
$('btnSign').addEventListener('pointerdown', beginHold);
$('btnSign').addEventListener('pointerup', endHold);
$('btnSign').addEventListener('pointerleave', endHold);
$('btnAgain').addEventListener('click', async () => { await Core.reset(); location.reload(); });

(async () => {
  const stage = Core.stageParam();
  if (!stage) return;
  await startHunt(true);
  if (stage === 'hunt') return;
  await buildPlan();
  if (stage === 'gate') {
    for (const i of S.plan.items.filter((x) => x.verdict === 'ASK')) S.decisions[i.ref] = 'DESTROY';
    if (Object.keys(S.decisions).length) await buildPlan();
    $('operator').value = 'Swayams Mohanty'; gateState();
    return;
  }
  for (const i of S.plan.items.filter((x) => x.verdict === 'ASK')) S.decisions[i.ref] = 'DESTROY';
  if (Object.keys(S.decisions).length) await buildPlan();
  $('operator').value = 'Swayams Mohanty'; gateState();
  await sign();
})();
