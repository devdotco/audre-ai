// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { marginal, textEdges } from '../src/margin.ts'
import { layoutToSections, type Line } from '../src/pdf.ts'

const line = (text: string, x: number, y: number, right: number, size = 10): Line => ({ text, x, right, y, size, parts: [{ text, x, right, size }] })
/** Two pieces that were taken for one line because they stand close together. */
const both = (a: Line, b: Line): Line => ({ text: `${a.text} ${b.text}`, x: a.x, right: b.right, y: a.y, size: Math.max(a.size, b.size), parts: [...a.parts!, ...b.parts!] })
const text = (top: number, n = 5) => Array.from({ length: n }, (_, i) => line(`the story of the lake is told in line ${i}${i === n - 1 ? '.' : ''}`, 60, top - i * 12, 380))
const at = [60, 200, 300]
const table = (top: number) => [line('Table 1: Rain by place', 60, top + 20, 180), ...[['Place', 'Total', 'Share'], ['Old Lake', '12', '3.1'], ['New Mills', '40', '8.8'], ['Red Point', '7', '1.2'], ['West Creek', '19', '4.0']].flatMap((r, i) => r.map((c, k) => line(c, at[k]!, top - i * 16, at[k]! + c.length * 5)))]
const note = (top: number) => ['Counted at the end', 'of the year, without', 'boats and hotels.'].map((t, i) => line(t, 400, top - i * 9, 480, 8))
const read = (...pages: Line[][]) => layoutToSections(pages.map((lines, i) => ({ number: i + 1, width: 612, height: 792, lines })), [], 'T').sections.flatMap(s => s.blocks).map(b => `${b.kind}: ${b.text}`)
const ROWS = 'table: Place | Total | Share\nOld Lake | 12 | 3.1\nNew Mills | 40 | 8.8\nRed Point | 7 | 1.2\nWest Creek | 19 | 4.0', NOTE = 'note: Counted at the end of the year, without boats and hotels.'

describe('notes in the margin', () => {
  test('a note beside a table comes whole after it, and the table keeps its columns', () => {
    for (const top of [560, 540, 581]) {
      const got = read([...text(680), ...table(560), ...note(top), ...text(450)])
      expect(got).toContain(ROWS); expect(got).toContain(NOTE); expect(got.indexOf(NOTE)).toBeGreaterThan(got.indexOf(ROWS))
    }
  })
  test('one short line at the height of a row is a note too', () => {
    const got = read([...text(680), ...table(560), line('Per household', 400, 560, 450, 8), ...text(450)])
    expect(got).toContain(ROWS); expect(got).toContain('note: Per household')
  })
  test('a page that has only a table knows the edge of the text from other pages', () => {
    const got = read([...text(680), ...text(600)], text(680), [...table(560), ...note(550)])
    expect(got).toContain(ROWS); expect(got).toContain(NOTE)
  })
  test('a note that shares a line with the text does not cut its sentence', () => {
    const words = text(680), got = read([words[0]!, both(words[1]!, line('Deadline.', 388, 668, 420, 8)), ...words.slice(2), ...text(600)])
    expect(got[0]).toBe(`paragraph: ${words.map(l => l.text).join(' ')}`); expect(got).toContain('note: Deadline.')
  })
  test('words in another type do not divide a note', () => {
    const odd = both(line('See the', 400, 540, 425, 8), line('Book of Rain', 431, 540, 475, 8))
    expect(read([...text(680), ...table(560), line('A long note says:', 400, 549, 460, 8), odd, line('of last year.', 400, 531, 440, 8), ...text(450)])).toContain('note: A long note says: See the Book of Rain of last year.')
  })
  test('the last column of a wide table is a column', () => {
    const rank = ['Rank', '3', '1', '4', '2'], lines = [...text(680), ...table(560), ...rank.map((c, i) => line(c, 420, 560 - i * 16, 420 + c.length * 5)), ...text(450)]
    expect(marginal(lines, 612, textEdges([{ lines, width: 612 }])!).notes.size).toBe(0)
    expect(read(lines)).toContain(ROWS.split('\n').map((r, i) => `${r} | ${rank[i]}`).join('\n'))
  })
  test('where the words are in narrow columns, nothing is known of margins', () => {
    const narrow = [60, 230, 400].flatMap(x => Array.from({ length: 20 }, (_, i) => line('the words of a column', x, 600 - i * 12, x + 150)))
    expect(textEdges([{ width: 612, lines: [...text(700, 3), ...narrow] }])).toBeUndefined()
  })
  test('a page with a great many short lines does not take long', () => {
    const many = Array.from({ length: 1450 }, (_, i) => i % 4 ? line('and the word', 60 + (i % 4) * 70, 780 - i * 0.5, 120 + (i % 4) * 70) : line('and the word', 400, 780 - i * 0.5, 460, 8)), started = Date.now()
    marginal([...text(780), ...many], 612, { from: 60, to: 380 }); expect(Date.now() - started).toBeLessThan(1500)
  })
})

test('a name on two lines, with its numbers in the middle of them, has a column of its own', () => {
  const rows = [['Winter', 'Creek'], ['East', 'Harbor'], ['Lower', 'County'], ['West', 'Mills']].flatMap(([a, b], i) => { const y = 540 - i * 32; return [line(a!, 60, y, 90), line(`$${i + 2},090`, 100, y - 7, 140), line(`${i}7`, 160, y - 7, 172), line(b!, 60, y - 14, 95)] })
  expect(read([...text(680), line('Table 2: Facts', 60, 580, 130), line('Place', 60, 556, 85), line('Rank', 108, 556, 130), line('1990', 158, 556, 178), ...rows, ...text(390)])).toContain('table: Place | Rank | 1990\nWinter Creek | $2,090 | 07\nEast Harbor | $3,090 | 17\nLower County | $4,090 | 27\nWest Mills | $5,090 | 37')
})
