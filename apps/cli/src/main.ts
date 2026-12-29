#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { importFile, importUrl } from '@audre/ingest'
import { ALL_VOICES, KokoroProvider, ModelStore, VARIANTS, type Variant } from '@audre/kokoro'
import { Library, restoreBackup, writeBackup } from '@audre/library'
import { EXPORT_FORMATS, Exporter, exportFile, Narrator, type ExportFormat } from '@audre/narration'
import { dataDirectory, VERSION } from '@audre/server'
import { encodeWav, ProviderRegistry } from '@audre/tts-contract'
import { bench } from './bench.ts'
import { serveMcp } from '@audre/mcp'
import { shelf } from './shelf.ts'

const HELP = `Audre.ai - Free AI Audio Reader

  audre model status | install [standard|high] | remove <standard|high> --yes
  audre voices
  audre speak "Some text" --out speech.wav [--voice af_heart] [--rate 1]
  audre add <file or web address> ...   --scans also reads pictures of pages, in English
  audre list [--json]
  audre export <book id> --format m4b [--out book.m4b] [--chapters 1,2] [--voice af_heart]
  audre remove <book id> --yes
  audre backup <file.zip>          audre restore <file.zip>
  audre mcp [--allow-changes] [--allow-web]   for assistants on this computer
  audre bench [--variant standard] [--threads 4] [--concurrency 1,10,50] [--json]

Books are kept in ${dataDirectory()}
Set AUDRE_DATA_DIR to use another folder.`

const { values: o, positionals: [command, ...args] } = parseArgs({ allowPositionals: true, options: {
  out: { type: 'string', short: 'o' }, voice: { type: 'string' }, rate: { type: 'string', default: '1' }, format: { type: 'string', default: 'm4b' }, chapters: { type: 'string' }, variant: { type: 'string', default: 'standard' },
  threads: { type: 'string' }, concurrency: { type: 'string', default: '1' }, 'allow-changes': { type: 'boolean', default: false }, 'allow-web': { type: 'boolean', default: false }, json: { type: 'boolean', default: false }, scans: { type: 'boolean', default: false }, yes: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h', default: false } } })
class Usage extends Error {}
/** A title from a stranger's file could hold codes that take over the terminal. */
const tame = (text: string) => text.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '')
const need = (value: string | undefined, what: string) => { if (!value) throw new Usage(`Missing ${what}.`); return value }
const variantOf = (v = 'standard'): Variant => { if (!(v in VARIANTS)) throw new Usage('The voice model is "standard" or "high".'); return v as Variant }
const free = (path: string) => { if (existsSync(path) && !o.yes) throw new Usage(`${path} already exists. Add --yes to replace it.`); return path }

async function main(): Promise<void> {
  if (o.help || !command || command === 'help') { console.log(HELP); return }
  const dir = dataDirectory(), models = new ModelStore(process.env.AUDRE_MODEL_DIR ?? join(dir, 'models', 'kokoro-v1.0'))
  if (command === 'model') {
    const [action = 'status', which] = args
    if (action === 'status') { for (const v of Object.keys(VARIANTS) as Variant[]) console.log(`${v.padEnd(9)} ${await models.installed(v) ? 'installed    ' : 'not installed'} ${VARIANTS[v].label}`); return }
    if (action === 'install') { let shown = -1; await models.install(variantOf(which), p => { const n = Math.floor(p.done / p.total * 20) * 5; if (n !== shown) { shown = n; process.stderr.write(`\r${n}%`) } }); process.stderr.write('\n'); console.log('Voice model installed and verified.'); return }
    if (action === 'remove') { if (!o.yes) throw new Usage('This deletes the downloaded voice model. Add --yes to confirm.'); await models.remove(variantOf(need(which, 'which model'))); console.log('Removed.'); return }
    throw new Usage(`Unknown model command "${action}".`)
  }
  if (command === 'voices') { for (const v of ALL_VOICES) console.log(`${v.id.padEnd(13)} ${(v.description ?? '').padEnd(17)} ${v.quality ?? "Audre's own blend"}`); return }
  if (command === 'bench') { await bench(models, { variant: variantOf(o.variant), ...(o.threads ? { threads: Number(o.threads) } : {}), concurrency: o.concurrency.split(',').map(Number).filter(n => n > 0), json: o.json, machine: `${cpus()[0]?.model ?? 'unknown'}, ${cpus().length} cores, ${Math.round(totalmem() / 2 ** 30)} GB` }); return }

  const library = new Library(dir)
  try {
    const settings = library.settings(), kokoro = new KokoroProvider(models, { variant: settings.modelVariant }), registry = new ProviderRegistry().register(kokoro)
    const voice = o.voice ?? (settings.provider === 'kokoro-local' ? settings.voice : 'af_heart'), rate = Number(o.rate)
    const book = (id: string | undefined) => { const found = library.list().filter(d => d.id.startsWith(need(id, 'the book id'))); if (found.length !== 1) throw new Usage(found.length ? 'More than one book matches that id.' : 'No book has that id. Run "audre list".'); return found[0]! }
    switch (command) {
      case 'speak': { const text = need(args.join(' '), 'the text to speak'), out = free(resolve(o.out ?? 'speech.wav')); const r = await kokoro.synthesize({ text, voice, locale: 'en', rate }); writeFileSync(out, encodeWav(r.samples, r.sampleRate)); console.log(`${out}  ${(r.samples.length / r.sampleRate).toFixed(1)} s of audio in ${(r.generationMs / 1000).toFixed(1)} s`); break }
      case 'add': {
        need(args[0], 'a file or web address')
        for (const a of args) {
          const source = /^https?:\/\//.test(a) ? await importUrl(a) : { file: new Uint8Array(readFileSync(a)), name: basename(a) }
          const document = 'document' in source ? source.document : await importFile({ data: source.file, name: source.name, scans: !!o.scans }, { onPage: (done, total) => { process.stderr.write(`\rReading page ${done} of ${total}${done === total ? '\n' : ''}`) } })
          const { summary, existing } = library.add(document, { name: source.name, file: source.file, ...('url' in source ? { url: source.url } : {}) })
          console.log(`${summary.id.slice(0, 8)}  ${tame(summary.title)}${existing ? '  (already in the library)' : ''}`); for (const w of document.warnings ?? []) console.log(`          ${tame(w)}`)
        }
        break
      }
      case 'list': if (o.json) console.log(JSON.stringify(library.list(), null, 2)); else for (const d of library.list()) console.log(`${d.id.slice(0, 8)}  ${tame(d.title)}${d.author ? `, ${tame(d.author)}` : ''}`); break
      case 'export': {
        const d = book(args[0]), format = o.format as ExportFormat
        if (!EXPORT_FORMATS.includes(format)) throw new Usage(`The format is one of ${EXPORT_FORMATS.join(', ')}.`)
        const out = o.out && free(resolve(o.out)), sections = o.chapters?.split(',').map(n => Number(n) - 1), exporter = new Exporter(library, new Narrator(library, registry))
        const { id } = exporter.add(d.id, { provider: 'kokoro-local', voice, rate, format, ...(sections ? { sections } : {}) })
        const timer = setInterval(() => { const j = library.export(id); if (j) process.stderr.write(`\r${j.done} of ${j.total} sentences `) }, 500)
        const stop = () => exporter.cancel(id); process.once('SIGINT', stop)
        await exporter.idle(); clearInterval(timer); process.off('SIGINT', stop); process.stderr.write('\n')
        const job = library.export(id)!
        if (job.status !== 'done') throw new Error(job.error ?? 'Export cancelled. Finished sentences are kept, so running it again continues from there.')
        const target = out ?? free(resolve(job.file!)); copyFileSync(exportFile(library, job), target); library.removeExport(id); console.log(target); break
      }
      case 'remove': { const d = book(args[0]); if (!o.yes) throw new Usage(`This deletes "${tame(d.title)}" with its notes and audio. Add --yes to confirm.`); library.remove(d.id); console.log('Removed.'); break }
      case 'backup': { const out = free(resolve(need(args[0], 'the backup file name'))); await writeBackup(library, out); console.log(out); break }
      case 'restore': { const r = await restoreBackup(library, resolve(need(args[0], 'the backup file'))); console.log(`Added ${r.added}. ${r.skipped} already in the library.`); break }
      case 'mcp': await serveMcp(shelf(library), { changes: o['allow-changes'], web: o['allow-changes'] && o['allow-web'], version: VERSION }); break
      default: throw new Usage(`Unknown command "${command}". Run "audre help".`)
    }
    await kokoro.unload()
  } finally { library.close() }
}
main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exitCode = e instanceof Usage ? 2 : 1 })
