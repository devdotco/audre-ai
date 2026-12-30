// SPDX-License-Identifier: AGPL-3.0-only
/** Opens files and makes speech, away from the web server. Runs as a separate process with no public address. */
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { canReread, listSentences, NORMALIZER_VERSION, readAs, READER_VERSION, sha256, splitLong, type AudreDocument, type SentenceRef } from '@audre/document-format'
import { ImportError, importFile, importUrl, openBackup } from '@audre/ingest'
import { sweepConnections } from './connections.ts'
import { sweepSafety } from './safety.ts'
import { Library, SyncBook, writeBackup, type BackupPart } from '@audre/library'
import { buildAudiobook, combine, pauseAfter, SAMPLE, spokenText, textDocument, tidy, trim, type Take } from '@audre/narration'
import { cacheKey, decodeWav, encodeWav, SpeechError, type SpeechProvider } from '@audre/tts-contract'
import { CloudError, noRoom } from './accounts.ts'
import { NotTaken, type Hooks } from './hooks.ts'
import type { Figures } from './figures.ts'
import type { Job, Jobs, Kind } from './jobs.ts'
import type { OwnVoice, Services } from './services.ts'
import { PROVIDER, type Ledger, type Store } from './store.ts'

export interface Limits { hours: number; storageGigabytes: number }
export interface WorkerOptions { store: Store; jobs: Jobs; ledger: Ledger; engine: SpeechProvider; hooks?: Hooks | undefined; services?: Services | undefined; figures?: Figures | undefined; limits: (account: string) => Promise<Limits>; /** How often to clean up, in milliseconds. */ sweepEvery?: number; /** Scanned pages each account may have read in a month. */ scanPages?: number }
export interface HostedVoice { voice: string; rate: number; /** One the person connected, in place of ours. */ service?: string }
/** What a job says about its voice. */
export const withVoice = (voice: HostedVoice) => voice.service ? { voice, outside: true } : { voice }
/** Megabytes one file may take while it is opened. The voice needs its share of the same container. */
const MEMORY = 900, PER_SECOND = 15.9, SCAN_PAGES = 600

export function speechKey(account: string, engine: string, text: string, locale: string, { voice, rate, service }: HostedVoice): string { return cacheKey({ tenant: account, provider: service ?? PROVIDER, engineVersion: engine, voice, locale, rate, normalizerVersion: NORMALIZER_VERSION, text }) }

/** One sentence of ours in each voice. It holds nobody's text, so everyone shares it and it is never counted. */
export const sampleName = (engine: string, voice: string) => `a/00000000-0000-0000-0000-000000000000/sample/${sha256(`${engine} ${voice}`)}.wav`

export class Worker {
  readonly #o: WorkerOptions; readonly #running = new Set<Promise<void>>(); readonly #documents = new Map<string, Promise<AudreDocument>>()
  #closed = false; #wake = () => {}; readonly #active = new Set<AbortController>()
  /** The engine makes one piece at a time. Someone listening goes ahead of an audiobook. */
  #busy = false; readonly #line: { now: boolean; go: () => void }[] = []
  constructor(options: WorkerOptions) { this.#o = options }

  /** Each lane takes its own kinds, so a long audiobook never holds up a listener or an import. */
  start(): void { for (const kinds of [['speech'], ['say'], ['import'], ['backup', 'restore'], ['export'], ['scan'], ['notify']] as Kind[][]) this.#lane(kinds); for (const kinds of [['speech'], ['speech'], ['say'], ['export'], ['export']] as Kind[][]) if (this.#o.services) this.#lane(kinds, undefined, true); this.#lane(['import'], undefined, true); this.#lane([], async () => { await this.#o.store.sweep(); await this.#o.ledger.sweep(); await this.#o.jobs.sweep(); await sweepConnections(this.#o.store.db); await sweepSafety(this.#o.store.db); await this.#o.figures?.count() }) }
  #lane(kinds: Kind[], chore?: () => Promise<void>, outside = false): void {
    const run = async () => {
      while (!this.#closed) {
        try {
          if (chore) { await chore(); await this.#pause(this.#o.sweepEvery ?? 5000); continue }
          const job = await this.#o.jobs.take(kinds, outside)
          if (job) await this.#do(job); else await this.#pause(1000)
        } catch (e) { console.error(`[audre] worker: ${(e as Error).stack?.split('\n').slice(1, 4).join(' ')}`); await this.#pause(2000) }
      }
    }
    const work = run(); this.#running.add(work); void work.finally(() => this.#running.delete(work))
  }
  readonly #sleepers = new Set<() => void>()
  #pause(ms: number): Promise<void> { this.#listenOnce(); return new Promise(r => { const done = () => { clearTimeout(t); this.#sleepers.delete(done); r() }, t = setTimeout(done, ms); this.#sleepers.add(done) }) }
  #listenOnce(): void { if (this.#heard) return; this.#heard = this.#o.jobs.onNew(() => this.#wake()); this.#wake = () => { for (const s of [...this.#sleepers]) s() } }
  #heard: (() => void) | undefined
  /** Unfinished work goes back in the queue and another worker, or the next start, picks it up. */
  async close(): Promise<void> { this.#closed = true; await this.#o.figures?.save(); for (const c of this.#active) c.abort(); this.#wake(); for (const s of [...this.#sleepers]) s(); await Promise.all(this.#running); this.#heard?.() }

  async #do(job: Job): Promise<void> {
    const stop = new AbortController(), { jobs } = this.#o; this.#active.add(stop)
    const beat = setInterval(() => void jobs.keep(job).then(mine => { if (!mine) stop.abort() }, () => {}), 5000)
    try {
      const { result, bytes } = await this.#work(job, stop.signal)
      if ((job.kind === 'import' || job.kind === 'scan') && !(result as { existing?: boolean }).existing) this.#o.figures?.add('added')
      if (!await jobs.finish(job, result, bytes) && job.kind === 'export') await this.#o.store.objects.removeAll(exportFolder(this.#o.store, job))
    } catch (e) {
      if (stop.signal.aborted) { if (this.#closed) await jobs.giveBack(job); return }
      const known = e instanceof CloudError ? e : e instanceof ImportError ? new CloudError(422, e.scan ? 'scanned' : 'import_failed', e.message) : e instanceof SpeechError && ['invalid_input', 'unknown_voice'].includes(e.code) ? new CloudError(422, e.code, e.message) : e
      // Only where it happened. The message could contain someone's text.
      if (!(known instanceof CloudError || known instanceof NotTaken)) console.error(`[audre] ${job.kind} ${job.id} failed: ${(e as Error).stack?.split('\n').slice(1, 4).join(' ')}`)
      if (known instanceof CloudError && (job.kind === 'import' || job.kind === 'scan')) this.#o.figures?.add('not added')
      await jobs.fail(job, known)
    } finally { clearInterval(beat); this.#active.delete(stop) }
  }

  async #work(job: Job, signal: AbortSignal): Promise<{ result: unknown; bytes?: number }> {
    const { store, jobs, limits } = this.#o, account = job.accountId, most = async () => (await limits(account)).storageGigabytes * 1e9
    switch (job.kind) {
      case 'speech': {
        if (job.input.sample) {
          const { samples, sampleRate } = await this.#turn(true, () => this.#o.engine.synthesize({ text: SAMPLE, voice: job.input.sample, locale: 'en', rate: 1, signal }))
          await store.objects.put(sampleName(this.#o.engine.engineVersion(), job.input.sample), encodeWav(tidy(samples, sampleRate), sampleRate), 'audio/wav'); return { result: null }
        }
        const { sentence, voice } = job.input as { sentence: number; voice: HostedVoice }, document = await this.#document(account, job.documentId!), ref = listSentences(document)[sentence]
        if (!ref) throw new CloudError(404, 'not_found', 'That sentence was not found.')
        await this.#speak(account, job.documentId!, document, ref, voice, true, signal); return { result: null }
      }
      case 'say': {
        // The text is in a file of its own, never in the job, and is deleted with the sound.
        const { voice } = job.input as { voice: HostedVoice }, { ledger } = this.#o, own = await this.#own(account, voice), folder = sayFolder(account, job.id), text = await store.objects.get(`${folder}text`); if (!text) throw new CloudError(422, 'nothing', 'The text did not arrive. Try again.')
        const document = textDocument(text.toString('utf8')), settings = await store.settings(account), parts = listSentences(document).flatMap(ref => { const said = spokenText(ref, document.language, settings); return said === null ? [] : [{ ref, said }] }), key = `say ${job.id}`, characters = parts.reduce((n, p) => n + p.said.length, 0); let ms = 0
        if (!parts.length) throw new CloudError(422, 'nothing_to_say', 'There is nothing to say in that text.')
        // A person's own service costs us no speech, but still needs a place here.
        const { hours } = await limits(account); if (own && !hours) throw noRoom(0)
        if (!own) await ledger.hold(account, key, Math.ceil(characters / PER_SECOND / voice.rate * 1000), characters, hours * 3_600_000)
        try {
          for (const [i, { ref, said }] of parts.entries()) {
            const { samples, sampleRate } = await this.#make(account, said, document.language, voice, false, signal, own), out = new Float32Array(samples.length + (i < parts.length - 1 ? Math.round(pauseAfter(ref) * sampleRate) : 0)); out.set(samples)
            await store.objects.put(`${folder}${i}`, encodeWav(out, sampleRate), 'audio/wav'); ms += samples.length / sampleRate * 1000
            if (!await jobs.progress(job, i + 1, parts.length)) {
              // If the folder was cleared before this part was written, it is cleared again now. If only the lease was lost, it is not touched.
              await store.db.pool.query('UPDATE deletions SET created_at = now(), again = false WHERE prefix = $1 AND again', [folder]); throw new CloudError(409, 'cancelled', 'That was cancelled.')
            }
          }
          if (!own) await ledger.use(account, key, Math.round(ms), characters); return { result: { parts: parts.length } }
        } catch (e) {
          // Someone who stops half way has used what was made. A fault of ours costs nothing.
          const left = ms > 0 && ((signal.aborted && !this.#closed) || (e instanceof CloudError && e.code === 'cancelled'))
          if (!own) await (left ? ledger.use(account, key, Math.round(ms), characters) : ledger.release(account, key)).catch(() => {}); throw e
        }
      }
      case 'notify': await this.#o.hooks?.deliver(job); return { result: null }
      case 'import': {
        if (job.input.reread) {
          const id: string = job.input.reread, book = await store.get(account, id), file = await store.objects.get(`${store.folder(account, id)}original`); if (!file) throw new CloudError(404, 'not_found', 'The original file was not found.')
          const raw = await this.#read({ data: new Uint8Array(file), ...readAs(book) }); return { result: { id, existing: true, updated: await store.reread(account, id, raw, await most()), warnings: raw.warnings ?? [] } }
        }
        const { name, url, title, format } = job.input as { name: string; url?: string; title?: string; format?: 'text' }, incoming = `a/${account}/in/${job.id}`
        const page = url ? await importUrl(url, { maxBytes: 100e6, timeoutMs: 60_000 }, input => this.#read(input)) : undefined, file = page?.file ?? await store.objects.get(incoming)
        if (!file) throw new CloudError(422, 'import_failed', 'The upload did not arrive. Try again.')
        const raw = page?.document ?? await this.#read({ data: new Uint8Array(file), name: title ?? name, ...(format ? { format } : {}) }); await jobs.claimed(job)
        const added = await store.add(account, title ? { ...raw, title } : raw, { name: page?.name ?? name, file: new Uint8Array(file), url: page?.url }, await most(), undefined, signal)
        // A file that is already here may be read better now than when it came.
        const updated = added.existing && !url && !format && !added.summary.sourceUrl && canReread(added.summary) && extname(added.summary.sourceName) === extname(name) && await store.reread(account, added.summary.id, raw, await most())
        await store.objects.removeAll(incoming); return { result: { id: added.summary.id, existing: added.existing, updated, warnings: raw.warnings ?? [], ...(raw.unread ? { unread: raw.unread } : {}) } }
      }
      case 'scan': {
        const { name } = job.input as { name: string }, incoming = `a/${account}/in/${job.id}`, file = await store.objects.get(incoming), { ledger, scanPages = SCAN_PAGES } = this.#o; if (!file) throw new CloudError(422, 'import_failed', 'The upload did not arrive. Try again.')
        // The number of pages is known only once the file is open, so the allowance is checked then.
        const stop = new AbortController(), refuse = (e: unknown) => stop.abort(e); let read = 0, held: Promise<void> | undefined, told: Promise<unknown> = Promise.resolve()
        try {
          const raw = await importFile({ data: new Uint8Array(file), name, scans: true }, { megabytes: MEMORY, signal: AbortSignal.any([signal, stop.signal]), onPage: (done, total) => {
            read = done; held ??= ledger.holdPages(account, job.id, total, scanPages); held.catch(refuse)
            told = told.then(async () => { if (!await jobs.progress(job, done, total)) refuse(new CloudError(409, 'cancelled', 'That was cancelled.')) }).catch(() => {})
          } })
          await held; await told; await jobs.claimed(job)
          const added = await store.add(account, raw, { name, file: new Uint8Array(file) }, await most(), undefined, signal, true)
          await store.objects.removeAll(incoming); return { result: { id: added.summary.id, existing: added.existing, warnings: raw.warnings ?? [] } }
        } catch (e) { await held?.then(() => ledger.usePages(account, job.id, read), () => {}); throw stop.signal.aborted ? stop.signal.reason : e }
      }
      case 'export': {
        const options = job.input, document = await this.#document(account, job.documentId!), { title, author } = await store.get(account, job.documentId!), dir = mkdtempSync(join(tmpdir(), 'audre-export-'))
        try {
          let told = 0
          const file = await buildAudiobook({ document, title, author, options: { ...options, provider: options.service ?? PROVIDER }, dir, signal, speak: s => this.#speak(account, job.documentId!, document, s, options, false, signal),
            progress: async (done, total) => { if (done !== total && Date.now() - told < 500) return; told = Date.now(); if (!await jobs.progress(job, done, total)) throw new CloudError(409, 'cancelled', 'That was cancelled.') } })
          const folder = exportFolder(store, job), bytes = statSync(join(dir, file)).size
          if (await store.storage(account) + bytes > await most()) throw noRoom(await most())
          await store.objects.put(`${folder}audio`, { path: join(dir, file) }); await store.objects.put(`${folder}timings`, readFileSync(join(dir, 'timings.json')), 'application/json')
          return { result: { file }, bytes }
        } finally { rmSync(dir, { recursive: true, force: true }) }
      }
      case 'backup': {
        // Through a real local library, so a backup moves between this service and a person's own computer.
        const dir = mkdtempSync(join(tmpdir(), 'audre-backup-')), library = new Library(dir), path = join(dir, 'b.zip'), object = `a/${account}/in/${job.id}`
        try {
          for (const d of job.input.book ? [await store.get(account, job.input.book)] : await store.list(account)) {
            signal.throwIfAborted(); const folder = store.folder(account, d.id), get = async (n: string) => (await store.objects.get(folder + n))!
            const text = await get('text'), file = await get('original'), assets = await store.db.as(account, async q => (await q.query('SELECT name, mime FROM assets WHERE document_id = $1', [d.id])).rows as { name: string; mime: string }[]), cover = await store.db.as(account, async q => (await q.query('SELECT cover FROM documents WHERE id = $1', [d.id])).rows[0]?.cover as string | null)
            const blobs: { name: string; mime: string; hash: string }[] = []; for (const a of assets) blobs.push({ ...a, hash: library.putBlob(await store.objects.get((await store.asset(account, d.id, a.name)).object) ?? new Uint8Array()) })
            library.transaction(() => {
              library.insertDocument({ id: d.id, revision: d.revision, title: d.title, author: d.author, language: d.language, source_name: d.sourceName, source_url: d.sourceUrl, content_hash: library.putBlob(text), file_hash: library.putBlob(file), cover, sentence_count: d.sentenceCount, character_count: d.characterCount, created_at: d.createdAt, opened_at: d.openedAt, folder: d.folder, reading: d.older ? 1 : READER_VERSION })
              for (const a of blobs) library.addAsset({ document_id: d.id, name: a.name, mime: a.mime, hash: a.hash })
            })
            library.update(d.id, { tags: d.tags }, ''); library.setPosition(d.id, d.position); for (const a of await store.annotations(account, d.id)) library.annotate(a)
          }
          await writeBackup(library, path, job.input.book); await jobs.replace(job); await store.objects.put(object, { path }); return { result: null }
        } finally { library.close(); rmSync(dir, { recursive: true, force: true }) }
      }
      case 'restore': {
        // The zip is a stranger's file like any other, so it is opened where books are.
        const object = `a/${account}/in/${job.id}`, file = await store.objects.get(object); if (!file) throw new CloudError(422, 'bad_backup', 'The upload did not arrive. Try again.')
        await jobs.claimed(job); let added = 0, skipped = 0
        for (let from: number | null = 0; from !== null;) {
          const part: BackupPart = await this.#apart(() => openBackup(file, from!, { total: 400e6, manifest: 20e6 }, { megabytes: MEMORY, signal })).catch((e: unknown) => { throw e instanceof ImportError ? new CloudError(422, 'bad_backup', /backup/.test(e.message) ? e.message : 'This backup could not be read.') : e })
          if (part.next !== null && part.next <= from) throw new CloudError(422, 'bad_backup', 'This backup could not be read.')
          for (const d of part.books) {
            signal.throwIfAborted(); const sync = SyncBook.safeParse(d.sync), cover = d.assets.find(a => a.name === d.cover)
            const r = await store.add(account, { title: d.title, author: d.author, language: d.language, sections: d.sections, warnings: d.warnings, assets: d.assets, reading: d.reading, ...(cover ? { cover } : {}) }, { name: d.name, file: d.file, url: d.url && /^https?:/i.test(d.url) ? d.url : undefined }, await most(), undefined, signal).catch((e: unknown) => { if (e instanceof CloudError && e.code === 'blocked') return undefined; throw e })
            // One blocked book must not keep the others out.
            if (!r || r.existing) { skipped++; continue }
            added++; await store.update(account, r.summary.id, { tags: d.tags, folder: d.folder }, null)
            // Places and notes count sentences. They only carry over if the sentences came out the same.
            if (sync.success && r.summary.sentenceCount === sync.data.sentenceCount) await store.mergeSync(account, [{ ...sync.data, revision: r.summary.revision, detailsAt: '' }])
          }
          from = part.next
        }
        await store.objects.removeAll(object); return { result: { added, skipped } }
      }
    }
  }
  /** Opens one file at a time, so that two hostile ones cannot use up the memory together. Scans have a turn of their own. */
  #opening: Promise<unknown> = Promise.resolve()
  #apart<T>(open: () => Promise<T>): Promise<T> { const mine = this.#opening.then(open); this.#opening = mine.catch(() => {}); return mine }
  #read(input: Parameters<typeof importFile>[0]): ReturnType<typeof importFile> { return this.#apart(() => importFile(input, { megabytes: MEMORY })) }
  #document(account: string, id: string): Promise<AudreDocument> {
    const key = `${account}/${id}`; let d = this.#documents.get(key)
    if (!d) { d = this.#o.store.content(account, id); d.catch(() => this.#documents.delete(key)); if (this.#documents.size >= 16) this.#documents.delete(this.#documents.keys().next().value!); this.#documents.set(key, d) }
    return d
  }
  /** Makes a sentence, or finds it. The allowance is held first and given back if the work fails. */
  async #speak(account: string, id: string, document: AudreDocument, ref: SentenceRef, voice: HostedVoice, now: boolean, signal: AbortSignal): Promise<{ samples: Float32Array; sampleRate: number } | null> {
    const { store, ledger, engine, limits } = this.#o, text = spokenText(ref, document.language, await store.settings(account)); if (text === null) return null
    const own = await this.#own(account, voice), key = speechKey(account, (own?.speech ?? engine).engineVersion(), text, document.language, voice), made = await store.speech(account, id, key); if (made) return decodeWav(made)
    if (own) {
      if (!(await limits(account)).hours) throw noRoom(0)
      const { samples, words, sampleRate } = await this.#make(account, text, document.language, voice, now, signal, own), wav = encodeWav(samples, sampleRate, words); await store.saveSpeech(account, id, key, wav); return { samples: decodeWav(wav).samples, sampleRate }
    }
    await ledger.hold(account, key, Math.ceil(text.length / PER_SECOND / voice.rate * 1000), text.length, (await limits(account)).hours * 3_600_000)
    try {
      const { samples, words, sampleRate } = await this.#make(account, text, document.language, voice, now, signal), wav = encodeWav(samples, sampleRate, words); await store.saveSpeech(account, id, key, wav); await ledger.use(account, key, Math.round(samples.length / sampleRate * 1000), text.length)
      return { samples: decodeWav(wav).samples, sampleRate }
    } catch (e) { await ledger.release(account, key).catch(() => {}); throw e }
  }
  async #own(account: string, voice: HostedVoice): Promise<OwnVoice | undefined> {
    if (!voice.service) return undefined
    const own = await this.#o.services?.find(account, voice.service); if (!own) throw new CloudError(422, 'unknown_voice', 'That voice service was removed. Choose another voice.'); return own
  }
  /** Asks a person's own service. A failure ends the job at once: trying again could cost them twice. */
  async #ask(account: string, { config, speech }: OwnVoice, text: string, locale: string, { voice, rate }: HostedVoice, signal: AbortSignal) {
    await this.#o.services!.reserve(account, config, text.length)
    try { return await speech.synthesize({ text, voice, locale, rate, signal }) } catch (e) { signal.throwIfAborted(); throw new CloudError(502, 'service_failed', e instanceof SpeechError ? e.message : `${config.name} did not send sound that Audre can use.`) }
  }
  async #make(account: string, text: string, locale: string, voice: HostedVoice, now: boolean, signal: AbortSignal, own?: OwnVoice) {
    const engine = own?.speech ?? this.#o.engine, takes: Take[] = []; let sampleRate = 0
    for (const part of splitLong(text, engine.info.maxInputCharacters)) { const r = own ? await this.#ask(account, own, part, locale, voice, signal) : await this.#turn(now, () => { signal.throwIfAborted(); return engine.synthesize({ text: part, voice: voice.voice, locale, rate: voice.rate, signal }) }); sampleRate = r.sampleRate; takes.push(trim(part, r.samples, sampleRate, r.words)) }
    return { ...combine(text, takes, sampleRate), sampleRate }
  }
  async #turn<T>(now: boolean, work: () => Promise<T>): Promise<T> {
    if (this.#busy) await new Promise<void>(go => { this.#line.push({ now, go }) })
    this.#busy = true
    try { return await work() } finally { const at = this.#line.findIndex(l => l.now), next = this.#line.splice(Math.max(at, 0), 1)[0]; if (next) next.go(); else this.#busy = false }
  }
}
export const sayFolder = (account: string, job: string) => `a/${account}/say/${job}/`
export const exportFolder = (store: Store, job: Pick<Job, 'accountId' | 'documentId' | 'id'>) => `${store.folder(job.accountId, job.documentId!)}export/${job.id}/`
