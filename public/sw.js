/* osu!next service worker (#159). Hand-written, no dependencies; registered only in production builds (src/platform/serviceWorker.ts).
 *
 * Scope: the directory this file is served from, i.e. Vite's `base` (`/` for the root build, `/osu-next/` for the GitHub Pages build).
 * All paths below are derived from `registration.scope`, so the same file works under either base.
 *
 * Caching rules:
 *   - Hashed build assets (`<scope>assets/...`, file names carry a content hash): cache-first. A new build has new names, so a cached
 *     entry is never stale; the asset cache is trimmed to the newest ASSET_CACHE_LIMIT entries.
 *   - Page navigations: network-first with a timeout; the last good copy is served when offline or when the network is too slow.
 *     The app shell is kept under the scope URL, and only a navigation to the scope URL itself (or `<scope>index.html`) whose
 *     response is HTML may write that entry. Any other navigation inside the scope (the LICENSE and third-party notice files are
 *     plain text served from the site root) is cached under its own URL and never falls back to the app shell, so opening one of
 *     those files can no longer replace the cached index.html with plain text.
 *   - Other same-origin GETs under the scope (icons, manifest, ...): network-first, cache as fallback.
 *   - Never touched (left to the browser, never cached): non-GET requests, cross-origin requests (beatmap mirrors, osu! covers and previews,
 *     avatars), anything under `<scope>api/` or `/api/` (the optional login proxy and its status probe), and range requests (media).
 *
 * Updates: HTML is always fetched from the network first, so when online the next page load runs the newly deployed build.
 * When this file itself changes, the new worker calls `skipWaiting()` and `clients.claim()`, so it takes over on the next load
 * without waiting for every tab to close. Old caches with a different version name are deleted on activation.
 */

// v2: v1 could hold a plain-text file under the app shell key; bumping the version drops those caches on activation.
const VERSION = 'v2'
const ASSET_CACHE = `suwebo-assets-${VERSION}`
const PAGE_CACHE = `suwebo-pages-${VERSION}`
const ASSET_CACHE_LIMIT = 400
const NAVIGATION_TIMEOUT_MS = 4000

const scopePath = new URL(self.registration.scope).pathname

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([ASSET_CACHE, PAGE_CACHE])
      for (const key of await caches.keys()) {
        if (key.startsWith('suwebo-') && !keep.has(key)) await caches.delete(key)
      }
      await self.clients.claim()
    })(),
  )
})

function isApi(url) {
  return url.pathname.startsWith(scopePath + 'api/') || url.pathname.startsWith('/api/')
}

function isHashedAsset(url) {
  return url.pathname.startsWith(scopePath + 'assets/')
}

function cacheable(response) {
  // Redirected responses must not be replayed for navigations (the browser rejects them), so they are never stored.
  return response && response.ok && response.type === 'basic' && !response.redirected
}

function isHtml(response) {
  return (response.headers.get('content-type') || '').toLowerCase().includes('text/html')
}

/** A navigation to the app shell itself: the scope URL or `<scope>index.html` (any query string). */
function isAppShell(url) {
  return url.pathname === scopePath || url.pathname === scopePath + 'index.html'
}

async function trim(cache) {
  const keys = await cache.keys()
  for (let i = 0; i < keys.length - ASSET_CACHE_LIMIT; i++) await cache.delete(keys[i])
}

async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE)
  const hit = await cache.match(request)
  if (hit) return hit
  const response = await fetch(request)
  if (cacheable(response)) {
    await cache.put(request, response.clone())
    await trim(cache)
  }
  return response
}

/**
 * `key`: the cache key (defaults to the request). `accept`: an extra check a response must pass before it is stored,
 * and that a cached copy must pass before it is served (so an entry written by an older worker that fails it is ignored).
 */
async function networkFirst(request, cacheName, { key, timeoutMs, accept } = {}) {
  const cache = await caches.open(cacheName)
  const storeKey = key ?? request
  const usable = (response) => response && (accept === undefined || accept(response))
  const network = fetch(request).then(async (response) => {
    if (cacheable(response) && usable(response)) await cache.put(storeKey, response.clone())
    return response
  })
  const cached = async () => {
    const hit = await cache.match(storeKey)
    return usable(hit) ? hit : undefined
  }
  if (timeoutMs === undefined) {
    try {
      return await network
    } catch (err) {
      const hit = await cached()
      if (hit) return hit
      throw err
    }
  }
  // Navigations: if the network has not answered within the timeout and a copy is cached, serve the copy (the fetch keeps going and refreshes it).
  let timer
  const slow = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs)
  })
  try {
    const first = await Promise.race([network, slow])
    if (first) return first
    const hit = await cached()
    return hit ?? (await network)
  } catch (err) {
    const hit = await cached()
    if (hit) return hit
    throw err
  } finally {
    clearTimeout(timer)
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (!url.pathname.startsWith(scopePath)) return
  if (isApi(url)) return
  if (request.headers.has('range')) return
  if (request.mode === 'navigate') {
    // The app shell is kept under the scope URL and only HTML may go there; any other page (LICENSE, notices) is cached under its own URL.
    const options = isAppShell(url) ? { key: scopePath, timeoutMs: NAVIGATION_TIMEOUT_MS, accept: isHtml } : { timeoutMs: NAVIGATION_TIMEOUT_MS }
    event.respondWith(networkFirst(request, PAGE_CACHE, options))
    return
  }
  if (isHashedAsset(url)) {
    event.respondWith(cacheFirst(request))
    return
  }
  event.respondWith(networkFirst(request, PAGE_CACHE))
})
