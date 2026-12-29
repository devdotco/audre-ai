// SPDX-License-Identifier: AGPL-3.0-only
import { Worker } from 'node:worker_threads'
import type { RawDocument } from '@audre/document-format'
import { ImportError } from './error.ts'
import { fetchPublic, postPublic, reach, type FetchOptions, type PostOptions } from './fetch.ts'
import type { ParseInput } from './parse.ts'

export { ImportError, fetchPublic, postPublic, reach, type PostOptions }
export { parseFeed, readFeed, type Feed, type FeedEntry } from './feed.ts'
export const MAX_FILE_BYTES = 250e6

/** Parses in a worker with a memory cap and a deadline, so a hostile file cannot take the app down. */
export function importFile(input: ParseInput, { timeoutMs = 120_000, onPage, signal }: { /** For the whole file, or for each scanned page. */ timeoutMs?: number; onPage?: ((done: number, total: number) => void) | undefined; signal?: AbortSignal | undefined } = {}): Promise<RawDocument> {
  if (input.data.length > MAX_FILE_BYTES) return Promise.reject(new ImportError('This file is larger than 250 MB.'))
  if (!input.data.length) return Promise.reject(new ImportError('This file is empty.'))
  if (signal?.aborted) return Promise.reject(signal.reason as Error)
  return new Promise((resolve, reject) => {
    const file = import.meta.url.endsWith('.ts') ? './worker.ts' : './ingest-worker.js'
    const worker = new Worker(new URL(file, import.meta.url), { workerData: input, resourceLimits: { maxOldGenerationSizeMb: 1536 }, env: {}, stderr: true })
    const late = () => finish(() => reject(new ImportError('This file took too long to read.'))), stop = () => finish(() => reject(signal!.reason as Error))
    let timer = setTimeout(late, timeoutMs)
    const finish = (settle: () => void) => { clearTimeout(timer); signal?.removeEventListener('abort', stop); settle(); void worker.terminate() }
    signal?.addEventListener('abort', stop, { once: true })
    worker.on('message', (m: { document?: RawDocument; message?: string; detail?: string; scan?: boolean; done?: number; total?: number }) => {
      if (m.total !== undefined) { clearTimeout(timer); timer = setTimeout(late, timeoutMs); onPage?.(m.done!, m.total); return }
      finish(() => { if (m.document) resolve(m.document); else reject(Object.assign(new ImportError(m.message, { cause: m.detail }), { scan: !!m.scan })) })
    })
    worker.once('error', cause => finish(() => reject(new ImportError('This file could not be read.', { cause }))))
  })
}

export async function importUrl(url: string, options?: FetchOptions): Promise<{ document: RawDocument; url: string; file: Uint8Array; name: string }> {
  const page = await fetchPublic(url, options)
  const last = new URL(page.url).pathname.split('/').filter(Boolean).at(-1) ?? new URL(page.url).hostname
  let name = last
  try { name = decodeURIComponent(last) } catch { /* keep it as written */ }
  const html = /html/i.test(page.type)
  return { document: await importFile({ data: page.data, name, ...(html ? { format: 'article' as const } : {}) }), url: page.url, file: page.data, name: html ? `${name.replace(/\.html?$/i, '')}.html` : name }
}
