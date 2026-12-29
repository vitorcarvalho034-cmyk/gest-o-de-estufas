// Flores da Terra — shell essencial separado dos recursos opcionais.
const CACHE_NAME = 'flores-da-terra-shell-v3';
const CACHE_PREFIX = 'flores-da-terra-shell-';
const OPTIONAL_ASSETS = ['/area5-mapa-referencia.webp'];

function htmlValido(response) {
  if (!response || !response.ok || response.type === 'opaque') return false;
  if (!/\btext\/html\b/i.test(response.headers.get('content-type') || '')) return false;
  if (response.url && new URL(response.url).origin !== self.location.origin) return false;
  return true;
}

async function instalarShell() {
  const response = await fetch('/', { cache: 'no-store' });
  if (!htmlValido(response)) throw new Error('Shell essencial indisponível ou inválido.');
  const html = await response.clone().text();
  const essenciais = new Set();
  for (const tag of html.match(/<(?:script|link)\b[^>]*>/gi) || []) {
    if (/^<link/i.test(tag) && !/\brel\s*=\s*["'](?:stylesheet|modulepreload)["']/i.test(tag)) continue;
    const caminho = tag.match(/\b(?:src|href)\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!caminho) continue;
    const url = new URL(caminho, self.location.origin);
    if (url.origin === self.location.origin && url.pathname.startsWith('/assets/')) essenciais.add(url.href);
  }
  const cache = await caches.open(CACHE_NAME);
  for (const asset of essenciais) {
    const recurso = await fetch(asset, { cache: 'no-store' });
    if (!recurso.ok || recurso.type === 'opaque' || (recurso.url && new URL(recurso.url).origin !== self.location.origin)) {
      throw new Error('Arquivo essencial do aplicativo indisponível. A versão anterior será mantida.');
    }
    await cache.put(asset, recurso.clone());
  }
  // Só substituir o HTML depois de salvar os arquivos que ele precisa para abrir.
  await cache.put('/', response.clone());
  // Imagem de referência é opcional: sua falha não invalida o HTML salvo.
  await Promise.all(OPTIONAL_ASSETS.map(async (asset) => {
    try {
      const opcional = await fetch(asset);
      if (opcional.ok && opcional.type !== 'opaque'
        && (!opcional.url || new URL(opcional.url).origin === self.location.origin)) {
        await cache.put(asset, opcional.clone());
      }
    } catch (_) {}
  }));
  await self.skipWaiting();
}

self.addEventListener('install', (event) => {
  // A rejeição impede a instalação: nunca substituir o worker com shell falho.
  event.waitUntil(instalarShell());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (!htmlValido(await cache.match('/'))) return;
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Antes de qualquer branch: Supabase e todos os domínios externos ficam intactos.
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate' || url.pathname === '/index.html') {
    const rede = fetch(request, { cache: 'no-store' });
    // waitUntil é registrado durante o evento; falhas de cache não afetam a rede.
    event.waitUntil(rede.then(async (response) => {
      if (htmlValido(response)) {
        const copy = response.clone();
        const cache = await caches.open(CACHE_NAME);
        await cache.put('/', copy);
      }
    }).catch(() => undefined));
    event.respondWith(rede.then(async (response) => {
      if (htmlValido(response)) return response;
      const cache = await caches.open(CACHE_NAME);
      const fallback = await cache.match('/');
      return htmlValido(fallback) ? fallback : response;
    }).catch(async () => {
      const cache = await caches.open(CACHE_NAME);
      const fallback = await cache.match('/');
      if (htmlValido(fallback)) return fallback;
      return new Response('Aplicativo indisponível offline. Conecte-se para carregar o shell.', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }));
    return;
  }

  const estatico = url.pathname.startsWith('/assets/')
    || ['script', 'style', 'font', 'image'].includes(request.destination);
  if (!estatico) return;
  const resposta = (async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached?.ok) return cached;
    const response = await fetch(request);
    if (response.ok && response.type !== 'opaque'
      && (!response.url || new URL(response.url).origin === self.location.origin)) {
      try { await cache.put(request, response.clone()); } catch (_) {}
    }
    return response;
  })();
  event.respondWith(resposta);
});
