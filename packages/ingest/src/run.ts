// SPDX-License-Identifier: AGPL-3.0-only
import { Worker } from 'node:worker_threads'
import { ImportError } from './error.ts'

export interface Bounds { /** For the whole file, or for each scanned page. */ timeoutMs?: number; /** Memory it may take, its own and what it holds outside the JavaScript heap. */ megabytes?: number; onPage?: ((done: number, total: number) => void) | undefined; signal?: AbortSignal | undefined }

/** Reads something from a stranger in a thread of its own, which is stopped when it takes too long or too much memory. `gives` names the answer. */
export function apart<T>(input: object, gives: 'document' | 'feed', { timeoutMs = 120_000, megabytes = 1536, onPage, signal }: Bounds = {}): Promise<T> {
  if (signal?.aborted) return Promise.reject(signal.reason as Error)
  return new Promise((resolve, reject) => {
    const file = import.meta.url.endsWith('.ts') ? './worker.ts' : './ingest-worker.js'
    const worker = new Worker(new URL(file, import.meta.url), { workerData: input, resourceLimits: { maxOldGenerationSizeMb: megabytes }, env: {}, stderr: true })
    const late = () => finish(() => reject(new ImportError('This file took too long to read.'))), stop = () => finish(() => reject(signal!.reason as Error))
    let timer = setTimeout(late, timeoutMs)
    // The heap limit does not count unpacked files and pictures, so the whole process is watched too.
    const before = process.memoryUsage.rss(), watch = setInterval(() => { if (process.memoryUsage.rss() - before > megabytes * 1e6) finish(() => reject(new ImportError('This file needs too much memory, so it was not opened.'))) }, 50)
    const finish = (settle: () => void) => { clearTimeout(timer); clearInterval(watch); signal?.removeEventListener('abort', stop); settle(); void worker.terminate() }
    signal?.addEventListener('abort', stop, { once: true })
    worker.on('message', (m: { document?: T; feed?: T; message?: string; detail?: string; scan?: boolean; done?: number; total?: number }) => {
      if (m.total !== undefined) { clearTimeout(timer); timer = setTimeout(late, timeoutMs); onPage?.(m.done!, m.total); return }
      finish(() => { const answer = m[gives]; if (answer) resolve(answer); else reject(Object.assign(new ImportError(m.message, { cause: m.detail }), { scan: !!m.scan })) })
    })
    worker.once('error', cause => finish(() => reject(new ImportError('This file could not be read.', { cause }))))
  })
}
