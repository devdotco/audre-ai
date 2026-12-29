// SPDX-License-Identifier: AGPL-3.0-only
/**
 * What two copies of a library tell each other. Both sides run the same merge: for each thing, the newest change wins,
 * so the order in which devices report does not matter. Books are matched by their text, never by name.
 */
import { z } from 'zod'

/** Empty means "never changed by a person", which loses to any real change. */
const at = z.union([z.literal(''), z.iso.datetime({ precision: 3 })]), sentence = z.number().int().min(0).max(1e7)
export const SyncNote = z.object({ id: z.uuid(), kind: z.enum(['bookmark', 'highlight']), sentence, endSentence: sentence, note: z.string().max(20_000), createdAt: z.iso.datetime({ precision: 3 }), updatedAt: z.iso.datetime({ precision: 3 }), removed: z.boolean() })
export const SyncBook = z.object({
  id: z.uuid(), revision: z.string().regex(/^[0-9a-f]{64}$/), sentenceCount: sentence,
  title: z.string().max(1000), author: z.string().max(1000), tags: z.array(z.string().max(100)).max(100), detailsAt: at,
  /** Missing when the other side is too old to know about folders. Then nothing moves. */ folder: z.string().max(100).optional(),
  position: sentence, positionAt: at, notes: z.array(SyncNote).max(50_000),
})
export const SyncBooks = z.object({ books: z.array(SyncBook).max(20_000) })
export type SyncBooks = z.infer<typeof SyncBooks>
export type SyncNote = z.infer<typeof SyncNote>
export type SyncBook = z.infer<typeof SyncBook>
export interface SyncChange { details: boolean; position: boolean; notes: SyncNote[] }

/** The parts of `other` that are newer than `own`. */
export function newer(own: SyncBook, other: SyncBook): SyncChange {
  const notes = new Map(own.notes.map(n => [n.id, n.updatedAt]))
  return { details: other.detailsAt > own.detailsAt, position: other.positionAt > own.positionAt && other.position < Math.max(1, own.sentenceCount), notes: other.notes.filter(n => n.updatedAt > (notes.get(n.id) ?? '') && n.sentence <= n.endSentence && n.endSentence < own.sentenceCount) }
}
export const changed = (c: SyncChange) => c.details || c.position || c.notes.length > 0
/** Times in the form both sides compare. A clock that runs ahead must not win every argument until that day comes. */
export const time = (value: string | number | Date | null | undefined): string => { if (!value) return ''; const d = new Date(value); return Number.isNaN(+d) ? '' : new Date(Math.min(+d, Date.now())).toISOString() }
export const settled = (b: SyncBook): SyncBook => ({ ...b, detailsAt: time(b.detailsAt), positionAt: time(b.positionAt), notes: b.notes.map(n => ({ ...n, updatedAt: time(n.updatedAt), ...(n.removed ? { note: '' } : {}) })) })
