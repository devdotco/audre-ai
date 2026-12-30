// SPDX-License-Identifier: AGPL-3.0-only
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createWriteStream } from 'node:fs'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { canReread, readAs, findIn, listSentences, type AudreDocument, type RawDocument, type SentenceRef } from '@audre/document-format'
import { ImportError, importFile, importUrl, MAX_FILE_BYTES, reach, readFeed } from '@audre/ingest'
import { KokoroProvider, ModelStore, VARIANTS, type Progress, type Variant } from '@audre/kokoro'
import { ASSISTANT, type Assistant, Library, type RemoteProvider, restoreBackup, writeBackup, type DocumentSummary } from '@audre/library'
import { Exporter, exportFile, findFfmpeg, Narrator, needsFfmpeg, pauseAfter, SAMPLE, SOUND_TYPES, soundStream, textDocument, smallSpeech } from '@audre/narration'
import { askBook, checkAssistant, MacSystemProvider, OpenAiCompatibleProvider } from '@audre/providers'
import { encodeWav, ProviderRegistry, SpeechError, type SpeechProvider } from '@audre/tts-contract'
import { Details, FeedAddress, ModelChoice, NewAnnotation, NewAssistant, NewExport, NewProvider, NewQuestion, NewSpeech, NewSync, NewText, NewUrl, Note, openapi, placedAt, Position, SearchQuery, Session, SettingsChange, SpeechQuery, SyncInclude, VoiceQuery } from './openapi.ts'
import { AccountSync, atMost, LARGEST_BACKUP, SyncError } from './sync.ts'
import { access, fail, headers, type AccessOptions, type Status } from './security.ts'

export { isLoopback, SECRET_COOKIE } from './security.ts'
/** AUDRE_DATA_DIR, or the usual place for application data on this system. */
export function dataDirectory(env = process.env): string {
  if (env.AUDRE_DATA_DIR) return resolve(env.AUDRE_DATA_DIR)
  const home = homedir()
  return process.platform === 'darwin' ? join(home, 'Library/Application Support/Audre') : process.platform === 'win32' ? join(env.LOCALAPPDATA ?? home, 'Audre') : join(env.XDG_DATA_HOME ?? join(home, '.local/share'), 'audre')
}
export const VERSION = '0.1.0'
export const SOURCE_URL = process.env.AUDRE_SOURCE_URL ?? 'https://github.com/devdotco/audre-ai'

/** The system's key store. `stale` asks for the text to be sealed again, as after its key was changed. */
export interface KeyStore { seal: (text: string) => Promise<string>; open: (sealed: string) => Promise<{ text: string; stale?: boolean }> }
export interface Vault { saved: Record<string, string>; stale: boolean; seal: KeyStore['seal'] }
const SEALED = 'secrets.sealed'
/** Opens the saved keys before the app starts, because a key store answers in its own time. */
export async function openVault(dataDir: string, store: KeyStore): Promise<Vault> {
  const file = join(dataDir, SEALED), sealed = existsSync(file) ? readFileSync(file, 'utf8') : ''; let saved: Record<string, string> = {}, stale = false
  // A key store that cannot be read, as after moving to a new computer, must not stop the app from opening.
  if (sealed) try { const r = await store.open(sealed); saved = JSON.parse(r.text); stale = !!r.stale } catch { console.error('[audre] Saved API keys could not be opened. Enter them again in Settings.') }
  return { saved, stale, seal: store.seal }
}

export interface AppOptions extends AccessOptions { dataDir: string; modelDir?: string; webDir?: string | undefined; providers?: SpeechProvider[]
  /** Encrypts saved API keys with the system's own key store, from `openVault`. Without it they are kept in a private file. */
  vault?: Vault
  /** For tests: another way to reach the account, and how often. */
  sync?: { fetch?: (url: string, init?: RequestInit) => Promise<Response>; every?: number } }

class HttpError extends Error { readonly status: Status; readonly code: string; constructor(status: Status, code: string, message: string) { super(message); this.status = status; this.code = code } }
const missing = (what: string) => new HttpError(404, 'not_found', `${what} was not found.`)
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.m4b': 'audio/mp4', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.json': 'application/json' }

/** Held for as long as the app runs. The system releases it even after a crash. */
function claim(dir: string): () => void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const lock = new DatabaseSync(join(dir, 'lock.db'))
  try { lock.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE') }
  catch (cause) { lock.close(); throw new Error('Audre is already open with this library. Close the other copy first.', { cause }) }
  return () => lock.close()
}

/** API keys: sealed by the system's key store on the desktop, or in a file only this user can read. */
function openSecrets({ dataDir, vault }: AppOptions) {
  const plain = join(dataDir, 'secrets.json'), file = vault ? join(dataDir, SEALED) : plain
  const secrets: Record<string, string> = { ...JSON.parse(existsSync(plain) ? readFileSync(plain, 'utf8') : '{}'), ...vault?.saved }
  // One at a time, each with the keys as they are when its turn comes, so the last one written is the newest.
  let saving: Promise<void> = Promise.resolve()
  const saveSecrets = (): Promise<void> => saving = saving.catch(() => {}).then(async () => {
    const text = JSON.stringify(secrets)
    writeFileSync(`${file}.tmp`, vault ? await vault.seal(text) : text, { mode: 0o600 }); renameSync(`${file}.tmp`, file)
    if (vault) rmSync(plain, { force: true })
  })
  // Keys saved by an older version move into the key store.
  if (vault && (vault.stale || existsSync(plain))) saveSecrets().catch(() => console.error('[audre] Saved API keys could not be moved into the key store. They stay where they were.'))
  return { secrets, saveSecrets, saved: () => saving.catch(() => {}) }
}

export function createApp(options: AppOptions) {
  const release = claim(options.dataDir)
  const library = new Library(options.dataDir), models = new ModelStore(options.modelDir ?? join(options.dataDir, 'models', 'kokoro-v1.0'))
  const { secrets, saveSecrets, saved } = openSecrets(options)

  const kokoro = new KokoroProvider(models, { variant: library.settings().modelVariant })
  const registry = new ProviderRegistry().register(kokoro)
  if (process.platform === 'darwin') registry.register(new MacSystemProvider())
  const addRemote = (p: RemoteProvider) => registry.register(new OpenAiCompatibleProvider({ ...p, apiKey: () => secrets[p.id] }))
  library.settings().remoteProviders.forEach(addRemote)
  options.providers?.forEach(p => registry.register(p))
  const narrator = new Narrator(library, registry), exporter = new Exporter(library, narrator)
  exporter.resume()
  const ACCOUNT = 'audre-account', sync = new AccountSync({ library, dataDir: options.dataDir, key: () => secrets[ACCOUNT], ...options.sync }); sync.start()

  // Parsed books are kept briefly, so each sentence does not reload the file.
  const open = new Map<string, { document: AudreDocument; sentences: SentenceRef[] }>()
  const load = (id: string) => {
    let entry = open.get(id)
    if (!entry) {
      const document = library.content(id)
      if (!document) throw missing('That document')
      entry = { document, sentences: listSentences(document) }
      if (open.size >= 4) open.delete(open.keys().next().value!)
      open.set(id, entry)
    }
    return entry
  }
  const book = (c: Context): DocumentSummary => { const d = library.get(c.req.param('id')!); if (!d) throw missing('That document'); return d }
  const body = async <T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> => schema.parse(await c.req.json().catch(() => { throw new HttpError(400, 'invalid_json', 'The request is not valid JSON.') }))
  const upload = async (c: Context, limit: number): Promise<Uint8Array> => {
    const chunks: Uint8Array[] = []; let size = 0
    for await (const chunk of c.req.raw.body ?? []) { size += chunk.length; if (size > limit) throw new HttpError(413, 'too_large', `This file is larger than ${Math.round(limit / 1e6)} MB.`); chunks.push(chunk) }
    return new Uint8Array(Buffer.concat(chunks))
  }
  const file = (c: Context, path: string, type: string, extra: Record<string, string> = {}) => {
    const { size } = statSync(path), range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '')
    let start = 0, end = size - 1, status: 200 | 206 = 200
    if (range && (range[1] || range[2])) {
      if (range[1]) { start = +range[1]; if (range[2]) end = Math.min(end, +range[2]) } else start = Math.max(0, size - +range[2]!)
      if (start > end) return c.body(null, 416, { 'Content-Range': `bytes */${size}` })
      status = 206
    }
    return c.body((size ? Readable.toWeb(createReadStream(path, { start, end })) : '') as ReadableStream<Uint8Array>, status, { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes', ...(status === 206 ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}), ...extra })
  }
  const attachment = (name: string) => ({ 'Content-Disposition': `attachment; filename="audre"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, x => `%${x.charCodeAt(0).toString(16)}`)}` })

  let install: { variant: Variant; progress: Progress; controller: AbortController } | undefined, installError: string | undefined
  const app = new Hono(), door = access(options)
  app.use(headers); app.use(door.guard)
  app.onError((error, c) => {
    if (error instanceof HttpError) return fail(c, error.status, error.code, error.message)
    if (error instanceof z.ZodError) return fail(c, 422, 'invalid_request', error.issues.map(i => `${i.path.join('.') || 'request'}: ${i.message}`).join('; '))
    if (error instanceof ImportError) return fail(c, 422, error.scan ? 'scanned' : 'import_failed', error.message)
    if (error instanceof SpeechError) return fail(c, error.code === 'provider_failed' ? 502 : error.code === 'not_ready' ? 503 : 422, error.code, error.message)
    // Only the stack: messages could contain book text.
    console.error(`[audre] ${c.req.method} ${c.req.path}\n${error.stack?.split('\n').slice(1, 6).join('\n')}`)
    return fail(c, 500, 'internal', 'Something went wrong. Your library was not changed.')
  })
  const api = new Hono()
  api.get('/health', c => c.json({ ok: true, version: VERSION }))
  const description = openapi(VERSION)
  api.get('/openapi.json', c => c.json(description))
  api.get('/session', c => c.json({ signedIn: door.signedIn(c), passwordRequired: door.required }))
  api.post('/session', async c => door.signIn(c, (await body(c, Session)).password) ? c.json({ signedIn: true }) : fail(c, 401, 'wrong_password', 'That password is not right, or there were too many attempts.'))
  api.delete('/session', c => { door.signOut(c); return c.body(null, 204) })

  api.get('/status', async c => c.json({
    version: VERSION, source: SOURCE_URL, ffmpeg: !!findFfmpeg(), keychain: !!options.vault, assistantCharacters: library.usage(ASSISTANT), audio: library.audioUsage(),
    model: { selected: kokoro.variant, ready: (await kokoro.health()).ready, installing: install && { variant: install.variant, ...install.progress }, error: installError,
      variants: await Promise.all((Object.keys(VARIANTS) as Variant[]).map(async id => ({ id, label: VARIANTS[id].label, installed: await models.installed(id) }))) },
    providers: await Promise.all(registry.list().map(async p => ({ ...p.info, ...await p.health(), ...(p.info.local ? {} : { charactersThisMonth: library.usage(p.info.id) }) }))),
  }))
  api.post('/model', async c => {
    const { variant: wanted } = await body(c, ModelChoice)
    if (install) return fail(c, 409, 'busy', 'A download is already running.')
    const controller = new AbortController(), current = install = { variant: wanted, progress: { done: 0, total: 1 }, controller }
    installError = undefined
    void models.install(wanted, p => { current.progress = p }, controller.signal)
      .then(async () => { library.saveSettings({ modelVariant: wanted }); await kokoro.use(wanted) })
      .catch((e: Error) => { if (!controller.signal.aborted) installError = e instanceof SpeechError ? e.message : 'The download failed. Check your connection and try again.' })
      .finally(() => { install = undefined })
    return c.json({ started: true }, 202)
  })
  api.delete('/model/download', c => { install?.controller.abort(); return c.body(null, 204) })
  api.delete('/model/:variant', async c => {
    const { variant: v } = ModelChoice.parse(c.req.param())
    if (install) return fail(c, 409, 'busy', 'Wait for the download to finish.')
    if (kokoro.variant === v) await kokoro.unload()
    await models.remove(v); return c.body(null, 204)
  })

  api.get('/voices', async c => c.json(await Promise.all(registry.list().map(async p => ({ provider: p.info, ...await p.health(), voices: await p.voices().catch(() => []) })))))
  api.get('/voices/sample', async c => {
    const { provider: id, voice, rate } = VoiceQuery.parse(c.req.query()), provider = registry.get(id)
    if (!provider.info.local) return fail(c, 422, 'remote', 'Samples are only made for voices on this device, so listening never costs anything.')
    const { samples, sampleRate } = await narrator.speak('', SAMPLE, 'en', { provider: id, voice, rate }, { signal: c.req.raw.signal })
    return c.body(encodeWav(samples, sampleRate) as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'audio/wav' })
  })

  api.get('/settings', c => c.json(library.settings()))
  api.patch('/settings', async c => { const next = library.saveSettings(await body(c, SettingsChange)); library.trimAudio(next.audioCacheMegabytes * 1e6); return c.json(next) })
  api.post('/providers', async c => {
    const { apiKey, consent: _, ...input } = await body(c, NewProvider)
    const provider: RemoteProvider = { ...input, consentedAt: new Date().toISOString() }
    const before = library.settings().remoteProviders.find(p => p.id === provider.id)
    // A saved key belongs to the address it was entered for, and never goes to another one.
    if (apiKey) { secrets[provider.id] = apiKey; await saveSecrets() } else if (secrets[provider.id] && !(before && new URL(before.baseUrl).origin === new URL(provider.baseUrl).origin)) { delete secrets[provider.id]; await saveSecrets() }
    library.saveSettings({ remoteProviders: [...library.settings().remoteProviders.filter(p => p.id !== provider.id), provider] })
    addRemote(provider); return c.json(provider, 201)
  })
  const assistant = (a: Pick<Assistant, 'name' | 'baseUrl' | 'model'>, key: string | undefined) => ({ ...a, apiKey: () => key })
  api.put('/assistant', async c => {
    const { apiKey, consent: _, ...input } = await body(c, NewAssistant)
    // It is asked for one word first, so a wrong key or address is noticed now.
    try { await checkAssistant(assistant(input, apiKey)) } catch (e) { return fail(c, 422, 'cannot_connect', `${e instanceof SpeechError ? e.message : 'It did not answer.'} Nothing was saved.`) }
    const next: Assistant = { ...input, consentedAt: new Date().toISOString() }; library.saveSettings({ assistant: next })
    if (apiKey) secrets[ASSISTANT] = apiKey; else delete secrets[ASSISTANT]; await saveSecrets(); return c.json(next)
  })
  api.delete('/assistant', async c => { if (!library.settings().assistant) throw missing('That service'); library.saveSettings({ assistant: null }); delete secrets[ASSISTANT]; await saveSecrets(); return c.body(null, 204) })
  api.post('/documents/:id/questions', async c => {
    const { document } = load(book(c).id), q = await body(c, NewQuestion), a = library.settings().assistant
    if (!a) return fail(c, 409, 'no_assistant', 'Connect an AI service in Settings first.')
    return c.json(await askBook(document, q, assistant(a, secrets[ASSISTANT]), n => { if (!library.reserve(ASSISTANT, n, a.monthlyCharacterLimit)) throw new HttpError(402, 'own_limit', `${a.name} has reached the monthly limit you set (${a.monthlyCharacterLimit.toLocaleString('en-US')} characters).`) }, c.req.raw.signal))
  })
  api.delete('/providers/:id', async c => {
    const id = c.req.param('id'), s = library.settings()
    if (!s.remoteProviders.some(p => p.id === id)) throw missing('That service')
    library.saveSettings({ remoteProviders: s.remoteProviders.filter(p => p.id !== id), ...(s.provider === id ? { provider: 'kokoro-local', voice: 'af_heart' } : {}) })
    delete secrets[id]; await saveSecrets(); registry.remove(id); return c.body(null, 204)
  })

  api.get('/documents', c => c.json(library.list()))
  const reread = (id: string, d: RawDocument) => { const done = library.reread(id, d); if (done) open.delete(id); return done }
  api.post('/documents/:id/reread', async c => {
    const s = book(c); if (!canReread(s)) return fail(c, 409, 'no_file', 'Only a book that came from a file can be read again.')
    const updated = reread(s.id, await importFile({ data: new Uint8Array(readFileSync(library.original(s.id)!.path)), ...readAs(s) }))
    return c.json({ document: library.get(s.id)!, existing: true, updated, warnings: library.content(s.id)!.warnings })
  })
  api.post('/documents', async c => {
    const name = z.string().min(1).max(255).parse(c.req.query('name')), data = await upload(c, MAX_FILE_BYTES)
    const document = await importFile({ data, name }), { summary, existing } = library.add(document, { name, file: data })
    // A file that is already here may be read better now than when it came.
    const updated = existing && !summary.sourceUrl && canReread(summary) && extname(summary.sourceName) === extname(name) && reread(summary.id, document)
    return c.json({ document: library.get(summary.id)!, existing, updated, warnings: library.content(summary.id)!.warnings, ...(document.unread ? { unread: document.unread } : {}) }, existing ? 200 : 201)
  })
  // One at a time: recognizing text keeps a processor core busy for a while.
  let scan: { id: string; name: string; state: 'reading' | 'done' | 'failed'; done: number; total: number; document?: DocumentSummary; warnings?: string[]; error?: string; stop: AbortController } | undefined
  const shown = ({ stop: _, ...s }: NonNullable<typeof scan>) => s
  api.post('/scans', async c => {
    if (scan?.state === 'reading') return fail(c, 409, 'busy', 'Audre is already reading a scan. Wait for it, or cancel it.')
    const name = z.string().min(1).max(255).parse(c.req.query('name')), stop = new AbortController(), mine: NonNullable<typeof scan> = scan = { id: randomUUID(), name, state: 'reading', done: 0, total: 0, stop }
    const data = await upload(c, MAX_FILE_BYTES).catch(e => { scan = undefined; throw e })
    void importFile({ data, name, scans: true }, { signal: stop.signal, onPage: (done, total) => { mine.done = done; mine.total = total } }).then(d => { stop.signal.throwIfAborted(); const { summary } = library.add(d, { name, file: data }, true); mine.document = summary; mine.warnings = d.warnings ?? []; mine.state = 'done' })
      .catch((e: unknown) => { mine.state = 'failed'; mine.error = e instanceof ImportError ? e.message : stop.signal.aborted ? 'Canceled.' : 'This file could not be read.' })
    return c.json(shown(mine), 202)
  })
  api.get('/scans/:id', c => { if (scan?.id !== c.req.param('id')) throw missing('That scan'); return c.json(shown(scan)) })
  api.delete('/scans/:id', c => { if (scan?.id !== c.req.param('id')) throw missing('That scan'); scan.stop.abort(); return c.body(null, 204) })
  api.post('/documents/url', async c => {
    const { url, feed } = await body(c, NewUrl), saved = feed && library.settings().feeds.some(f => f.url === feed), near = saved && URL.canParse(url) && new URL(url).host === new URL(feed).host
    const page = await importUrl(url, { maxBytes: 100e6, timeoutMs: 60_000, ...(near ? { allow: await reach(url) } : {}) })
    const { summary, existing } = library.add(page.document, { name: page.name, file: page.file, url: page.url })
    return c.json({ document: summary, existing, warnings: page.document.warnings ?? [] }, existing ? 200 : 201)
  })
  // Only what the person typed, or the same computer again, may be on their own network. A public catalog cannot lead there.
  api.post('/feeds/read', async c => { const { url, from } = await body(c, FeedAddress), host = (u: string) => URL.canParse(u) ? new URL(u).host : ''; return c.json(await readFeed(url, { lan: from === undefined || host(from) === host(url) })) })
  api.post('/documents/text', async c => {
    const { title, text } = await body(c, NewText)
    const data = new TextEncoder().encode(text), name = title || text.trim().split(/\s+/).slice(0, 7).join(' ').slice(0, 80)
    const { summary, existing } = library.add({ ...await importFile({ data, name, format: 'text' }), title: name }, { name: 'pasted.txt', file: data })
    return c.json({ document: summary, existing, warnings: [] }, existing ? 200 : 201)
  })
  api.get('/documents/:id', c => { const summary = book(c); library.opened(summary.id); return c.json({ summary, document: load(summary.id).document, annotations: library.annotations(summary.id) }) })
  api.patch('/documents/:id', async c => { library.update(book(c).id, await body(c, Details)); return c.json(book(c)) })
  api.delete('/documents/:id', c => { const { id } = book(c); for (const e of library.exports(id)) exporter.cancel(e.id); open.delete(id); library.remove(id); return c.body(null, 204) })
  const image = (c: Context, id: string, name: string | undefined) => { const a = name && library.asset(id, name); if (!a) throw missing('That picture'); return file(c, a.path, a.mime, { 'Cache-Control': 'private, max-age=86400' }) }
  api.get('/documents/:id/cover', c => image(c, book(c).id, library.coverName(c.req.param('id'))))
  api.get('/documents/:id/assets/:name', c => image(c, book(c).id, c.req.param('name')))
  api.put('/documents/:id/cover', async c => {
    const { id } = book(c), data = await upload(c, 10e6), hex = Buffer.from(data.subarray(0, 12)).toString('hex')
    const [mime, extension] = hex.startsWith('ffd8ff') ? ['image/jpeg', 'jpg'] : hex.startsWith('89504e47') ? ['image/png', 'png'] : /^52494646.{8}57454250/.test(hex) ? ['image/webp', 'webp'] : []
    if (!mime) return fail(c, 422, 'not_an_image', 'Choose a JPEG, PNG or WebP picture.')
    library.setCover(id, { data, mime, extension: extension! }); return c.body(null, 204)
  })
  api.get('/documents/:id/original', c => { const o = library.original(book(c).id)!; return file(c, o.path, 'application/octet-stream', attachment(o.name)) })
  api.put('/documents/:id/position', async c => { const d = book(c), { sentence, at } = await body(c, Position); if (sentence > Math.max(0, d.sentenceCount - 1)) return fail(c, 422, 'invalid_position', 'That sentence does not exist.'); library.setPosition(d.id, sentence, placedAt(at).toISOString()); return c.body(null, 204) })

  api.post('/documents/:id/annotations', async c => { const d = book(c), a = await body(c, NewAnnotation); if (a.endSentence < a.sentence || a.endSentence >= d.sentenceCount) return fail(c, 422, 'invalid_range', 'That passage does not exist.'); return c.json(library.annotate({ ...a, documentId: d.id }), 201) })
  api.patch('/documents/:id/annotations/:annotation', async c => { if (!library.setNote(book(c).id, c.req.param('annotation'), (await body(c, Note)).note)) throw missing('That note'); return c.body(null, 204) })
  api.delete('/documents/:id/annotations/:annotation', c => { if (!library.removeAnnotation(book(c).id, c.req.param('annotation'))) throw missing('That note'); return c.body(null, 204) })

  api.get('/documents/:id/sentences/:n/audio', async c => {
    const { id } = book(c), { document, sentences } = load(id), ref = sentences[Number(c.req.param('n'))]
    if (!ref) throw missing('That sentence')
    const { compact, ...voice } = SpeechQuery.parse(c.req.query())
    if (compact && !findFfmpeg()) return fail(c, 422, 'ffmpeg_missing', 'Keeping books for offline needs FFmpeg on the computer that runs Audre.')
    const spoken = await narrator.sentence(id, document, ref, voice, { signal: c.req.raw.signal })
    if (!spoken) return c.body(null, 204)
    if (compact) { const small = await smallSpeech(spoken.samples, pauseAfter(ref), spoken.sampleRate, spoken.words); return c.body(small.sound as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'audio/mpeg', 'X-Audre-Words': small.words }) }
    const out = new Float32Array(spoken.samples.length + Math.round(pauseAfter(ref) * spoken.sampleRate)); out.set(spoken.samples)
    return c.body(encodeWav(out, spoken.sampleRate, spoken.words) as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'audio/wav', 'X-Audre-Cached': String(spoken.cached) })
  })
  api.post('/audio/speech', async c => {
    const b = await body(c, NewSpeech), s = library.settings(), provider = registry.list().find(p => p.info.id === b.model)?.info.id ?? 'kokoro-local', voice = { provider, voice: b.voice ?? (s.provider === provider ? s.voice : 'audre'), rate: b.speed }, format = b.response_format
    if (!(await registry.get(provider).health()).ready) return fail(c, 503, 'not_ready', 'Download the voice first.')
    if (needsFfmpeg(format) && !findFfmpeg()) return fail(c, 422, 'ffmpeg_missing', 'This format needs FFmpeg. Install it, or ask for wav or pcm.')
    const document = textDocument(b.input), sentences = listSentences(document), stop = new AbortController(), signal = AbortSignal.any([c.req.raw.signal, stop.signal]); let sampleRate = 24000
    const parts = async function* () { for (const [i, ref] of sentences.entries()) { const spoken = await narrator.sentence('', document, ref, voice, { signal }); if (!spoken) continue; sampleRate = spoken.sampleRate; const out = new Float32Array(spoken.samples.length + (i < sentences.length - 1 ? Math.round(pauseAfter(ref) * sampleRate) : 0)); out.set(spoken.samples); yield out } }
    const all = parts(), first = await all.next(); if (first.done) return fail(c, 422, 'nothing_to_say', 'There is nothing to say in that text.')
    const sound = await soundStream((async function* () { yield first.value; yield* all })(), sampleRate, format, () => stop.abort())
    return c.body(sound as ReadableStream<Uint8Array>, 200, { 'Content-Type': SOUND_TYPES[format] })
  })
  api.get('/search', async c => {
    const { q } = SearchQuery.parse(c.req.query()), results: { documentId: string; title: string; sentence: number; text: string }[] = []; let more = false
    for (const d of library.list()) {
      if (results.length >= 100) { more = true; break }
      let here: ReturnType<typeof findIn> = []; try { const text = library.content(d.id); if (text) here = findIn(text, q, 11) } catch { /* one damaged book must not hide the others */ } if (here.length > 10) more = true
      results.push(...here.slice(0, 10).map(f => ({ documentId: d.id, title: d.title, ...f })))
      // Lets speech and page requests in between books.
      await new Promise(r => setImmediate(r)); c.req.raw.signal.throwIfAborted()
    }
    return c.json({ results, more })
  })
  api.delete('/documents/:id/audio', c => { library.purgeAudio(book(c).id); return c.body(null, 204) })
  api.delete('/audio', c => { library.purgeAudio(); return c.body(null, 204) })

  api.get('/exports', c => c.json(library.exports().map(({ options: o, ...e }) => ({ ...e, ...JSON.parse(o) }))))
  api.post('/documents/:id/exports', async c => {
    const d = book(c), o = await body(c, NewExport)
    const provider = registry.get(o.provider)
    if (!(await provider.health()).ready) return fail(c, 503, 'not_ready', 'Download the voice first.')
    if (o.format !== 'wav' && !findFfmpeg()) return fail(c, 422, 'ffmpeg_missing', 'This format needs FFmpeg. Install it, or export WAV.')
    return c.json({ id: exporter.add(d.id, o).id }, 202)
  })
  const job = (c: Context) => { const j = library.export(c.req.param('id')!); if (!j) throw missing('That export'); return j }
  api.post('/exports/:id/cancel', c => { exporter.cancel(job(c).id); return c.body(null, 204) })
  api.post('/exports/:id/retry', c => { const j = job(c); if (!['failed', 'cancelled'].includes(j.status)) return fail(c, 409, 'busy', 'This export has not stopped.'); exporter.retry(j.id); return c.body(null, 204) })
  api.delete('/exports/:id', c => { const j = job(c); exporter.cancel(j.id); library.removeExport(j.id); return c.body(null, 204) })
  api.get('/exports/:id/file', c => { const j = job(c); if (j.status !== 'done') throw missing('That file'); const name = c.req.query('part') === 'timings' ? 'timings.json' : j.file!; return file(c, exportFile(library, j, name), MIME[extname(name)] ?? 'application/octet-stream', attachment(name)) })

  api.get('/sync', c => c.json(sync.status()))
  api.put('/sync', async c => {
    const b = await body(c, NewSync); let url: string
    try { url = await AccountSync.check(b.url, b.key, options.sync?.fetch) } catch (e) { return fail(c, 422, 'cannot_connect', e instanceof SyncError ? e.message : 'The account could not be reached.') }
    await sync.stop(); library.forgetSynced(); secrets[ACCOUNT] = b.key; await saveSecrets()
    library.saveSettings({ sync: { url, include: b.include, consentedAt: new Date().toISOString() } }); sync.start(); return c.json(sync.status())
  })
  api.patch('/sync', async c => {
    const b = await body(c, SyncInclude), current = library.settings().sync; if (!current) throw missing('A connected account')
    await sync.stop(); library.saveSettings({ sync: { ...current, include: b.include, consentedAt: new Date().toISOString() } }); sync.start(); return c.json(sync.status())
  })
  api.post('/sync', async c => { if (!library.settings().sync) throw missing('A connected account'); await sync.now(); return c.json(sync.status()) })
  api.delete('/sync', async c => { await sync.stop(); library.saveSettings({ sync: null }); library.forgetSynced(); delete secrets[ACCOUNT]; await saveSecrets(); return c.body(null, 204) })

  // Each one is a full copy of the library on the disk until it has been fetched.
  let copying = false
  api.get('/backup', async c => {
    if (c.req.method === 'HEAD') return c.body(null)
    if (copying) return fail(c, 409, 'busy', 'A backup is already being made. Wait for it to finish.')
    copying = true
    const dir = mkdtempSync(join(options.dataDir, 'backup-')), path = join(dir, 'b.zip')
    try { await writeBackup(library, path) } catch (e) { copying = false; rmSync(dir, { recursive: true, force: true }); throw e }
    const stream = createReadStream(path); stream.once('close', () => { copying = false; rmSync(dir, { recursive: true, force: true }) })
    return c.body(Readable.toWeb(stream) as ReadableStream, 200, { 'Content-Type': 'application/zip', 'Content-Length': String(statSync(path).size), ...attachment(`audre-backup-${new Date().toISOString().slice(0, 10)}.zip`) })
  })
  api.post('/restore', async c => {
    if (!c.req.raw.body) return fail(c, 400, 'empty', 'Choose a backup file.')
    const dir = mkdtempSync(join(options.dataDir, 'backup-')), path = join(dir, 'b.zip')
    try { await pipeline(Readable.fromWeb(c.req.raw.body as never), atMost(LARGEST_BACKUP, () => new HttpError(413, 'too_large', 'This backup is larger than 4 GB.')), createWriteStream(path, { mode: 0o600 })); return c.json(await restoreBackup(library, path)) }
    catch (e) { if (e instanceof Error && /backup/.test(e.message)) return fail(c, 422, 'bad_backup', e.message); throw e }
    finally { rmSync(dir, { recursive: true, force: true }) }
  })
  api.all('*', c => fail(c, 404, 'not_found', 'There is nothing at this address.'))
  app.route('/api/v1', api)

  if (options.webDir) {
    const root = resolve(options.webDir)
    app.get('*', c => {
      let path = '/'
      try { path = decodeURIComponent(c.req.path) } catch { /* serve the app */ }
      const target = resolve(root, `.${path}`), found = target.startsWith(root + sep) && existsSync(target) && statSync(target).isFile()
      // A missing file is missing. Only addresses of the app itself open the app.
      if (!found && (extname(path) || path.startsWith('/assets/'))) return c.text('Not found', 404, { 'Cache-Control': 'no-store' })
      const send = found ? target : join(root, 'index.html')
      return file(c, send, MIME[extname(send)] ?? 'application/octet-stream', { 'Cache-Control': found && path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' })
    })
  }
  return { app, library, close: async () => { install?.controller.abort(); scan?.stop.abort(); await sync.stop(); await exporter.close(); await saved(); await kokoro.unload(); library.close(); release() } }
}
