// Entschlüsselt die Spieldateien beim Laden. Der Schlüssel liegt nach der Passworteingabe nur auf diesem Gerät.
const ORT = new URL('./', self.location).href, KOPF = 16, STUECK = 262144, LAGER = 'spiel-dateien', AKTE = 'spiel-stand', FREI = /^(sw\.js|schluessel\.json|liste|symbol-\d+\.png|app\.webmanifest|d\/.*)$/;
let schluessel = null, stand = null;
const db = () => new Promise((g, s) => { const o = indexedDB.open('spiel-tuer', 1); o.onupgradeneeded = () => o.result.createObjectStore('s'); o.onsuccess = () => g(o.result); o.onerror = () => s(o.error); });
const lies = async k => { const d = await db(); try { return await new Promise((g, s) => { const r = d.transaction('s').objectStore('s').get(k); r.onsuccess = () => g(r.result); r.onerror = () => s(r.error); }); } finally { d.close(); } };
const loesche = async k => { const d = await db(); try { await new Promise((g, s) => { const t = d.transaction('s', 'readwrite'); t.objectStore('s').delete(k); t.oncomplete = g; t.onerror = () => s(t.error); }); } finally { d.close(); } };
const meinSchluessel = async () => schluessel ||= await lies('k').catch(() => null);
self.addEventListener('install', e => e.waitUntil(self.skipWaiting()));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('message', e => { if (e.data === 'neuerSchluessel') { schluessel = null; stand = null; e.ports[0]?.postMessage(1); } });

// Aufbau einer Datei: 12 Byte Zählanfang, 1 Byte „gepackt“, 3 Byte leer, dann Stücke zu 256 KB mit je 16 Byte Prüfsumme
const zaehler = (n, i) => { const a = new Uint8Array(n), v = new DataView(a.buffer); v.setUint32(8, (v.getUint32(8) ^ i) >>> 0); return a; };
const zusatz = (name, i, ende) => new TextEncoder().encode(name + '|' + i + '|' + (ende ? 1 : 0));
function entschluessler(k, name) {
  let rest = new Uint8Array(0), kopf = null, i = 0; const hin = (a, b) => { const c = new Uint8Array(a.length + b.length); c.set(a); c.set(b, a.length); return c; }, voll = STUECK + 16;
  const eins = async (b, ende, c) => c.enqueue(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: zaehler(kopf, i), additionalData: zusatz(name, i++, ende) }, k, b)));
  let teile = [], da = 0; const raus = () => { let a = new Uint8Array(da), o = 0; for (const t of teile) { a.set(t, o); o += t.length; } teile = []; da = 0; return a; };
  return new TransformStream({
    async transform(b, c) { teile.push(b); da += b.length; if (!kopf) { if (da < KOPF) return; const a = raus(); kopf = a.slice(0, 12); teile = [a.subarray(KOPF)]; da = a.length - KOPF; } if (da <= voll) return; let a = raus(); while (a.length > voll) { await eins(a.subarray(0, voll), false, c); a = a.subarray(voll); } teile = [a]; da = a.length; },
    async flush(c) { await eins(raus(), true, c); }
  });
}
const klar = (strom, k, name, gepackt) => { const s = strom.pipeThrough(entschluessler(k, name)); return gepackt ? s.pipeThrough(new DecompressionStream('gzip')) : s; };

// Nur wenn die Seite selbst eine andere Kennung nennt, wurde das Passwort geändert. Eine Anmeldeseite im Hotel-WLAN darf den Schlüssel nicht löschen.
const geaendert = async () => { try { const j = await (await fetch(ORT + 'schluessel.json', { cache: 'no-store' })).json(); return !!j.kennung && j.kennung !== await lies('id'); } catch (e) { return false; } };
async function liste(frisch) {
  const k = await meinSchluessel(); if (!k) return null; const A = await caches.open(AKTE);
  const oeffne = async r => JSON.parse(await new Response(klar(r.body, k, 'liste', true)).text());
  if (frisch) {
    let r = null; const ab = new AbortController(), u = setTimeout(() => ab.abort(), 8000); try { r = await fetch(ORT + 'liste', { cache: 'no-store', signal: ab.signal }); if (r.ok) r = new Response(await r.arrayBuffer()); else r = null; } catch (e) { r = null; } finally { clearTimeout(u); }
    if (r) { const kopie = r.clone(); try { stand = await oeffne(r); } catch (e) { if (await geaendert()) { schluessel = stand = null; await loesche('k').catch(() => { }); return null; } return liste(false); } try { await A.put(ORT + 'liste', kopie); } catch (e) { } return stand; }
  }
  if (stand) return stand; const r = await A.match(ORT + 'liste'); if (!r) return frisch ? null : liste(true); try { return stand = await oeffne(r); } catch (e) { return null; }
}
// Dateien älterer Fassungen fliegen aus dem Gerätespeicher, die der letzten bleiben für noch offene Fenster
async function raeume(L) { const c = await caches.open(LAGER), gut = new Set([...Object.values(L.f).map(q => q[0]), ...(L.alt || [])]); for (const r of await c.keys()) if (!gut.has(r.url.split('/').pop())) await c.delete(r); }

async function datei(pfad, ereignis) {
  const L = await liste(false), k = await meinSchluessel(); if (!L || !k) return null; const q = L.f[pfad]; if (!q) return new Response('Nicht gefunden: ' + pfad, { status: 404 });
  const [name, art, gepackt] = q, url = ORT + 'd/' + name, c = await caches.open(LAGER).catch(() => null); let r = await c?.match(url).catch(() => null);
  if (!r) { r = await fetch(url, { cache: 'no-store', signal: ereignis.request.signal }); if (!r.ok) return new Response('Antwort ' + r.status, { status: r.status }); if (c) { const kopie = r.clone(); ereignis.waitUntil(c.put(url, kopie).catch(() => { })); } }
  return new Response(klar(r.body, k, name, gepackt), { headers: { 'content-type': art, 'cache-control': 'no-store' } });
}
async function start(e) { const L = await liste(true); if (!L) return fetch(ORT + 'index.html', { cache: 'no-store' }); e.waitUntil(raeume(L).catch(() => { })); return await datei('index.html', e) || fetch(ORT + 'index.html', { cache: 'no-store' }); }
self.addEventListener('fetch', e => {
  const u = e.request.url; if (e.request.method !== 'GET' || !u.startsWith(ORT)) return; const pfad = decodeURIComponent(u.slice(ORT.length).split(/[?#]/)[0]);
  if (FREI.test(pfad)) return; if (e.request.mode === 'navigate') { if (pfad === '' || pfad === 'index.html') e.respondWith(start(e)); return; }
  e.respondWith(datei(pfad, e).then(r => r || new Response('Kein Schlüssel', { status: 403 })));
});
