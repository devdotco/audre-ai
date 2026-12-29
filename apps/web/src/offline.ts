// SPDX-License-Identifier: AGPL-3.0-only
/** Books kept on this device, for listening without a connection. Only what a person asks for is stored, and signing out deletes it. */
import { api, ApiError, type AudreDocument, type Settings } from './api.ts'

const BOOKS = 'audre-books-1', LIST = 'audre.kept', PLACES = 'audre.places', WHO = 'audre.who'
/** Speech takes about this much room, in bytes a second. */
export const KEPT_BYTES_PER_SECOND = 6000
export interface Kept { title: string; done: number; total: number; voice: string }
export interface Keeping { id: string; done: number; total: number; error?: string }
const read = <T>(key: string, or: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? '') as T } catch { return or } }
const voiceOf = (s: Settings) => `${s.provider}|${s.voice}|${s.generationRate}`

/** The demo on the website is served from its own folder, and keeps nothing. On the computer Audre runs on, everything is already here. */
export const canKeep = (): boolean => import.meta.env.BASE_URL === '/' && isSecureContext && 'serviceWorker' in navigator && 'caches' in globalThis
export const needsKeeping = (hosted: boolean): boolean => canKeep() && (hosted || !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname))
export const startOffline = (): void => { if (canKeep() && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js').catch(() => {}) }

let working: { state: Keeping; stop: AbortController } | undefined
const listeners = new Set<() => void>(), tell = () => { shot = { kept: read<Record<string, Kept>>(LIST, {}), keeping: working?.state }; listeners.forEach(l => l()) }
let shot: { kept: Record<string, Kept>; keeping: Keeping | undefined } = { kept: read(LIST, {}), keeping: undefined }
export const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const snapshot = () => shot
export const isFor = (k: Kept | undefined, s: Settings): boolean => !!k && k.voice === voiceOf(s)

const base = () => `${location.origin}/api/v1`
async function store(cache: Cache, path: string, signal: AbortSignal, key = path): Promise<Response> {
  const r = await fetch(`${base()}${path}`, { signal })
  if (!r.ok) throw new ApiError(r.status, '', ((await r.clone().json().catch(() => null)) as { error?: { message: string } } | null)?.error?.message ?? 'This could not be kept.')
  await cache.put(`${base()}${key}`, r.clone()); return r
}
/** Saves the text, pictures and speech. What is already here is skipped, so a stopped download goes on where it was. */
export async function keep(id: string, title: string, document: AudreDocument, sentences: number[], settings: Settings): Promise<void> {
  if (working && !working.state.error) throw new Error('Another book is being saved. Wait for it, or stop it first.')
  const stop = new AbortController(), mine = working = { state: { id, done: 0, total: sentences.length } as Keeping, stop }, { signal } = stop
  const set = (c: Partial<Keeping>) => { mine.state = { ...mine.state, ...c }; if (working === mine) tell() }
  tell()
  try {
    void navigator.storage?.persist?.().catch(() => false)
    const cache = await caches.open(BOOKS), shell = await caches.open('audre-shell-1')
    await Promise.all(['/', ...[...window.document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src], link[rel=stylesheet], link[rel=modulepreload]')].map(e => 'src' in e ? e.src : e.href)].map(async u => { const r = await fetch(u, { signal }); if (r.ok) await shell.put(u, r) }))
    const old = read<Record<string, Kept>>(LIST, {})[id]; if (old && !isFor(old, settings)) await clear(cache, id)
    localStorage.setItem(LIST, JSON.stringify({ ...read(LIST, {}), [id]: { title, done: 0, total: sentences.length, voice: voiceOf(settings) } satisfies Kept }))
    for (const path of ['/status', '/settings', '/documents', `/documents/${id}`]) await store(cache, path, signal)
    const pictures = new Set(document.sections.flatMap(s => s.blocks).flatMap(b => b.asset ? [`/documents/${id}/assets/${encodeURIComponent(b.asset)}`] : [])); for (const p of [...pictures, `/documents/${id}/cover`]) await store(cache, p, signal).catch(e => { if (signal.aborted) throw e })
    let next = 0, done = 0; const { provider, voice, generationRate } = settings
    const lane = async () => {
      while (next < sentences.length) {
        const n = sentences[next++]!, path = `/documents/${id}/sentences/${n}/audio?${new URLSearchParams({ provider, voice, rate: String(generationRate), compact: '1' })}`
        if (!await cache.match(`${base()}${path}`, { ignoreVary: true })) for (let tries = 0; ; tries++) {
          try { await store(cache, path, signal); break } catch (e) { if (signal.aborted || tries >= 4 || (e instanceof ApiError && e.status !== 503 && e.status !== 429)) throw e; await new Promise(r => setTimeout(r, 1500 * 2 ** tries)) }
        }
        set({ done: ++done })
      }
    }
    await Promise.all([lane(), lane()])
    localStorage.setItem(LIST, JSON.stringify({ ...read(LIST, {}), [id]: { title, done, total: sentences.length, voice: voiceOf(settings) } satisfies Kept }))
    if (working === mine) working = undefined
  } catch (e) {
    const all = read<Record<string, Kept>>(LIST, {}); if (all[id]) localStorage.setItem(LIST, JSON.stringify({ ...all, [id]: { ...all[id], done: mine.state.done } }))
    stop.abort()
    if (signal.aborted && e instanceof DOMException && e.name === 'AbortError') { if (working === mine) working = undefined } else set({ error: e instanceof DOMException && e.name === 'QuotaExceededError' ? 'This device has no room left.' : e instanceof ApiError || !(e instanceof TypeError) ? (e as Error).message : 'The connection was lost. What was saved is still here.' })
  } finally { tell() }
}
export const stopKeeping = (): void => { const w = working; w?.stop.abort(); working = undefined; tell() }
const clear = async (cache: Cache, id: string) => { for (const r of await cache.keys()) if (new URL(r.url).pathname.match(new RegExp(`/documents/${id}(/|$)`))) await cache.delete(r) }
export async function unkeep(id: string): Promise<void> {
  if (working?.state.id === id) stopKeeping()
  const { [id]: _, ...rest } = read<Record<string, Kept>>(LIST, {}); localStorage.setItem(LIST, JSON.stringify(rest))
  if (canKeep()) { if (Object.keys(rest).length) await clear(await caches.open(BOOKS), id); else await caches.delete(BOOKS) } tell()
}
/** Everything private leaves this device. */
export async function forget(): Promise<void> { stopKeeping(); for (const k of [LIST, PLACES, WHO]) localStorage.removeItem(k); if (canKeep()) await caches.delete(BOOKS).catch(() => false); tell() }
/** Someone else signed in on this device, so the last person's books go. */
export async function belongsTo(account: string | undefined): Promise<void> { const before = localStorage.getItem(WHO); if (before && account && before !== account) await forget(); if (account) localStorage.setItem(WHO, account) }

/** A reading place that could not be sent yet. It goes with its time, so it never moves back a newer place from another device. */
type Places = Record<string, { sentence: number; at: string }>
export const pendingPlace = (id: string): number | undefined => read<Places>(PLACES, {})[id]?.sentence
export function savePlace(id: string, sentence: number, keepalive: boolean): void {
  const mine = { sentence, at: new Date().toISOString() }
  localStorage.setItem(PLACES, JSON.stringify({ ...read(PLACES, {}), [id]: mine }))
  void fetch(`${base()}/documents/${id}/position`, { method: 'PUT', keepalive, headers: { 'content-type': 'application/json' }, body: JSON.stringify(mine) }).then(r => { if (r.status < 500 && r.status !== 401) settled(id, mine.at) }, () => {})
}
const settled = (id: string, at: string) => { const all = read<Places>(PLACES, {}); if (all[id]?.at === at) { delete all[id]; localStorage.setItem(PLACES, JSON.stringify(all)) } }
export async function sendPlaces(): Promise<void> { for (const [id, p] of Object.entries(read<Places>(PLACES, {}))) await api.put(`/documents/${id}/position`, p).then(() => settled(id, p.at), e => { if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401) settled(id, p.at) }) }
