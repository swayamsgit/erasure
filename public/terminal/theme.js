'use strict';
const $ = (id) => document.getElementById(id);
const S = { hunt: null, plan: null, decisions: {}, receipt: null };
const esc = Core.esc, fmt = Core.fmt;
function view(n) { ['intake', 'hunt', 'gate', 'receipt'].forEach((v) => $(`v-${v}`).classList.toggle('hidden', v !== n)); }

async function startHunt(fast) {
  $('btnHunt').disabled = true;
  try {
    const h = await Core.hunt(Core.DEFAULT_SUBJECT);
    S.hunt = h; S.decisions = {};
    $('hHead').textContent = `hunt · ${h.requestId}`;
    $('hName').textContent = h.identity.fullName;
    $('barRight').textContent = `${h.requestId} · hunting`;
    view('hunt');
    $('hTrace').innerHTML = `<div class="prompt">$ <span class="cmd">erasure hunt</span> <span class="dim">--name "${esc(h.identity.fullName)}"</span></div>` +
      h.systems.map((s) => `<div class="out">  <span class="ok">[ok]</span> ${esc(s.id).padEnd(10)} ${String(s.found).padStart(4)} records   <span class="dim">${String(s.rejected).padStart(2)} rejected (name only)</span>   ${String(s.ms).padStart(3)}ms</div>`).join('');
    await renderFeed(h, fast);
    $('btnPlan').disabled = false;
    $('barRight').textContent = `${h.requestId} · awaiting signature`;
  } catch (e) { $('hTrace').textContent = `error: ${e.message}`; }
  finally { $('btnHunt').disabled = false; }
}

async function renderFeed(h, fast) {
  const feed = $('hFeed');
  let html = `<div class="out dim">  matched on email, phone or customer key. name-only candidates dropped.</div>`;
  for (const sys of h.systems) {
    const recs = h.records.filter((r) => r.system === sys.id).slice(0, fast ? 6 : 14);
    html += `<div class="out" style="margin-top:8px">  <span class="dim">${esc(sys.name)}</span></div>`;
    for (const r of recs) {
      html += `<div class="rec"><span class="v ${r.verdict}">${r.verdict.toLowerCase()}</span><span class="tb">${esc(r.table)}</span><span class="sm">${esc(r.summary)}</span></div>`;
      if (!fast) await Core.sleep(10);
    }
    if (h.records.filter((r) => r.system === sys.id).length > recs.length) {
      html += `<div class="out dim">    + ${h.records.filter((r) => r.system === sys.id).length - recs.length} more</div>`;
    }
    feed.innerHTML = html;
  }
  const c = h.counts, total = h.records.length;
  const width = 54;
  const segs = [['DESTROY', c.DESTROY, 'd'], ['PSEUDONYMIZE', c.PSEUDONYMIZE, 'p'], ['RETAIN', c.RETAIN, 'r'], ['SUPPRESS', c.SUPPRESS, 's'], ['ASK', c.ASK, 'a']];
  let bar = '';
  for (const [k, n, cls] of segs) {
    if (!n) continue;
    bar += `<span class="${cls === 'd' ? 'd' : cls === 'a' ? 'warn' : 'dim'}">${'#'.repeat(Math.max(1, Math.round((n / total) * width)))}</span>`;
  }
  $('hMeter').innerHTML = `<div>  [${bar}] ${fmt(total)} records</div><div class="dim">  destroy ${c.DESTROY} · pseudonymise ${c.PSEUDONYMIZE} · retain ${c.RETAIN} · suppress ${c.SUPPRESS} · ask ${c.ASK}</div>`;
  $('hNote').textContent = `${fmt(h.scanned)} rows scanned in ${h.systems.reduce((a, s) => a + s.ms, 0)}ms`;
}

async function buildPlan() {
  try {
    const p = await Core.plan(S.hunt.requestId, S.decisions);
    S.plan = p;
    $('gHead').textContent = `plan · ${p.requestId}`;
    $('gTitle').textContent = `${fmt(p.counts.DESTROY)} records to destroy`;
    $('gSum').innerHTML = `<span class="dim">${fmt(p.counts.PSEUDONYMIZE)} pseudonymise · ${fmt(p.counts.RETAIN)} retain under obligation · ${fmt(p.counts.SUPPRESS)} suppress in sealed backups · ${p.unresolved} open decision(s)</span>`;
    $('gHash').textContent = p.hash.slice(0, 32) + '…';
    const order = ['ASK', 'DESTROY', 'PSEUDONYMIZE', 'RETAIN', 'SUPPRESS'];
    $('gList').innerHTML = order.map((v) => {
      const items = p.items.filter((i) => i.verdict === v);
      if (!items.length) return '';
      const head = `<div class="out" style="margin-top:10px"><span class="${v === 'DESTROY' ? 'bad' : v === 'ASK' ? 'warn' : 'ok'}">${v.toLowerCase()}</span> <span class="dim">${items.length} · ${esc(items[0].ruleId)} · ${esc(items[0].basis.slice(0, 92))}</span></div>`;
      const rows = items.slice(0, 18).map((i) => {
        const ask = v === 'ASK' ? ` <span class="ask"><button data-ref="${esc(i.ref)}" data-v="DESTROY" class="${S.decisions[i.ref] === 'DESTROY' ? 'sel' : ''}">destroy</button><button data-ref="${esc(i.ref)}" data-v="RETAIN" class="${S.decisions[i.ref] === 'RETAIN' ? 'sel' : ''}">retain</button></span>` : '';
        return `<div class="rec"><span class="tb">${esc(i.system)}</span><span class="tb">${esc(i.table)}</span><span class="sm">${esc(i.summary)}${ask}</span></div>`;
      }).join('');
      const more = items.length > 18 ? `<div class="out dim">    + ${items.length - 18} more</div>` : '';
      return head + rows + more;
    }).join('');
    document.querySelectorAll('[data-ref]').forEach((b) => b.addEventListener('click', async () => { S.decisions[b.dataset.ref] = b.dataset.v; await buildPlan(); }));
    view('gate');
    gateState();
  } catch (e) { alert(e.message); }
}

function gateState() {
  const op = ($('operator').value || '').trim();
  const cf = ($('confirm').value || '').trim().toUpperCase();
  $('btnSign').disabled = !(S.plan && S.plan.unresolved === 0 && op.length >= 3 && cf === 'DESTROY');
}

async function sign() {
  $('gErr').textContent = '';
  try {
    $('gErr').textContent = 'minting approval…';
    const approval = await Core.approve(S.plan, ($('operator').value || '').trim());
    $('gErr').textContent = 'approval minted · executing';
    const receipt = await Core.execute(S.plan, approval, ($('operator').value || '').trim());
    S.receipt = receipt;
    renderReceipt(receipt);
    $('barRight').textContent = `${receipt.requestId} · erased`;
  } catch (e) { $('gErr').textContent = e.message; }
}

async function renderReceipt(r) {
  view('receipt');
  $('rHead').textContent = `receipt · ${r.requestId}`;
  $('rBody').innerHTML = `<div class="box">
    <div class="kv"><span>operator</span><b>${esc(r.operator)}</b></div>
    <div class="kv"><span>executed</span><b>${new Date(r.executedAt).toLocaleString('en-IN')}</b></div>
    <div class="kv"><span>records destroyed</span><b>${fmt(r.totals.destroyed)}</b></div>
    <div class="kv"><span>identifiers replaced</span><b>${fmt(r.totals.pseudonymized)}</b></div>
    <div class="kv"><span>retained under obligation</span><b>${fmt(r.totals.retained)}</b></div>
    <div class="kv"><span>backups suppressed</span><b>${fmt(r.totals.suppressed)}</b></div>
    <div class="hr"></div>
    ${Object.entries(r.systems).map(([k, c]) => `<div class="kv"><span>${k}</span><b>${c.destroyed} destroyed · ${c.pseudonymized} pseudo · ${c.retained} kept · ${c.suppressed} suppressed</b></div>`).join('')}
    <div class="hr"></div>
    <div class="kv"><span>plan hash</span><b>${esc(r.planHash.slice(0, 44))}…</b></div>
    <div class="kv"><span>ledger</span><b>${r.ledger ? r.ledger.seq + ' · ' + r.ledger.hash.slice(0, 32) + '…' : '—'}</b></div>
  </div>`;
  let chain = { ok: false, count: 0 };
  try { chain = (await Core.ledger()).chain; } catch {}
  const v = r.verification;
  $('rChecks').innerHTML = `<div class="out" style="margin-top:12px">$ <span class="cmd">erasure verify --request ${esc(r.requestId)}</span></div>` + [
    ['live copies remaining', v.residual, v.residual === 0, 're-hunt with the same identifiers'],
    ['retained records present', `${v.retainedPresent}/${v.retained}`, v.retainedPresent === v.retained, 'checked row by row'],
    ['suppression markers', v.suppressed, true, 'restores re-apply the erasure'],
    ['ledger chain', chain.ok ? 'valid' : 'broken', chain.ok, `${chain.count} entries, hash linked`],
  ].map(([k, val, ok, note]) => `<div class="out">  <span class="${ok ? 'ok' : 'bad'}">[${ok ? 'ok' : '!!'}]</span> ${k.padEnd(26)} ${String(val).padStart(8)}   <span class="dim">${note}</span></div>`).join('');
}

$('btnHunt').addEventListener('click', () => startHunt(false));
$('btnPlan').addEventListener('click', buildPlan);
$('operator').addEventListener('input', gateState);
$('confirm').addEventListener('input', gateState);
$('btnSign').addEventListener('click', sign);
$('btnAgain').addEventListener('click', async () => { await Core.reset(); location.reload(); });
$('btnRestore').addEventListener('click', async () => { const r = await Core.restorePreview(); $('restoreNote').textContent = `${r.markers.length} markers on file`; });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (!$('v-intake').classList.contains('hidden')) startHunt(false);
  else if (!$('v-hunt').classList.contains('hidden')) buildPlan();
  else if (!$('v-gate').classList.contains('hidden') && !$('btnSign').disabled) sign();
});

(async () => {
  const stage = Core.stageParam();
  if (!stage) return;
  await startHunt(true);
  if (stage === 'hunt') return;
  await buildPlan();
  if (stage === 'gate') {
    for (const i of S.plan.items.filter((x) => x.verdict === 'ASK')) S.decisions[i.ref] = 'DESTROY';
    if (Object.keys(S.decisions).length) await buildPlan();
    $('operator').value = 'Swayams Mohanty'; $('confirm').value = 'DESTROY'; gateState();
    return;
  }
  for (const i of S.plan.items.filter((x) => x.verdict === 'ASK')) S.decisions[i.ref] = 'DESTROY';
  if (Object.keys(S.decisions).length) await buildPlan();
  $('operator').value = 'Swayams Mohanty'; $('confirm').value = 'DESTROY'; gateState();
  await sign();
})();
