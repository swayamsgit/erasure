'use strict';
const $ = (id) => document.getElementById(id);
const S = { hunt: null, plan: null, receipt: null, phase: 'idle', decisions: {} };

/* ---------- cursor ---------- */
(function cursor() {
  const c = $('cur'), d = $('curdot');
  let x = innerWidth / 2, y = innerHeight / 2, cx = x, cy = y;
  addEventListener('mousemove', (e) => {
    x = e.clientX; y = e.clientY;
    d.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
    const t = e.target.closest('button,a,.vd,.trow');
    c.classList.toggle('big', !!t);
  });
  (function loop() {
    cx += (x - cx) * 0.16; cy += (y - cy) * 0.16;
    c.style.transform = `translate(${cx}px,${cy}px) translate(-50%,-50%)`;
    requestAnimationFrame(loop);
  })();
})();

/* ---------- record field ---------- */
const Field = (() => {
  const cv = $('scene');
  const ctx = cv.getContext('2d');
  let W = 0, H = 0, pts = [], raf = null, t0 = performance.now();
  const COUNT = 675;

  function resize() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    W = cv.clientWidth; H = cv.clientHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function build() {
    pts = [];
    const cols = 45, rows = 15;
    for (let i = 0; i < COUNT; i++) {
      const c = i % cols, r = Math.floor(i / cols);
      pts.push({
        bx: (c + 0.5) / cols, by: (r + 0.5) / rows,
        seed: Math.random() * 1000,
        speed: 0.3 + Math.random() * 0.7,
        kind: i < 275 ? 'destroy' : i < 655 ? 'pseudo' : 'retain',
        alive: true, lit: 0,
      });
    }
  }

  function draw(now) {
    const t = (now - t0) / 1000;
    ctx.clearRect(0, 0, W, H);
    const pad = 0.06;
    for (const p of pts) {
      if (!p.alive) continue;
      const drift = Math.sin(t * 0.35 * p.speed + p.seed) * 0.012;
      const drift2 = Math.cos(t * 0.28 * p.speed + p.seed * 1.7) * 0.008;
      const x = (p.bx + drift) * W;
      const y = (p.by + drift2) * H * 0.92 + H * 0.05;
      const pulse = 0.55 + 0.45 * Math.sin(t * 1.1 * p.speed + p.seed);
      const base = S.phase === 'idle' ? 0.42 : 0.7;
      let alpha = base * pulse * (0.5 + p.lit * 0.5);
      if (p.kind === 'destroy' && S.phase !== 'idle') alpha *= 1.15;
      ctx.beginPath();
      ctx.fillStyle = `rgba(94,255,136,${Math.min(1, alpha)})`;
      const size = p.kind === 'destroy' ? 2.3 : 1.6;
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill();
    }
    raf = requestAnimationFrame(draw);
  }

  function start() { resize(); build(); if (!raf) raf = requestAnimationFrame(draw); }
  function lightUp(progress) { pts.forEach((p, i) => { if (i / pts.length <= progress) p.lit = 1; }); }
  function erase() {
    pts.filter((p) => p.kind === 'destroy').forEach((p, i) => {
      setTimeout(() => { p.alive = false; }, i * 1.2);
    });
  }
  addEventListener('resize', () => { resize(); });
  return { start, lightUp, erase, setPhase: (ph) => { S.phase = ph; } };
})();

/* ---------- reveal + index ---------- */
function reveals() {
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) e.target.classList.add('in'); }), { threshold: 0.15 });
  document.querySelectorAll('.rv').forEach((n) => io.observe(n));
  const secs = ['top', 'hunt', 'classify', 'gate', 'receipt'];
  const io2 = new IntersectionObserver((es) => {
    es.forEach((e) => {
      if (!e.isIntersecting) return;
      document.querySelectorAll('#index a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#${e.target.id}`));
    });
  }, { threshold: 0.35 });
  secs.forEach((id) => { const n = $(id); if (n) io2.observe(n); });
}

/* ---------- console ---------- */
function con(line) {
  const el = $('conLine');
  el.textContent = line;
  el.style.opacity = 1;
  el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260 });
}

/* ---------- data ---------- */

function motion() {
  const idx = document.getElementById('idx');
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    [...idx.children].forEach((c) => c.classList.toggle('on', c.dataset.s === e.target.id));
  }), { threshold: 0.4 });
  document.querySelectorAll('section[id]').forEach((s) => io.observe(s));
  document.querySelectorAll('.actHead,.word,.verdicts,.cardGrid,.bigrow,.checks,.manifesto p,.sticky,.heroFoot,.tags').forEach((n) => n.classList.add('rv'));
  const io2 = new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add('in'); io2.unobserve(e.target); }
  }), { threshold: 0.15 });
  document.querySelectorAll('.rv').forEach((n) => io2.observe(n));
}

async function boot() {
  Field.start();
  reveals();
  motion();
  try {
    const d = await Core.systems();
    const total = d.systems.reduce((a, s) => a + s.rows, 0);
    con(`ready · ${d.systems.length} systems · ${total.toLocaleString('en-IN')} rows`);
    window.__systems = d.systems;
  } catch { con('systems unreachable'); }
}

async function runHunt(silent) {
  const btn = $('btnRun'), dbtn = $('dockRun');
  btn.disabled = dbtn.disabled = true;
  if ($('idxStatus')) $('idxStatus').textContent = 'hunting';
  con('$ erasure hunt --subject ananya.rao@gmail.com');
  try {
    const h = await Core.hunt(Core.DEFAULT_SUBJECT);
    S.hunt = h;
    Field.setPhase('hunt');
    Field.lightUp(1);
    renderSystems(h);
    con(`found ${h.records.length} records · ${h.rejected} name-only rejected`);
    if ($('idxStatus')) $('idxStatus').textContent = 'awaiting signature';
    if (!silent) document.getElementById('hunt').scrollIntoView({ behavior: 'smooth' });
    await Core.sleep(600);
    await buildPlan();
    return h;
  } catch (e) { con('hunt failed: ' + e.message); }
  finally { btn.disabled = dbtn.disabled = false; }
}

function renderSystems(h) {
  const box = $('systems');
  box.querySelectorAll('.trow:not(.hd)').forEach((n) => n.remove());
  for (const s of h.systems) {
    const row = document.createElement('div');
    row.className = 'trow';
    row.innerHTML = `<div><div class="nm">${Core.esc(s.name)}</div></div>
      <div class="en">${Core.esc(s.engine)}</div>
      <div class="num" data-count="${s.scanned}">0</div>
      <div class="num mint" data-count="${s.found}">0</div>
      <div class="num dim">${s.rejected}</div>`;
    box.appendChild(row);
  }
  box.querySelectorAll('[data-count]').forEach((n) => countUp(n, Number(n.dataset.count)));
  renderTrace(h);
}

function renderTrace(h) {
  const box = $('trace');
  box.innerHTML = '';
  (h.trace || []).forEach((t, i) => {
    const row = document.createElement('div');
    row.className = 'tline';
    row.innerHTML = `<div class="n">${String(i + 1).padStart(2, '0')}</div>
      <div class="tool">${Core.esc(t.tool)}</div>
      <div class="ms">${t.ms}ms</div>
      <div class="res">${Core.esc(t.result)}</div>`;
    box.appendChild(row);
    setTimeout(() => row.classList.add('in'), 90 * i);
  });
  $('cap').textContent = `${h.records.length} records · ${h.scanned.toLocaleString('en-IN')} rows examined · ${h.rejected} name-only matches refused`;
}

function countUp(el, target, ms = 900) {
  const t0 = performance.now();
  (function step(now) {
    if (document.documentElement.classList.contains('still')) { el.textContent = target.toLocaleString('en-IN'); return; }
    const p = Math.min(1, (now - t0) / ms);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.round(target * eased).toLocaleString('en-IN');
    if (p < 1) requestAnimationFrame(step);
  })(performance.now());
}

function renderAsk(p) {
  const card = $('askcard'), list = $('askList');
  const asks = p.items.filter((i) => i.verdict === 'ASK');
  if (!asks.length) {
    const decided = p.items.filter((i) => i.decidedBy === 'operator');
    if (!decided.length) { card.hidden = true; return; }
    card.hidden = false;
    list.innerHTML = decided.map((i) => `<div class="askrow"><div><div class="nm">${Core.esc(i.summary)}</div>
      <div class="meta">${Core.esc(i.system)} · ${Core.esc(i.table)} · ${Core.esc(i.ruleId)}</div></div>
      <div class="askdone">decided by operator · <b>${i.verdict === 'DESTROY' ? 'destroy' : 'keep'}</b></div></div>`).join('');
    return;
  }
  card.hidden = false;
  list.innerHTML = '';
  for (const it of asks) {
    const row = document.createElement('div');
    row.className = 'askrow';
    row.innerHTML = `<div><div class="nm">${Core.esc(it.summary)}</div>
      <div class="meta">${Core.esc(it.system)} · ${Core.esc(it.table)} · ${Core.esc(it.ruleId)}</div>
      <div class="why">${Core.esc(it.note || it.basis || '')}</div></div>
      <div class="askbtns"><button data-k="${Core.esc(it.ref)}">Keep it</button><button data-d="${Core.esc(it.ref)}">Destroy it</button></div>`;
    list.appendChild(row);
  }
  list.querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
    const ref = b.dataset.k || b.dataset.d;
    S.decisions[ref] = b.dataset.k ? 'RETAIN' : 'DESTROY';
    b.closest('.askcard').style.opacity = .4;
    await buildPlan();
    b.closest('.askcard').style.opacity = 1;
    document.getElementById('gate').scrollIntoView({ behavior: 'smooth' });
  }));
}

async function buildPlan() {
  const p = await Core.plan(S.hunt.requestId, S.decisions);
  S.plan = p;
  $('v-destroy').textContent = p.counts.DESTROY;
  $('v-pseudo').textContent = p.counts.PSEUDONYMIZE;
  $('v-retain').textContent = p.counts.RETAIN;
  $('v-suppress').textContent = p.counts.SUPPRESS;
  $('v-ask').textContent = p.counts.ASK;
  document.querySelectorAll('.vd').forEach((v) => {
    const n = Number(v.querySelector('.n').textContent || 0);
    v.querySelector('.bar').style.width = `${Math.min(100, (n / p.items.length) * 100)}%`;
  });
  renderAsk(p);
  $('planHash').textContent = `PLAN HASH · ${p.hash}`;
  $('gateNote').textContent = p.unresolved
    ? `${p.unresolved} record needs an operator decision before this plan can be signed`
    : 'the approval is logged with your name and cannot be replayed';
  gateState();
  con(`plan ${p.hash.slice(0, 10)} · ${p.counts.DESTROY} to destroy · ${p.unresolved} open`);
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
    $('signFill').style.width = `${p * 100}%`;
    $('signLabel').textContent = p < 1 ? 'signing…' : 'signed';
    if (p >= 1) { endHold(); sign(); return; }
    hold = requestAnimationFrame(tick);
  };
  hold = requestAnimationFrame(tick);
}
function endHold() { if (hold) cancelAnimationFrame(hold); hold = null; if (!S.receipt) { $('signFill').style.width = '0%'; $('signLabel').textContent = 'Hold to sign and destroy'; } }

async function sign() {
  try {
    const op = ($('operator').value || '').trim();
    const approval = await Core.approve(S.plan, op);
    con('approval minted · executing');
    const r = await Core.execute(S.plan, approval, op);
    S.receipt = r;
    Field.setPhase('erased');
    Field.erase();
    $('r-destroyed').textContent = r.totals.destroyed.toLocaleString('en-IN');
    $('r-pseudo').textContent = r.totals.pseudonymized.toLocaleString('en-IN');
    $('r-retained').textContent = r.totals.retained.toLocaleString('en-IN');
    $('r-residual').textContent = r.verification.residual;
    const chain = (await Core.ledger()).chain;
    const v = r.verification;
    const rows = [
      ['live copies remaining', v.residual, v.residual === 0],
      ['retained records still present', `${v.retainedPresent}/${v.retained}`, v.retainedPresent === v.retained],
      ['suppression markers in sealed backups', v.suppressed, true],
      ['ledger chain', chain.ok ? 'valid' : 'broken', chain.ok],
    ];
    $('checks').innerHTML = rows.map(([k, val, ok]) => `<div class="ck"><span><span class="ok">${ok ? '[ ok ]' : '[ !! ]'}</span>${k}</span><b>${val}</b></div>`).join('');
    $('ledger').textContent = `LEDGER · entry ${r.ledger.seq} · ${r.ledger.hash}`;
    if ($('idxStatus')) $('idxStatus').textContent = 'erased';
    con(`erased · ${r.totals.destroyed} destroyed · 0 live copies left`);
    document.getElementById('receipt').scrollIntoView({ behavior: 'smooth' });
  } catch (e) { con('refused: ' + e.message); $('signLabel').textContent = e.message; }
}

function download() {
  const payload = { receipt: S.receipt, subject: S.hunt && S.hunt.identity, plan: S.plan && { hash: S.plan.hash, counts: S.plan.counts } };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `erasure-receipt-${S.receipt ? S.receipt.requestId : 'draft'}.json`;
  a.click();
}

$('btnRun').addEventListener('click', () => runHunt());
$('dockRun').addEventListener('click', () => runHunt());
const d2 = $('dockRun2'); if (d2) d2.addEventListener('click', () => { document.getElementById('top').scrollIntoView({ behavior: 'smooth' }); setTimeout(() => runHunt(), 500); });
$('operator').addEventListener('input', gateState);
$('btnSign').addEventListener('pointerdown', startHold);
$('btnSign').addEventListener('pointerup', endHold);
$('btnSign').addEventListener('pointerleave', endHold);
$('btnDownload').addEventListener('click', download);

boot().then(async () => {
  const stage = new URLSearchParams(location.search).get('stage');
  if (!stage) return;
  await runHunt(true);
  await Core.sleep(900);
  const go = (id) => {
    const only = new URLSearchParams(location.search).get('only') || id;
    document.querySelectorAll('section').forEach((s) => { if (s.id && s.id !== only) s.style.display = 'none'; });
    document.querySelector('footer').style.display = 'none';
    document.documentElement.classList.add('still');
    document.querySelectorAll('.rv').forEach((n) => n.classList.add('in'));
    document.querySelectorAll('[data-count]').forEach((n) => { n.textContent = Number(n.dataset.count).toLocaleString('en-IN'); });
    window.scrollTo(0, 0);
  };
  if (stage === 'hunt') return go('hunt');
  if (stage === 'classify') return go('classify');
  if (stage === 'ask') return go('classify');
  const ask = S.plan.items.find((i) => i.verdict === 'ASK');
  if (ask) { S.decisions[ask.ref] = 'RETAIN'; await buildPlan(); await Core.sleep(500); }
  if (stage === 'gate') { $('operator').value = 'Swayams Mohanty'; gateState(); return go('gate'); }
  $('operator').value = 'Swayams Mohanty'; gateState();
  await sign();
  await Core.sleep(1200);
  go('receipt');
});

async function recordRun() {
  const el = (id) => document.getElementById(id);
  const to = (id, block) => { const n = el(id); if (n) n.scrollIntoView({ behavior: 'smooth', block: block || 'start' }); };
  await Core.sleep(1500);
  await runHunt(true);
  to('hunt'); await Core.sleep(2500);
  to('classify'); await Core.sleep(2300);
  const ask = S.plan.items.find((i) => i.verdict === 'ASK');
  if (ask) { S.decisions[ask.ref] = 'RETAIN'; await buildPlan(); }
  await Core.sleep(400);
  to('gate'); await Core.sleep(700);
  to('btnSign', 'center'); await Core.sleep(900);
  $('operator').value = 'Swayams Mohanty'; gateState();
  await Core.sleep(800);
  const t0 = performance.now();
  await new Promise((res) => { (function tick() {
    const p = Math.min(1, (performance.now() - t0) / 1100);
    $('signFill').style.width = `${p * 100}%`;
    $('signLabel').textContent = p < 1 ? 'signing…' : 'signed';
    if (p < 1) requestAnimationFrame(tick); else res();
  })(); });
  await sign();
  await Core.sleep(1600);
  to('receipt'); await Core.sleep(2600);
  to('checks'); await Core.sleep(2000);
  window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  await Core.sleep(2600);
}

boot().then(() => { if (new URLSearchParams(location.search).get('rec')) recordRun(); });
