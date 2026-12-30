// SPDX-License-Identifier: AGPL-3.0-only
/** Reads files from strangers where they can do the least harm: in a thread with limits, inside a process that may only read this program's own code. A server can put that process in a container of its own, see service.ts. */
import { fork } from 'node:child_process'
import { existsSync } from 'node:fs'
import { connect } from 'node:net'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { ImportError } from './error.ts'
import { frames, isAnswer, pack } from './wire.ts'

export interface Bounds { /** For the whole file, or for each scanned page. */ timeoutMs?: number; /** Memory it may take, its own and what it holds outside the JavaScript heap. */ megabytes?: number; onPage?: ((done: number, total: number) => void) | undefined; signal?: AbortSignal | undefined }
export type Kind = 'document' | 'feed' | 'backup'
/** Between the part that asks and the part that reads. */
export interface Job { input: object; gives: Kind; timeoutMs?: number | undefined; megabytes?: number | undefined }
export type Reply = { total: number; done: number } | { answer: unknown } | { failed: string; detail?: string; scan?: boolean }

const DAMAGED = 'This file could not be read.', HEAVY = 'This file needs too much memory, so it was not opened.', LATE = 'This file took too long to read.'
export const failure = (e: unknown): Reply => e instanceof ImportError ? { failed: e.message, scan: e.scan, ...(e.cause ? { detail: e.cause instanceof Error ? e.cause.stack ?? '' : String(e.cause) } : {}) } : { failed: DAMAGED, detail: (e as Error)?.stack ?? '' }
const thrown = (r: { failed: string; detail?: string; scan?: boolean }) => Object.assign(new ImportError(r.failed, { cause: r.detail }), { scan: !!r.scan })

let socket: string | undefined
/** Everything is read by the service at this address from now on, and never here. */
export function readAt(path: string | undefined): void { socket = path }

/** `gives` names the answer. */
export function apart<T>(input: object, gives: Kind, bounds: Bounds = {}): Promise<T> {
  if (bounds.signal?.aborted) return Promise.reject(bounds.signal.reason as Error)
  // The desktop app cannot start a second Node, so there the thread alone has to do.
  return socket ? overSocket(socket, input, gives, bounds) : process.versions['electron'] ? inThread(input, gives, bounds) : inProcess(input, gives, bounds)
}

/** Only this program's own code may be read. Nothing may be written, and no other program started. */
export function permissions(): string[] {
  const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '../../..')
  const code = existsSync(join(root, 'pnpm-workspace.yaml')) ? [join(root, 'packages') + sep, join(root, 'node_modules') + sep, join(root, 'package.json')] : [here + sep]
  return ['--permission', ...code.map(p => `--allow-fs-read=${p}`), '--allow-worker', '--allow-addons', '--disallow-code-generation-from-strings', '--no-warnings']
}
export function inProcess<T>(input: object, gives: Kind, { onPage, signal, timeoutMs, megabytes }: Bounds = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    // Without the environment, so it cannot know a password or key. Windows needs this one name to start anything.
    const child = fork(new URL('./host.ts', import.meta.url), [], { execArgv: permissions(), env: process.env['SystemRoot'] ? { SystemRoot: process.env['SystemRoot'] } : {}, serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
    const stop = () => finish(() => reject(signal!.reason as Error)); let ended = false
    const finish = (settle: () => void) => { if (ended) return; ended = true; signal?.removeEventListener('abort', stop); settle(); child.kill('SIGKILL') }
    signal?.addEventListener('abort', stop, { once: true })
    child.on('message', (r: Reply) => { if ('total' in r) onPage?.(r.done, r.total); else finish(() => 'answer' in r ? resolve(r.answer as T) : reject(thrown(r))) })
    child.once('error', cause => finish(() => reject(new ImportError(DAMAGED, { cause }))))
    // The system stops a process when memory runs out before our own watch sees it.
    child.once('exit', (_, by) => finish(() => reject(new ImportError(by ? HEAVY : DAMAGED))))
    child.send({ input, gives, timeoutMs, megabytes } satisfies Job, e => { if (e) finish(() => reject(new ImportError(DAMAGED, { cause: e }))) })
  })
}

function overSocket<T>(path: string, input: object, gives: Kind, { onPage, signal, timeoutMs = 120_000, megabytes }: Bounds): Promise<T> {
  return new Promise((resolve, reject) => {
    const line = connect(path), stop = () => finish(() => reject(signal!.reason as Error)), wait = () => { clearTimeout(timer); timer = setTimeout(() => finish(() => reject(new ImportError(LATE))), timeoutMs + 15_000) }
    let timer: NodeJS.Timeout | undefined, ended = false
    const finish = (settle: () => void) => { if (ended) return; ended = true; clearTimeout(timer); signal?.removeEventListener('abort', stop); settle(); line.destroy() }
    signal?.addEventListener('abort', stop, { once: true }); wait()
    line.on('data', frames(value => {
      // The other side handles hostile files, so what it says is checked like anything else from outside.
      const r = value as Reply
      if (typeof r !== 'object' || r === null) finish(() => reject(new ImportError(DAMAGED)))
      else if ('total' in r) { wait(); if (Number.isSafeInteger(r.done) && Number.isSafeInteger(r.total)) onPage?.(r.done, r.total) }
      else if ('answer' in r && isAnswer(r.answer, gives)) finish(() => resolve(r.answer as T))
      else finish(() => reject('failed' in r && typeof r.failed === 'string' ? thrown({ failed: r.failed.slice(0, 500), scan: r.scan === true, detail: String(r.detail ?? '').slice(0, 5000) }) : new ImportError(DAMAGED)))
    }, () => finish(() => reject(new ImportError(DAMAGED)))))
    line.once('connect', () => { for (const part of pack({ input, gives, timeoutMs, megabytes })) line.write(part) })
    // Not the file's fault, so it is a plain error and the work is tried again.
    line.once('error', cause => finish(() => reject(new Error('The file reader cannot be reached.', { cause })))); line.once('close', () => finish(() => reject(new ImportError(HEAVY))))
  })
}

/** A thread that is stopped when it takes too long or too much memory. */
export function inThread<T>(input: object, gives: Kind, { timeoutMs = 120_000, megabytes = 1536, onPage, signal }: Bounds = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const file = import.meta.url.endsWith('.ts') ? './worker.ts' : './ingest-worker.js'
    const worker = new Worker(new URL(file, import.meta.url), { workerData: input, resourceLimits: { maxOldGenerationSizeMb: megabytes }, env: {}, stderr: true })
    const late = () => finish(() => reject(new ImportError(LATE))), stop = () => finish(() => reject(signal!.reason as Error))
    let timer = setTimeout(late, timeoutMs)
    // The heap limit does not count unpacked files and pictures, so the whole process is watched too.
    // The peak counts too: a busy Mac packs memory away, so what is in use looks small, and a short rise can fall between two looks. An older peak is not this file's.
    const peak = () => process.resourceUsage().maxRSS * 1024, before = process.memoryUsage.rss(), old = peak()
    const watch = setInterval(() => { const now = peak(); if (Math.max(process.memoryUsage.rss(), now > old ? now : 0) - before > megabytes * 1e6) finish(() => reject(new ImportError(HEAVY))) }, 50)
    const finish = (settle: () => void) => { clearTimeout(timer); clearInterval(watch); signal?.removeEventListener('abort', stop); settle(); void worker.terminate() }
    signal?.addEventListener('abort', stop, { once: true })
    worker.on('message', (m: { document?: T; feed?: T; backup?: T; message?: string; detail?: string; scan?: boolean; done?: number; total?: number }) => {
      if (m.total !== undefined) { clearTimeout(timer); timer = setTimeout(late, timeoutMs); onPage?.(m.done!, m.total); return }
      finish(() => { const answer = m[gives]; if (answer) resolve(answer); else reject(Object.assign(new ImportError(m.message, { cause: m.detail }), { scan: !!m.scan })) })
    })
    worker.once('error', cause => finish(() => reject(new ImportError(DAMAGED, { cause }))))
  })
}
