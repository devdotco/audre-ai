// SPDX-License-Identifier: AGPL-3.0-only
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createWriteStream } from 'node:fs'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { listSentences, type AudreDocument, type SentenceRef } from '@audre/document-format'
import { ImportError, importFile, importUrl, MAX_FILE_BYTES } from '@audre/ingest'
import { KokoroProvider, ModelStore, VARIANTS, type Progress, type Variant } from '@audre/kokoro'
import { Library, RemoteProvider, restoreBackup, Settings, writeBackup, type DocumentSummary } from '@audre/library'
import { EXPORT_FORMATS, Exporter, exportFile, findFfmpeg, Narrator, pauseAfter } from '@audre/narration'
import { MacSystemProvider, OpenAiCompatibleProvider } from '@audre/providers'
import { encodeWav, ProviderRegistry, SpeechError, type SpeechProvider } from '@audre/tts-contract'
import { access, fail, headers, type AccessOptions, type Status } from './security.ts'

export { isLoopback } from './security.ts'
/** AUDRE_DATA_DIR, or the usual place for application data on this system. */
export function dataDirectory(env = process.env): string {
  if (env.AUDRE_DATA_DIR) return resolve(env.AUDRE_DATA_DIR)
  const home = homedir()
  return process.platform === 'darwin' ? join(home, 'Library/Application Support/Audre') : process.platform === 'win32' ? join(env.LOCALAPPDATA ?? home, 'Audre') : join(env.XDG_DATA_HOME ?? join(home, '.local/share'), 'audre')
}
export const VERSION = '0.1.0'
export const SOURCE_URL = process.env.AUDRE_SOURCE_URL ?? 'https://github.com/devdotco/audre-ai'

export interface AppOptions extends AccessOptions { dataDir: string; modelDir?: string; webDir?: string | undefined; providers?: SpeechProvider[] }

class HttpError extends Error { readonly status: Status; readonly code: string; constructor(status: Status, code: string, message: string) { super(message); this.status = status; this.code = code } }
const missing = (what: string) => new HttpError(404, 'not_found', `${what} was not found.`)
const SAMPLE = 'The lamp was lit, the kettle was on, and there was nothing left to do but read.'
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.m4b': 'audio/mp4', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.json': 'application/json' }

/** Held for as long as the app runs. The system releases it even after a crash. */
function claim(dir: string): () => void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const lock = new DatabaseSync(join(dir, 'lock.db'))
  try { lock.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE') }
  catch (cause) { lock.close(); throw new Error('Audre is already open with this library. Close the other copy first.', { cause }) }
  return () => lock.close()
}

export function createApp(options: AppOptions) {
  const release = claim(options.dataDir)
  const library = new Library(options.dataDir), models = new ModelStore(options.modelDir ?? join(options.dataDir, 'models', 'kokoro-v1.0'))
  const secretsFile = join(options.dataDir, 'secrets.json')
  const secrets: Record<string, string> = existsSync(secretsFile) ? JSON.parse(readFileSync(secretsFile, 'utf8')) : {}
  const saveSecrets = () => { writeFileSync(`${secretsFile}.tmp`, JSON.stringify(secrets), { mode: 0o600 }); renameSync(`${secretsFile}.tmp`, secretsFile) }

  const kokoro = new KokoroProvider(models, { variant: library.settings().modelVariant })
  const registry = new ProviderRegistry().register(kokoro)
  if (process.platform === 'darwin') registry.register(new MacSystemProvider())
  const addRemote = (p: RemoteProvider) => registry.register(new OpenAiCompatibleProvider({ ...p, apiKey: () => secrets[p.id] }))
  library.settings().remoteProviders.forEach(addRemote)
  options.providers?.forEach(p => registry.register(p))
  const narrator = new Narrator(library, registry), exporter = new Exporter(library, narrator)
  exporter.resume()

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
    if (error instanceof ImportError) return fail(c, 422, 'import_failed', error.message)
    if (error instanceof SpeechError) return fail(c, error.code === 'provider_failed' ? 502 : error.code === 'not_ready' ? 503 : 422, error.code, error.message)
    // Only the stack: messages could contain book text.
    console.error(`[audre] ${c.req.method} ${c.req.path}\n${error.stack?.split('\n').slice(1, 6).join('\n')}`)
    return fail(c, 500, 'internal', 'Something went wrong. Your library was not changed.')
  })
  const api = new Hono()
  api.get('/health', c => c.json({ ok: true, version: VERSION }))
  api.get('/session', c => c.json({ signedIn: door.signedIn(c), passwordRequired: door.required }))
  api.post('/session', async c => door.signIn(c, (await body(c, z.object({ password: z.string().max(1000) }))).password) ? c.json({ signedIn: true }) : fail(c, 401, 'wrong_password', 'That password is not right, or there were too many attempts.'))
  api.delete('/session', c => { door.signOut(c); return c.body(null, 204) })

  api.get('/status', async c => c.json({
    version: VERSION, source: SOURCE_URL, ffmpeg: !!findFfmpeg(), audio: library.audioUsage(),
    model: { selected: kokoro.variant, ready: (await kokoro.health()).ready, installing: install && { variant: install.variant, ...install.progress }, error: installError,
      variants: await Promise.all((Object.keys(VARIANTS) as Variant[]).map(async id => ({ id, label: VARIANTS[id].label, installed: await models.installed(id) }))) },
    providers: await Promise.all(registry.list().map(async p => ({ ...p.info, ...await p.health(), ...(p.info.local ? {} : { charactersThisMonth: library.usage(p.info.id) }) }))),
  }))
  const variant = z.object({ variant: z.enum(['standard', 'high']) })
  api.post('/model', async c => {
    const { variant: wanted } = await body(c, variant)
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
    const { variant: v } = variant.parse(c.req.param())
    if (install) return fail(c, 409, 'busy', 'Wait for the download to finish.')
    if (kokoro.variant === v) await kokoro.unload()
    await models.remove(v); return c.body(null, 204)
  })

  api.get('/voices', async c => c.json(await Promise.all(registry.list().map(async p => ({ provider: p.info, ...await p.health(), voices: await p.voices().catch(() => []) })))))
  const VoiceQuery = z.object({ provider: z.string().max(60), voice: z.string().max(100), rate: z.coerce.number().min(0.5).max(2).default(1) })
  api.get('/voices/sample', async c => {
    const { provider: id, voice, rate } = VoiceQuery.parse(c.req.query()), provider = registry.get(id)
    if (!provider.info.local) return fail(c, 422, 'remote', 'Samples are only made for voices on this device, so listening never costs anything.')
    const { samples, sampleRate } = await narrator.speak('', SAMPLE, 'en', { provider: id, voice, rate }, { signal: c.req.raw.signal })
    return c.body(encodeWav(samples, sampleRate) as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'audio/wav' })
  })

  api.get('/settings', c => c.json(library.settings()))
  // Remote providers change only through /providers, which requires consent.
  api.patch('/settings', async c => { const next = library.saveSettings(await body(c, Settings.omit({ remoteProviders: true, modelVariant: true }).partial().strict())); library.trimAudio(next.audioCacheMegabytes * 1e6); return c.json(next) })
  api.post('/providers', async c => {
    const { apiKey, consent: _, ...input } = await body(c, RemoteProvider.omit({ consentedAt: true }).extend({ apiKey: z.string().max(500).optional(), consent: z.literal(true, 'You must agree that text will be sent to this service.') }))
    const provider: RemoteProvider = { ...input, consentedAt: new Date().toISOString() }
    library.saveSettings({ remoteProviders: [...library.settings().remoteProviders.filter(p => p.id !== provider.id), provider] })
    if (apiKey) { secrets[provider.id] = apiKey; saveSecrets() }
    addRemote(provider); return c.json(provider, 201)
  })
  api.delete('/providers/:id', c => {
    const id = c.req.param('id'), s = library.settings()
    if (!s.remoteProviders.some(p => p.id === id)) throw missing('That service')
    library.saveSettings({ remoteProviders: s.remoteProviders.filter(p => p.id !== id), ...(s.provider === id ? { provider: 'kokoro-local', voice: 'af_heart' } : {}) })
    delete secrets[id]; saveSecrets(); registry.remove(id); return c.body(null, 204)
  })

  api.get('/documents', c => c.json(library.list()))
  api.post('/documents', async c => {
    const name = z.string().min(1).max(255).parse(c.req.query('name')), data = await upload(c, MAX_FILE_BYTES)
    const { summary, existing } = library.add(await importFile({ data, name }), { name, file: data })
    return c.json({ document: summary, existing, warnings: library.content(summary.id)!.warnings }, existing ? 200 : 201)
  })
  api.post('/documents/url', async c => {
    const { url } = await body(c, z.object({ url: z.string().max(2000) })), page = await importUrl(url)
    const { summary, existing } = library.add(page.document, { name: page.name, file: page.file, url: page.url })
    return c.json({ document: summary, existing, warnings: page.document.warnings ?? [] }, existing ? 200 : 201)
  })
  api.post('/documents/text', async c => {
    const { title, text } = await body(c, z.object({ title: z.string().trim().max(200).default(''), text: z.string().min(1).max(20e6) }))
    const data = new TextEncoder().encode(text), name = title || text.trim().split(/\s+/).slice(0, 7).join(' ').slice(0, 80)
    const { summary, existing } = library.add({ ...await importFile({ data, name, format: 'text' }), title: name }, { name: 'pasted.txt', file: data })
    return c.json({ document: summary, existing, warnings: [] }, existing ? 200 : 201)
  })
  api.get('/documents/:id', c => { const summary = book(c); library.opened(summary.id); return c.json({ summary, document: load(summary.id).document, annotations: library.annotations(summary.id) }) })
  api.patch('/documents/:id', async c => { library.update(book(c).id, await body(c, z.object({ title: z.string().trim().min(1).max(300), author: z.string().trim().max(300), tags: z.array(z.string().trim().min(1).max(50)).max(30) }).partial().strict())); return c.json(book(c)) })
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
  api.put('/documents/:id/position', async c => { const d = book(c); library.setPosition(d.id, (await body(c, z.object({ sentence: z.number().int().min(0).max(Math.max(0, d.sentenceCount - 1)) }))).sentence); return c.body(null, 204) })

  const Range = z.object({ kind: z.enum(['bookmark', 'highlight']), sentence: z.number().int().min(0), endSentence: z.number().int().min(0), note: z.string().max(10_000).default('') })
  api.post('/documents/:id/annotations', async c => { const d = book(c), a = await body(c, Range); if (a.endSentence < a.sentence || a.endSentence >= d.sentenceCount) return fail(c, 422, 'invalid_range', 'That passage does not exist.'); return c.json(library.annotate({ ...a, documentId: d.id }), 201) })
  api.patch('/documents/:id/annotations/:annotation', async c => { if (!library.setNote(book(c).id, c.req.param('annotation'), (await body(c, z.object({ note: z.string().max(10_000) }))).note)) throw missing('That note'); return c.body(null, 204) })
  api.delete('/documents/:id/annotations/:annotation', c => { if (!library.removeAnnotation(book(c).id, c.req.param('annotation'))) throw missing('That note'); return c.body(null, 204) })

  api.get('/documents/:id/sentences/:n/audio', async c => {
    const { id } = book(c), { document, sentences } = load(id), ref = sentences[Number(c.req.param('n'))]
    if (!ref) throw missing('That sentence')
    const spoken = await narrator.sentence(id, document, ref, VoiceQuery.parse(c.req.query()), { signal: c.req.raw.signal })
    if (!spoken) return c.body(null, 204)
    const out = new Float32Array(spoken.samples.length + Math.round(pauseAfter(ref) * spoken.sampleRate)); out.set(spoken.samples)
    return c.body(encodeWav(out, spoken.sampleRate) as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'audio/wav', 'X-Audre-Cached': String(spoken.cached) })
  })
  api.delete('/documents/:id/audio', c => { library.purgeAudio(book(c).id); return c.body(null, 204) })
  api.delete('/audio', c => { library.purgeAudio(); return c.body(null, 204) })

  api.get('/exports', c => c.json(library.exports().map(({ options: o, ...e }) => ({ ...e, ...JSON.parse(o) }))))
  api.post('/documents/:id/exports', async c => {
    const d = book(c), o = await body(c, VoiceQuery.extend({ format: z.enum(EXPORT_FORMATS), sections: z.array(z.number().int().min(0)).max(10_000).optional() }))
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

  api.get('/backup', async c => {
    const dir = mkdtempSync(join(options.dataDir, 'backup-')), path = join(dir, 'b.zip')
    try { await writeBackup(library, path) } catch (e) { rmSync(dir, { recursive: true, force: true }); throw e }
    const stream = createReadStream(path); stream.once('close', () => rmSync(dir, { recursive: true, force: true }))
    return c.body(Readable.toWeb(stream) as ReadableStream, 200, { 'Content-Type': 'application/zip', 'Content-Length': String(statSync(path).size), ...attachment(`audre-backup-${new Date().toISOString().slice(0, 10)}.zip`) })
  })
  api.post('/restore', async c => {
    if (!c.req.raw.body) return fail(c, 400, 'empty', 'Choose a backup file.')
    const dir = mkdtempSync(join(options.dataDir, 'backup-')), path = join(dir, 'b.zip')
    try { await pipeline(Readable.fromWeb(c.req.raw.body as never), createWriteStream(path, { mode: 0o600 })); return c.json(await restoreBackup(library, path)) }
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
      const send = found ? target : join(root, 'index.html')
      return file(c, send, MIME[extname(send)] ?? 'application/octet-stream', { 'Cache-Control': found && path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' })
    })
  }
  return { app, library, close: async () => { install?.controller.abort(); await exporter.close(); await kokoro.unload(); library.close(); release() } }
}
