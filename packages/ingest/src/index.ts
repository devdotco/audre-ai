// SPDX-License-Identifier: AGPL-3.0-only
import type { RawDocument } from '@audre/document-format'
import type { BackupPart, RestoreLimits } from '@audre/library'
import { ImportError } from './error.ts'
import { fetchPublic, postPublic, reach, shareLookups, type FetchOptions, type PostOptions } from './fetch.ts'
import type { ParseInput } from './parse.ts'
import { apart, readAt, type Bounds } from './run.ts'
export { serveReader } from './service.ts'

export { ImportError, fetchPublic, postPublic, reach, shareLookups, readAt, type Bounds, type PostOptions }
export { parseFeed, readFeed, type Feed, type FeedEntry } from './feed.ts'
export const MAX_FILE_BYTES = 250e6

/** Parses in a process of its own with a memory cap, a deadline and almost no rights, so a hostile file cannot take the app down. */
export function importFile(input: ParseInput, bounds: Bounds = {}): Promise<RawDocument> {
  if (input.data.length > MAX_FILE_BYTES) return Promise.reject(new ImportError('This file is larger than 250 MB.'))
  if (!input.data.length) return Promise.reject(new ImportError('This file is empty.'))
  return apart<RawDocument>(input, 'document', bounds)
}

/** The books in a backup, a part at a time. Read in the same confined place as any other file from a stranger. */
export const openBackup = (data: Uint8Array, from: number, limits: RestoreLimits & { part?: number }, bounds: Bounds = {}): Promise<BackupPart> => apart<BackupPart>({ backup: data, from, limits }, 'backup', bounds)

export async function importUrl(url: string, options?: FetchOptions, /** How the page is read once it is here. */ read: typeof importFile = importFile): Promise<{ document: RawDocument; url: string; file: Uint8Array; name: string }> {
  const page = await fetchPublic(url, options)
  const last = new URL(page.url).pathname.split('/').filter(Boolean).at(-1) ?? new URL(page.url).hostname
  let name = last
  try { name = decodeURIComponent(last) } catch { /* keep it as written */ }
  const html = /html/i.test(page.type)
  return { document: await read({ data: page.data, name, ...(html ? { format: 'article' as const } : {}) }), url: page.url, file: page.data, name: html ? `${name.replace(/\.html?$/i, '')}.html` : name }
}
