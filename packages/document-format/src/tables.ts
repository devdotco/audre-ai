// SPDX-License-Identifier: AGPL-3.0-only
/** Tables are kept as text: a line for each row, with "|" between cells. An empty cell keeps its place. */
import type { Block } from './types.ts'

/** The cells of a row. A sentence starts after any space, so an empty first cell may have lost its own. */
export const cells = (row: string): string[] => row.split('|').map(c => c.trim())

/** A long name would be said again in every row. */
const LONGEST_NAME = 60
/** A row as it is said: "Boards, Price: 8 dollars". Without names for the columns, only the cells. */
export function sayRow(row: string, names?: string): string {
  const heads = names === undefined ? [] : cells(names)
  return cells(row).map((c, i) => c && i && heads[i] && heads[i].length <= LONGEST_NAME ? `${heads[i]}: ${c}` : c).filter(Boolean).join(', ')
}
type Table = Pick<Block, 'kind' | 'text' | 'header' | 'sentences'>
/** The names of the columns, for a sentence that is one of the rows under them. */
export function columnNames(block: Table, start: number): string | undefined {
  if (block.kind !== 'table' || !block.header) return undefined
  const end = block.text.indexOf('\n'); return end > 0 && start > end ? block.text.slice(0, end) : undefined
}
/** The rows with their sentences, or undefined for a table read before each row was one sentence. */
export function tableRows(block: Table): { id: number; cells: string[] }[] | undefined {
  const lines = block.text.split('\n').filter(l => l.trim())
  return lines.length === block.sentences.length && lines.every((l, i) => block.text.slice(block.sentences[i]!.start, block.sentences[i]!.end) === l.trim()) ? block.sentences.map((s, i) => ({ id: s.id, cells: cells(lines[i]!) })) : undefined
}
/** Each row is one sentence, whatever full stops it holds. */
export function rowRanges(text: string): { start: number; end: number }[] {
  return [...text.matchAll(/[^\n]+/g)].flatMap(m => { const row = m[0].trim(), start = m.index + m[0].search(/\S/); return row ? [{ start, end: start + row.length }] : [] })
}
