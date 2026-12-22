// Service worker do Diário de Cargas.
// App 100% local (Tailwind e Chart.js empacotados em /vendor) — funciona offline na academia.
// Estratégia:
//  - página e código: rede primeiro (sempre a versão nova quando há sinal), cache como reserva offline;
//  - imagens e fontes: cache primeiro, num cache próprio (MIDIA) que a troca de versão não apaga.
// Só o essencial para abrir offline é pré-baixado (página, código, estilos, ícones); as imagens
// entram no cache quando são vistas. Incremente VERSION ao atualizar app/ativos: renova o cache
// do app e confere quais imagens mudaram.
const VERSION = 'v78';
const CACHE = 'berzerker-' + VERSION;
const MIDIA = 'berzerker-midia';
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './vendor/tailwind.css',
  './vendor/chart.umd.js',
  './js/actions.js',
  './js/storage.js',
  './js/catalogo.js',
  './js/gamificacao.js',
  './js/assistente.js',
  './js/planilha_data.js',
  './js/historico.js',
  './js/busca.js',
  './js/custom_exercises.js',
  './js/datas.js',
  './js/perfil_exercicios.js',
  './js/corridas.js',
  './js/cartoes.js',
  './js/calculadoras.js',
  './js/backup.js',
  './js/persistencia.js',
  './js/sessao.js',
  './js/config.js',
  './js/boss.js',
  './js/registro.js',
  './js/app.js',
  './images/bosses/reserva/index.json'
];
const EXTERNAL = [
  'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;600;700;900&family=Oswald:wght@500;600;700&family=Teko:wght@500;600;700&display=swap'
];

const ehMidia = url => /\.(webp|png|jpe?g|gif|svg|ico|woff2?)$/i.test(new URL(url, location.href).pathname);
const doCore = url => CORE.some(p => new URL(p, location.href).href === new URL(url, location.href).href);

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(CORE);
    await Promise.allSettled(EXTERNAL.map(async u => {
      const rq = new Request(u, { mode: 'no-cors' });
      await c.put(rq, await fetch(rq));
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const midia = await caches.open(MIDIA);
    const antigos = (await caches.keys()).filter(k => k !== CACHE && k !== MIDIA);
    // Versões anteriores guardavam as imagens junto do app: elas passam para o cache de mídia antes da limpeza.
    for (const k of antigos.filter(n => n.startsWith('berzerker-'))) {
      try { await copiarMidia(await caches.open(k), midia); }
      catch (_) { /* a imagem é baixada de novo quando for vista */ }
    }
    try { await descartarImagensAlteradas(midia); } catch (_) { /* sem a lista: mantém tudo */ }
    for (const k of antigos) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function copiarMidia(origem, destino) {
  for (const req of await origem.keys()) {
    if (!ehMidia(req.url) || doCore(req.url) || await destino.match(req, { ignoreVary: true })) continue;
    const res = await origem.match(req);
    if (res && res.ok) await destino.put(req, res);
  }
}

// Como o cache de imagens não é apagado, a publicação gera imagens.json (arquivo → começo do SHA-1,
// ver scripts/build-site.sh) e aqui saem somente as imagens que mudaram ou foram removidas.
async function descartarImagensAlteradas(midia) {
  const lista = await fetch('./imagens.json', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  if (!lista) return;
  const base = new URL('./', location.href).href;
  for (const req of await midia.keys()) {
    if (!req.url.startsWith(base + 'images/')) continue;
    const esperado = lista[req.url.slice(base.length)];
    if (esperado) {
      const dados = await (await midia.match(req)).arrayBuffer();
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', dados)), b => b.toString(16).padStart(2, '0')).join('');
      if (hash.startsWith(esperado)) continue;
    }
    await midia.delete(req);
  }
}

async function redePrimeiro(req) {
  const c = await caches.open(CACHE);
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3000);
    const res = await fetch(req, { signal: ctrl.signal });
    clearTimeout(t);
    if (res.ok) c.put(req, res.clone());
    return res;
  } catch (_) {
    return (await c.match(req, { ignoreSearch: true }))
      || (req.mode === 'navigate' ? await c.match('./index.html') : Response.error());
  }
}

async function cachePrimeiro(req) {
  const midia = await caches.open(MIDIA);
  const c = await caches.open(CACHE);                       // ícones ficam no CORE
  const salvo = (await midia.match(req, { ignoreVary: true })) || (await c.match(req));
  if (salvo) return salvo;
  try {
    // 'no-cache' confere com o servidor, para não guardar uma cópia velha do cache HTTP.
    const res = await (new URL(req.url).origin === location.origin ? fetch(req, { cache: 'no-cache' }) : fetch(req));
    // Permanente só imagem/fonte com resposta legível; o resto (inclusive resposta opaca) fica no cache da versão.
    if (res.ok && ehMidia(req.url)) midia.put(req, res.clone()).catch(() => {});
    else if (res.ok || res.type === 'opaque') c.put(req, res.clone()).catch(() => {});
    return res;
  } catch (_) { return Response.error(); }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const doApp = new URL(req.url).origin === location.origin;
  e.respondWith(doApp && !ehMidia(req.url) ? redePrimeiro(req) : cachePrimeiro(req));
});

// 1ª visita: o que a página carregou antes de o service worker assumir é guardado agora.
self.addEventListener('message', e => {
  const urls = e.data && e.data.guardar;
  if (!Array.isArray(urls)) return;
  e.waitUntil(Promise.allSettled(urls.filter(u => ehMidia(u) && !doCore(u))
    .map(u => cachePrimeiro(new Request(u, { mode: 'cors', credentials: 'omit' })))));
});
