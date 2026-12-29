const CACHE_VERSION = 'remito-v44';
const PRECACHE = ['./', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_VERSION).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req)
      .then((resp) => {
        const copia = resp.clone();
        caches.open(CACHE_VERSION).then((c) => c.put(req, copia));
        return resp;
      })
      .catch(() => caches.match(req).then((r) => r || caches.match('./')))
  );
});

function kv(modo, fn) {
  return new Promise((ok, mal) => {
    const r = indexedDB.open('powell_remito', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = () => mal(r.error);
    r.onsuccess = () => {
      const t = r.result.transaction('kv', modo);
      const q = fn(t.objectStore('kv'));
      t.oncomplete = () => { r.result.close(); ok(q.result); };
      t.onerror = () => { r.result.close(); mal(t.error); };
    };
  });
}

async function subirRemitos() {
  const cola = await kv('readonly', (s) => s.get('cola_sync'));
  if (!cola || !cola.token || !cola.items) return;
  const hechos = (await kv('readonly', (s) => s.get('sync_hechos'))) || {};
  for (const item of cola.items) {
    if (hechos[item.syncId]) continue;
    const envio = Object.assign({}, item, { token: cola.token });
    if (envio.pdfIDB) envio.pdfBase64 = (await kv('readonly', (s) => s.get('pdf_' + item.syncId))) || '';
    delete envio.pdfIDB;
    const corte = new AbortController();
    const t = setTimeout(() => corte.abort(), 150000);
    let res;
    try {
      const resp = await fetch(cola.url, { method: 'POST', redirect: 'follow', body: JSON.stringify(envio), signal: corte.signal });
      res = await resp.json();
    } finally { clearTimeout(t); }
    if (!res || !res.ok) return;
    hechos[item.syncId] = { ok: true, remitoNro: res.remitoNro, proximoNro: res.proximoNro, nroPapel: res.nroPapel, dup: res.dup };
    await kv('readwrite', (s) => s.put(hechos, 'sync_hechos'));
  }
}

self.addEventListener('sync', (e) => {
  if (e.tag !== 'remitos') return;
  const corte = new AbortController();
  const t = setTimeout(() => corte.abort(), 20000);
  e.waitUntil(
    self.navigator.locks.request('powell-sync', { signal: corte.signal }, () => { clearTimeout(t); return subirRemitos(); })
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((cs) => cs.forEach((c) => c.postMessage('remitos-subidos')))
  );
});
