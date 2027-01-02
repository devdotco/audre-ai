// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The reader on the website. It is the app's own interface, unchanged. Only the server is
 * replaced: this file answers its requests from three short passages and audio that Audre
 * made beforehand (see make.ts). Nothing is sent or kept, and a reload starts over.
 */
import type { Annotation, AudreDocument, DocumentSummary, Settings, Status } from '../src/api.ts'
import data from './data.json' with { type: 'json' }

const books = data.books as unknown as { summary: DocumentSummary; document: AudreDocument; annotations: Annotation[] }[]
let settings = { ...data.settings, provider: 'kokoro-local', voice: 'audre', feeds: [], queue: [] } as unknown as Settings
const LIMIT = 'This demo has only a few pages and four voices.'
const status: Status = {
  version: data.version, source: 'https://github.com/devdotco/audre-ai', ffmpeg: true, keychain: false, audio: { files: 0, bytes: 0 },
  model: { selected: 'standard', ready: true, variants: [{ id: 'standard', label: 'Standard', installed: true }] },
  providers: [{ ...data.voices.provider, ready: true }] as unknown as Status['providers'],
}
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })
const refuse = (what: string) => json({ error: { code: 'demo', message: `${LIMIT} ${what} works when you run Audre yourself.` } }, 422)
const network = window.fetch.bind(window), done = () => new Response(null, { status: 204 })
const audio = (name: string, signal?: AbortSignal | null) => network(`./audio/${name}.mp3`, { ...(signal ? { signal } : {}) }).then(r => r.ok ? r : json({ error: { code: 'offline', message: 'The audio could not be loaded. Check your connection and try again.' } }, 502))

async function answer(method: string, url: URL, init: RequestInit): Promise<Response> {
  const [area, id, part, item] = url.pathname.slice('/api/v1/'.length).split('/'), body = typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {}
  const voice = data.voices.voices.find(v => v.id === url.searchParams.get('voice'))?.id ?? 'audre', book = books.find(b => b.summary.id === id)
  if (method === 'GET') {
    if (area === 'status') return json(status)
    if (area === 'settings') return json(settings)
    if (area === 'session') return json({ signedIn: false, passwordRequired: false })
    if (area === 'exports') return json([])
    if (area === 'sync') return json(null)
    if (area === 'voices') return id === 'sample' ? audio(`${voice}-sample`, init.signal) : json([{ ...data.voices, ready: true }])
    if (area === 'documents' && !id) return json(books.map(b => b.summary))
    if (book && !part) return json(book)
    if (book && part === 'sentences') return (data.silent as string[]).includes(`${id}-${item}`) ? done() : audio(`${voice}-${id}-${item}`, init.signal)
  }
  if (area === 'settings') {
    if (Object.keys(body).some(k => k !== 'provider' && k !== 'voice')) return refuse('Changing this')
    settings = { ...settings, ...body }; return json(settings)
  }
  if (book && part === 'position') { book.summary.position = Number(body['sentence']); return done() }
  if (book && part === 'annotations') {
    if (method === 'POST') { const a = { note: '', ...body, id: crypto.randomUUID(), documentId: id, createdAt: new Date().toISOString() } as Annotation; book.annotations.push(a); return json(a, 201) }
    const at = book.annotations.findIndex(a => a.id === item)
    if (at >= 0) { if (method === 'DELETE') book.annotations.splice(at, 1); else book.annotations[at]!.note = String(body['note']); return done() }
  }
  return refuse(area === 'feeds' ? 'Following feeds' : part === 'exports' ? 'Exporting' : area === 'documents' && method === 'POST' ? 'Adding your own files' : 'Changing this')
}
window.fetch = async (input, init = {}) => {
  const url = new URL(input instanceof Request ? input.url : input, location.href)
  return url.pathname.startsWith('/api/v1/') ? answer(init.method ?? 'GET', url, init) : network(input, init)
}

// The app remembers how you like your text. A website visit should leave nothing behind.
const kept = new Map<string, string>()
Object.defineProperty(window, 'localStorage', { value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v) }, removeItem: (k: string) => { kept.delete(k) } } })
// The built-in version would also scroll the page around this one.
Element.prototype.scrollIntoView = function (options) {
  const r = this.getBoundingClientRect(), smooth = typeof options === 'object' && options.behavior === 'smooth'
  window.scrollBy({ top: r.top - (innerHeight - r.height) / 2, behavior: smooth ? 'smooth' : 'auto' })
}
// Downloads are plain links, so they never reach fetch.
const toast = document.createElement('div'); toast.className = 'toast'; toast.setAttribute('role', 'status'); document.body.append(toast)
addEventListener('click', e => {
  if (!(e.target as Element).closest?.('a[href^="/api/"]')) return
  e.preventDefault(); document.querySelector<HTMLDialogElement>('dialog[open]')?.append(toast)
  toast.textContent = `${LIMIT} Downloads work when you run Audre yourself.`; setTimeout(() => { toast.textContent = ''; document.body.append(toast) }, 4000)
}, true)

await import('../src/main.tsx')
