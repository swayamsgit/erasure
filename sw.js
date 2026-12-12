/* Erasure · offline shell for the subject-facing receipt.
   Precache the receipt, the verifier, the ledger and the run facts, so a subject on a
   weak or dead connection can still open their own receipt and re-run the checks in
   the browser. Nothing here touches the run, the ledger or its numbers: every file is
   served exactly as published, and the cache is refreshed from the network when it can be. */
const CACHE = 'erasure-v1';
const ASSETS = [
  './',
  './index.html',
  './v3/report.html',
  './v3/verify.html',
  './v3/ledger.json',
  './v3/run-facts.json',
  './v3/receipt-sample.json',
  './v3/resurrection.json'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // fonts and anything else stay on the network
  e.respondWith((async () => {
    const cached = await caches.match(req, { ignoreSearch: true });
    const fromNet = fetch(req).then((res) => {
      if (res && res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
      return res;
    }).catch(() => null);
    if (cached) { fromNet; return cached; }
    const res = await fromNet;
    if (res) return res;
    if (req.mode === 'navigate') {
      const shell = await caches.match('./v3/report.html', { ignoreSearch: true });
      if (shell) return shell;
    }
    return new Response('offline and not cached', { status: 503, headers: { 'content-type': 'text/plain' } });
  })());
});
