// SPDX-License-Identifier: AGPL-3.0-only
type Source = { sourceName: string; sourceUrl: string | null }
/** Pasted text has no file to read. For anything from an address, the file that came from it was kept. */
export const canReread = (b: Source): boolean => b.sourceName !== 'pasted.txt'
/** How to read the kept file: a web page is searched for its article, as it was the first time. */
export const readAs = (b: Source): { name: string; format?: 'article' } => ({ name: b.sourceName, ...(b.sourceUrl && /\.html$/i.test(b.sourceName) ? { format: 'article' as const } : {}) })
