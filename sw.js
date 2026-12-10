/* Service Worker do Alpha Team — "Rede primeiro".
   - Arquivos do próprio site (HTML, JS, CSS, manifest, ícones): tenta a internet; se der certo, guarda a cópia nova no cache e entrega;
     se a rede falhar (offline), entrega a cópia guardada.
   - Bibliotecas de CDN com versão fixa (Chart.js, Firebase, fontes): cache primeiro, para abrir rápido e funcionar offline.
   - Planilha do Google (CSV), Firestore e Analytics: NUNCA passam por aqui, sempre vão direto para a internet.
   - Não existe número de versão para trocar: o cache tem nome fixo e é sempre sobrescrito pela rede.
   - Quando o index.html muda no servidor, o SW avisa as páginas abertas e elas recarregam sozinhas. */
const CACHE = "alpha-cache";
const PRECACHE = ["./", "index.html", "manifest.json", "icon-192.png", "icon-512.png"];
const CDN = ["cdnjs.cloudflare.com", "cdn.jsdelivr.net", "www.gstatic.com", "fonts.googleapis.com", "fonts.gstatic.com"];
const ESPERA_REDE_MS = 6000;       /* conexão "pendurada": depois disso usa a cópia guardada, se houver */

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE.map(u => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

async function hash(resp) {
  const b = await resp.clone().arrayBuffer();
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", b))).map(x => x.toString(16).padStart(2, "0")).join("");
}
async function avisar(msg) { for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage(msg); }

/* rede primeiro; cache só se a rede falhar */
async function redePrimeiro(req) {
  const cache = await caches.open(CACHE);
  const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), ESPERA_REDE_MS);
  try {
    const r = await fetch(req, { cache: "no-cache", signal: ctrl.signal });      /* "no-cache" = sempre confere com o servidor (não usa a cópia antiga do navegador) */
    clearTimeout(t);
    if (r && r.ok) { cache.put(req, r.clone()); return r; }
    const guardado = await cache.match(req, { ignoreSearch: true });
    return guardado || r;                                                          /* erro do servidor (404/500): prefere a cópia boa, se existir */
  } catch (_) {
    clearTimeout(t);
    const guardado = await cache.match(req, { ignoreSearch: true }) || (req.mode === "navigate" ? await cache.match("index.html") : null);
    return guardado || new Response("Sem conexão", { status: 503, statusText: "Offline", headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
/* CDN versionada: cache primeiro, rede se não tiver */
async function cachePrimeiro(req) {
  const cache = await caches.open(CACHE), g = await cache.match(req);
  if (g) return g;
  const r = await fetch(req); if (r && (r.ok || r.type === "opaque")) cache.put(req, r.clone()); return r;
}

self.addEventListener("fetch", e => {
  const req = e.request; if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) return e.respondWith(redePrimeiro(req));
  if (CDN.includes(url.hostname)) return e.respondWith(cachePrimeiro(req));
  /* resto (planilha, Firestore, Analytics): direto na rede */
});

/* a página pede "tem versão nova?": compara o index.html do servidor com o guardado; se mudou, guarda e manda recarregar */
self.addEventListener("message", e => {
  if (!e.data || e.data.tipo !== "verificar") return;
  e.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE), novo = await fetch("index.html", { cache: "no-cache" });
      if (!novo.ok) return;
      const velho = await cache.match("index.html");
      const mudou = velho ? (await hash(velho)) !== (await hash(novo)) : false;
      await cache.put("index.html", novo.clone());
      if (mudou) await avisar({ tipo: "nova-versao" });
    } catch (_) { /* sem internet: nada a fazer */ }
  })());
});
