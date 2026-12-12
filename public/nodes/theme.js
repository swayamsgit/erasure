'use strict';
const $ = (id) => document.getElementById(id);
const S = { hunt: null, plan: null, decisions: {}, receipt: null, selected: null };

const SYSTEMS = [
  { id: 'crm', name: 'CRM', color: 'var(--crm)', engine: 'PostgreSQL · crm_prod', x: 300, y: 60 },
  { id: 'warehouse', name: 'Warehouse', color: 'var(--wh)', engine: 'BigQuery · analytics', x: 300, y: 235 },
  { id: 'logs', name: 'Log store', color: 'var(--log)', engine: 'Elasticsearch · logs', x: 300, y: 410 },
  { id: 'backups', name: 'Backups', color: 'var(--bak)', engine: 'S3 + tape · WORM', x: 300, y: 585 },
];

function el(html) { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; }
function fmt(n) { return Number(n || 0).toLocaleString('en-IN'); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function nodeShell({ id, title, type, color, x, y, body }) {
  const n = el(`<div class="node" id="n-${id}" style="left:${x}px;top:${y}px">
    <div class="hd" style="background:${color}">${esc(title)}<span class="type">${esc(type)}</span></div>
    <div class="bd">${body}</div>
  </div>`);
  n.addEventListener('mousedown', () => select(id));
  return n;
}

function buildGraph() {
  const c = $('canvas');
  // subject
  c.appendChild(nodeShell({
    id: 'subject', title: 'Data subject', type: 'INPUT', color: 'var(--in)', x: 20, y: 330,
    body: `
      <div class="row"><span class="k">Name</span><span class="v">Ananya Rao</span></div>
      <div class="row"><span class="k">Email</span><span class="v">ananya.rao@gmail.com</span></div>
      <div class="row"><span class="k">Phone</span><span class="v">+91 98450 21734</span></div>
      <div class="row"><span class="k">City</span><span class="v">Bengaluru</span></div>
      <div class="sep"></div>
      <div class="note">Strong identifiers only. A name is a candidate, not an identity.</div>
      <div class="socketrow"><span class="sr" id="so-subject"></span><span class="lbl">identity</span><span class="rv" id="v-subject">1 person</span></div>`,
  }));

  for (const s of SYSTEMS) {
    c.appendChild(nodeShell({
      id: s.id, title: s.name, type: 'SYSTEM', color: s.color, x: s.x, y: s.y,
      body: `
        <div class="socketrow"><span class="sl" id="si-${s.id}"></span><span class="lbl">identity</span></div>
        <div class="row"><span class="k">engine</span><span class="v dim">${esc(s.engine)}</span></div>
        <div class="row"><span class="k">rows scanned</span><span class="v" id="scan-${s.id}">—</span></div>
        <div class="row"><span class="k">records found</span><span class="v" id="found-${s.id}">—</span></div>
        <div class="row"><span class="k">name-only rejected</span><span class="v" id="rej-${s.id}">—</span></div>
        <div class="bar"><i id="bar-${s.id}"></i></div>
        <div class="socketrow"><span class="sr" id="so-${s.id}"></span><span class="lbl">records</span><span class="rv" id="out-${s.id}">0</span></div>`,
    }));
  }

  c.appendChild(nodeShell({
    id: 'classify', title: 'Classify', type: 'RULES', color: 'var(--cls)', x: 580, y: 300,
    body: `
      <div class="socketrow"><span class="sl" id="si-classify"></span><span class="lbl">records</span></div>
      <div class="row"><span class="k">destroy</span><span class="v" id="c-destroy">0</span></div>
      <div class="row"><span class="k">pseudonymise</span><span class="v" id="c-pseudo">0</span></div>
      <div class="row"><span class="k">retain</span><span class="v" id="c-retain">0</span></div>
      <div class="row"><span class="k">suppress</span><span class="v" id="c-suppress">0</span></div>
      <div class="row"><span class="k">ask operator</span><span class="v" id="c-ask">0</span></div>
      <div class="sep"></div>
      <div class="note" id="c-note">13 retention rules, each citing its obligation.</div>
      <div class="socketrow"><span class="sr plan" id="so-classify"></span><span class="lbl">plan</span><span class="rv" id="out-classify">—</span></div>`,
  }));

  c.appendChild(nodeShell({
    id: 'gate', title: 'Approval gate', type: 'IRREVERSIBLE', color: 'var(--gate)', x: 830, y: 215,
    body: `
      <div class="socketrow"><span class="sl plan" id="si-gate"></span><span class="lbl">plan</span></div>
      <div class="row"><span class="k">plan hash</span><span class="v dim" id="g-hash">—</span></div>
      <div class="row"><span class="k">operator</span><input id="operator" placeholder="full name" autocomplete="off" spellcheck="false"/></div>
      <div class="btnrow"><button class="btn danger" id="btnSign" disabled>Hold to destroy</button></div>
      <div class="note" id="g-note">Single-use approval bound to this plan hash. 10 minutes. Logged with your name.</div>
      <div class="socketrow"><span class="sr appr" id="so-gate"></span><span class="lbl">approval</span><span class="rv" id="out-gate">—</span></div>`,
  }));

  c.appendChild(nodeShell({
    id: 'receipt', title: 'Receipt', type: 'OUTPUT', color: 'var(--rec)', x: 830, y: 470,
    body: `
      <div class="socketrow"><span class="sl appr" id="si-receipt"></span><span class="lbl">approval</span></div>
      <div class="row"><span class="k">records destroyed</span><span class="v" id="r-destroyed">—</span></div>
      <div class="row"><span class="k">identifiers replaced</span><span class="v" id="r-pseudo">—</span></div>
      <div class="row"><span class="k">retained by law</span><span class="v" id="r-retained">—</span></div>
      <div class="row"><span class="k">live copies left</span><span class="v" id="r-residual">—</span></div>
      <div class="row"><span class="k">ledger</span><span class="v dim" id="r-ledger">—</span></div>
      <div class="note" id="r-note">Re-hunt runs after execution. The receipt is the proof.</div>`,
  }));

  drawWires();
}

function socketPos(sockId) {
  const elx = document.getElementById(sockId);
  if (!elx) return null;
  const r = elx.getBoundingClientRect();
  const c = $('canvas').getBoundingClientRect();
  const scale = c.width / 2200 || 1;
  return { x: (r.left + r.width / 2 - c.left) / scale, y: (r.top + r.height / 2 - c.top) / scale };
}

function drawWires() {
  const svg = $('wires');
  const parts = [];
  const link = (a, b, cls) => {
    const p1 = socketPos(a);
    const p2 = socketPos(b);
    if (!p1 || !p2) return;
    const horiz = p2.x - p1.x > 60;
    const d = horiz
      ? `M${p1.x},${p1.y} C${p1.x + (p2.x - p1.x) * 0.5},${p1.y} ${p2.x - (p2.x - p1.x) * 0.5},${p2.y} ${p2.x},${p2.y}`
      : `M${p1.x},${p1.y} C${p1.x},${p1.y + (p2.y - p1.y) * 0.55} ${p2.x},${p2.y - (p2.y - p1.y) * 0.55} ${p2.x},${p2.y}`;
    parts.push(`<path class="wire ${cls || ''}" d="${d}" fill="none" stroke="#9b9b9b" stroke-width="2" opacity="0.75"/>`);
  };
  for (const s of SYSTEMS) link('so-subject', `si-${s.id}`, 'w-id');
  for (const s of SYSTEMS) link(`so-${s.id}`, 'si-classify', 'w-rec');
  link('so-classify', 'si-gate', 'w-plan');
  link('so-gate', 'si-receipt', 'w-appr');
  svg.innerHTML = `<style>.wire.active{stroke:#d9c24a;opacity:1;stroke-dasharray:7 6;animation:flow 1s linear infinite}.wire.done{stroke:#7ed957;opacity:.9}@keyframes flow{to{stroke-dashoffset:-26}}</style>` + parts.join('');
}

function setWires(cls, state) {
  document.querySelectorAll(`.wire.${cls}`).forEach((w) => w.classList.toggle(state, true));
}

function select(id) {
  S.selected = id;
  document.querySelectorAll('.node').forEach((n) => n.classList.toggle('sel', n.id === `n-${id}`));
  renderPanel(id);
}

function renderPanel(id) {
  const titles = { subject: 'Data subject', crm: 'CRM', warehouse: 'Warehouse', logs: 'Log store', backups: 'Backups', classify: 'Classify', gate: 'Approval gate', receipt: 'Receipt' };
  $('pTitle').textContent = titles[id] || id;
  const body = $('pBody');
  if (!S.hunt) { body.innerHTML = `<div class="hint">Run the hunt to fill this node.</div>`; $('pCount').textContent = ''; return; }
  if (['crm', 'warehouse', 'logs', 'backups'].includes(id)) {
    const recs = S.hunt.records.filter((r) => r.system === id);
    $('pCount').textContent = `${recs.length} records`;
    body.innerHTML = recs.slice(0, 200).map((r) => `<div class="prow"><span class="s">${esc(r.table)}</span><span class="t">${esc(r.summary)}</span><span class="pill ${r.verdict}">${r.verdict[0]}</span></div>`).join('');
    return;
  }
  if (id === 'classify') {
    $('pCount').textContent = `${S.hunt.records.length} records`;
    const byRule = {};
    for (const r of S.hunt.records) byRule[r.ruleId] = (byRule[r.ruleId] || 0) + 1;
    body.innerHTML = Object.entries(byRule).map(([k, n]) => `<div class="prow"><span class="s">${k}</span><span class="t">${esc((S.hunt.records.find((r) => r.ruleId === k) || {}).basis || '')}</span><span class="r">${n}</span></div>`).join('');
    return;
  }
  if (id === 'gate' && S.plan) {
    $('pCount').textContent = `${S.plan.counts.DESTROY} to destroy`;
    body.innerHTML = S.plan.items.filter((i) => i.verdict === 'DESTROY').slice(0, 200).map((i) => `<div class="prow"><span class="s">${esc(i.system)}</span><span class="t">${esc(i.summary)}</span><span class="r">${esc(i.ruleId)}</span></div>`).join('');
    return;
  }
  if (id === 'receipt' && S.receipt) {
    $('pCount').textContent = S.receipt.requestId;
    body.innerHTML = `<div class="prow"><span class="s">operator</span><span class="t">${esc(S.receipt.operator)}</span><span class="r"></span></div>` +
      Object.entries(S.receipt.systems).map(([k, c]) => `<div class="prow"><span class="s">${k}</span><span class="t">${c.destroyed} destroyed · ${c.pseudonymized} pseudo · ${c.retained} kept · ${c.suppressed} suppressed</span><span class="r"></span></div>`).join('');
    return;
  }
  body.innerHTML = `<div class="hint">${id === 'subject' ? 'Identity in. One person, two emails, two phones, one address.' : 'No data yet.'}</div>`;
  $('pCount').textContent = '';
}

async function runHunt() {
  $('btnRun').disabled = true; $('status').textContent = 'hunting…';
  try {
    const h = await Core.hunt(Core.DEFAULT_SUBJECT);
    S.hunt = h;
    for (const s of h.systems) {
      $(`scan-${s.id}`).textContent = fmt(s.scanned);
      $(`found-${s.id}`).textContent = fmt(s.found);
      $(`rej-${s.id}`).textContent = s.rejected;
      $(`out-${s.id}`).textContent = s.found;
      const bar = $(`bar-${s.id}`); if (bar) setTimeout(() => { bar.style.width = '100%'; }, 60);
    }
    setWires('w-id', 'active');
    setTimeout(() => { setWires('w-rec', 'active'); }, 350);
    $('status').textContent = `${fmt(h.records.length)} records · ${h.rejected} rejected`;
    setTimeout(buildPlan, 900);
    select('crm');
  } catch (e) { toast(e.message); }
  finally { $('btnRun').disabled = false; }
}

async function buildPlan() {
  try {
    const p = await Core.plan(S.hunt.requestId, S.decisions);
    S.plan = p;
    $('c-destroy').textContent = fmt(p.counts.DESTROY);
    $('c-pseudo').textContent = fmt(p.counts.PSEUDONYMIZE);
    $('c-retain').textContent = fmt(p.counts.RETAIN);
    $('c-suppress').textContent = fmt(p.counts.SUPPRESS);
    $('c-ask').textContent = fmt(p.counts.ASK);
    $('c-note').textContent = `${p.items.length} records · 13 rules · ${p.unresolved} open decision(s)`;
    $('out-classify').textContent = p.hash.slice(0, 6);
    $('g-hash').textContent = p.hash.slice(0, 14);
    setWires('w-plan', 'active');
    $('g-note').textContent = p.unresolved
      ? `${p.unresolved} record needs your decision. Resolve it in the sidebar, then sign.`
      : 'Single-use approval bound to this plan hash. 10 minutes. Logged with your name.';
    gateState();
    select('classify');
  } catch (e) { toast(e.message); }
}

function gateState() {
  const op = ($('operator').value || '').trim();
  $('btnSign').disabled = !(S.plan && S.plan.unresolved === 0 && op.length >= 3);
}

let hold = null;
function startHold(e) {
  if ($('btnSign').disabled) return;
  e.preventDefault();
  const t0 = performance.now();
  const tick = () => {
    const p = Math.min(1, (performance.now() - t0) / 1100);
    $('btnSign').style.background = `linear-gradient(90deg,#5d1c1c ${p * 100}%,#8c2e2e ${p * 100}%)`;
    if (p >= 1) { endHold(); sign(); return; }
    hold = requestAnimationFrame(tick);
  };
  hold = requestAnimationFrame(tick);
}
function endHold() { if (hold) cancelAnimationFrame(hold); hold = null; $('btnSign').style.background = ''; }

async function sign() {
  try {
    const op = ($('operator').value || '').trim();
    const approval = await Core.approve(S.plan, op);
    setWires('w-appr', 'active');
    const r = await Core.execute(S.plan, approval, op);
    S.receipt = r;
    $('r-destroyed').textContent = fmt(r.totals.destroyed);
    $('r-pseudo').textContent = fmt(r.totals.pseudonymized);
    $('r-retained').textContent = fmt(r.totals.retained);
    $('r-residual').textContent = fmt(r.verification.residual);
    $('r-ledger').textContent = r.ledger ? r.ledger.seq : '—';
    $('r-note').textContent = `Re-hunt after execution: ${r.verification.residual} live copies. ${r.verification.retainedPresent}/${r.verification.retained} retained records verified present.`;
    setWires('w-appr', 'done');
    $('status').textContent = 'erased';
    select('receipt');
  } catch (e) { toast(e.message); }
}

function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('on'); setTimeout(() => t.classList.remove('on'), 3200); }

buildGraph();

$('btnRun').addEventListener('click', runHunt);
$('operator').addEventListener('input', gateState);
$('btnSign').addEventListener('pointerdown', startHold);
$('btnSign').addEventListener('pointerup', endHold);
$('btnSign').addEventListener('pointerleave', endHold);
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('btnRun').disabled && !S.hunt) runHunt(); });
setTimeout(drawWires, 120);
window.addEventListener('resize', drawWires);

(async () => {
  const stage = Core.stageParam();
  if (!stage) { select('subject'); return; }
  await runHunt();
  await Core.sleep(1400);
  if (stage === 'hunt') return;
  for (const i of S.plan.items.filter((x) => x.verdict === 'ASK')) S.decisions[i.ref] = 'DESTROY';
  if (Object.keys(S.decisions).length) await buildPlan();
  if (stage === 'gate') { $('operator').value = 'Swayams Mohanty'; gateState(); return; }
  $('operator').value = 'Swayams Mohanty'; gateState();
  await sign();
})();
