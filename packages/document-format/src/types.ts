// SPDX-License-Identifier: AGPL-3.0-only
/** Bump when the meaning of stored documents changes; importers must migrate. */
export const FORMAT_VERSION = 1
/** Raise when files are read better than before. People are then offered to have their older books read again. 2: footnotes, formulas and powers, December 30, 2026. 3: tables with their columns, and dialogue set as a table. 4: poems in lines, numbered lists, chapters in more books, plain text, and no printed page numbers. 7: tables in PDFs. 8: the words of charts and diagrams. 13: notes in the margin beside tables. 14: lists in three parts or more. 15: small tables of numbers without a title. 16: long lists beside a short text. */
export const READER_VERSION = 17

/** A `note` is a footnote, an endnote or a note in the margin. */
export type BlockKind = 'heading' | 'paragraph' | 'listItem' | 'quote' | 'code' | 'table' | 'image' | 'note' | 'formula'

/** What an importer produces: exact source text, no speech changes. */
export interface RawBlock {
  kind: BlockKind
  text: string
  level?: number
  /** 1-based source page, when the source has pages. */
  page?: number
  /** Asset name for images. `text` is then the alt text. */
  asset?: string
  /** The first row of a table names its columns. */
  header?: boolean
  /** A table small enough to follow by ear. It is read aloud where other tables are passed over. */
  brief?: boolean
}
export interface RawSection { title: string; blocks: RawBlock[] }
export interface RawAsset { name: string; mime: string; data: Uint8Array }
export interface RawDocument {
  title: string
  author?: string
  language?: string
  sections: RawSection[]
  assets?: RawAsset[]
  cover?: RawAsset
  /** Shown to the reader: pages without text, skipped headers and so on. */
  warnings?: string[]
  /** Pages that are pictures and were not read. */
  unread?: number
  /** Which `READER_VERSION` read it, when that was not this one. */
  reading?: number
}

/** Offsets are UTF-16 indexes into the owning block's exact original text. */
export interface Sentence { id: number; start: number; end: number }
export interface Block extends RawBlock { id: number; sentences: Sentence[] }
export interface Section { id: number; title: string; blocks: Block[] }
export interface AudreDocument {
  formatVersion: number
  /** SHA-256 of the readable content. Changes if and only if the text does. */
  revision: string
  title: string
  author?: string
  language: string
  sections: Section[]
  sentenceCount: number
  characterCount: number
  warnings: string[]
}
