// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Lets Audre open without a connection. Private things are stored only for books a person chose to keep on this device:
 * nothing from the library is saved until then, and signing out deletes all of it. See src/offline.ts.
 */
const SHELL = 'audre-shell-1', BOOKS = 'audre-books-1', SLOW = 4000
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil((async () => { for (const n of await caches.keys()) if (n.startsWith('audre-') && n !== SHELL && n !== BOOKS) await caches.delete(n); await self.clients.claim() })()))

const find = async (name, url) => await caches.has(name) ? (await caches.open(name)).match(url, { ignoreVary: true }) : undefined
async function shell(request, key) {
  try { const r = await fetch(request); if (r.ok) await (await caches.open(SHELL)).put(key, r.clone()); return r } catch (e) { const kept = await find(SHELL, key); if (kept) return kept; throw e }
}
async function asset(request) {
  const kept = await find(SHELL, request.url); if (kept) return kept
  const r = await fetch(request); if (r.ok) { const c = await caches.open(SHELL); await c.put(request.url, r.clone()); const all = await c.keys(); for (const old of all.slice(0, Math.max(0, all.length - 60))) if (new URL(old.url).pathname.startsWith('/assets/')) await c.delete(old) } return r
}
async function book(request, key, refresh) {
  const kept = await find(BOOKS, key); if (!kept) return fetch(request)
  if (!navigator.onLine) return kept
  const late = new Promise(r => setTimeout(r, SLOW, null))
  try {
    const live = fetch(request), r = await Promise.race([live, late]); live.catch(() => {})
    if (!r || r.status >= 500) return kept
    // The stored copy follows changes, unless it was deleted in the meantime.
    if (refresh && r.ok && await find(BOOKS, key)) await (await caches.open(BOOKS)).put(key, r.clone())
    return r
  } catch { return kept }
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url); if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (e.request.mode === 'navigate') { if (url.pathname === '/') e.respondWith(shell(e.request, '/')); return }
  if (url.pathname.startsWith('/assets/')) { e.respondWith(asset(e.request)); return }
  if (url.pathname === '/icon.svg' || url.pathname === '/app.webmanifest') { e.respondWith(shell(e.request, url.pathname)); return }
  const [, at] = /^\/api\/v1\/(.+)$/.exec(url.pathname) ?? []; if (!at) return
  if (/^documents\/[^/]+\/sentences\/\d+\/audio$/.test(at)) { if (!url.searchParams.has('compact')) { url.searchParams.set('compact', '1'); e.respondWith(book(e.request, url.href, false)) } }
  else if (/^(status|settings|documents|documents\/[^/]+)$/.test(at)) e.respondWith(book(e.request, url.origin + url.pathname, true))
  else if (/^documents\/[^/]+\/(cover|assets\/[^/]+)$/.test(at)) e.respondWith(book(e.request, url.origin + url.pathname, false))
})
