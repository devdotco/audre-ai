// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { layoutToSections, toLines } from '../src/pdf.ts'
import { pairs } from '../src/pairs.ts'

const item = (text: string, x: number, y: number, size = 10) => ({ text, x, y, width: text.length * size * 0.48, size })
const table = (rows: string[][], xs: number[], y: number) => rows.flatMap((r, i) => r.flatMap((c, k) => c ? [item(c, xs[k]!, y - i * 14)] : []))
const PROSE = 'The survey was carried out in the spring, and the same questions were asked of everyone at home.'
const around = [item(PROSE, 72, 700), item(PROSE, 72, 688), item(PROSE, 72, 400), item(PROSE, 72, 388)]
const towns = [['Region', 'Men', 'Women'], ['Old Mills', '12', '14'], ['Red Point', '31', '29'], ['New Lake', '8', '11'], ['Fort Creek', '40', '42']]
const rain = [['Month', 'Rain'], ['January', '80.5'], ['February', '61.2'], ['March', '55.0'], ['April', '43.9'], ['May', '40.1'], ['June', '12.7']]
const read = (items: ReturnType<typeof item>[]) => layoutToSections([{ number: 1, width: 612, height: 792, lines: toLines(items) }], [], 'T').sections.flatMap(s => s.blocks)
const text = (rows: string[][]) => rows.map(r => r.join(' | ')).join('\n'), tables = (b: ReturnType<typeof read>) => b.filter(x => x.kind === 'table').map(x => x.text)

describe('tables side by side', () => {
  test('are two tables, the left one first, with their titles', () => {
    const got = read([...around, item('Table 1: People', 72, 660), item('Table 2: Rain', 340, 660), ...table(towns, [72, 160, 210], 640), ...table(rain, [340, 440], 640)])
    expect(tables(got)).toEqual([text(towns), text(rain)]); const at = (t: string) => got.findIndex(b => b.text.includes(t)); expect(at('Table 1')).toBeLessThan(at('Table 2')); expect(got.at(-1)!.text).toContain('The survey')
  })
  test('also with the titles below, at different heights', () => {
    expect(tables(read([...around, ...table(towns, [72, 160, 210], 660), item('Table 1: People', 72, 580), ...table(rain, [340, 440], 660), item('Table 2: Rain', 340, 552)]))).toEqual([text(towns), text(rain)])
  })
  test('three parts of one table, each with a letter', () => {
    const small = (n: number) => [['Case', 'Score'], ['one', `${n}1.5`], ['two', `${n}2.5`], ['three', `${n}3.5`]]
    expect(tables(read([...around, item('Table 4: Parts', 72, 670), ...[1, 2, 3].flatMap(n => [item(`(${'abc'[n - 1]}) Part`, 72 + (n - 1) * 160, 650), ...table(small(n), [72 + (n - 1) * 160, 142 + (n - 1) * 160], 630)])]))).toEqual([1, 2, 3].map(n => text(small(n))))
  })
  test('a title that runs up to the next one is cut from it', () => {
    const lines = toLines([...around, item('Table 1: People in the towns of the north', 72, 660), item('Table 2: Rain', 276, 660), ...table(towns, [72, 160, 210], 640), ...table(rain, [276, 380], 640)])
    expect(lines.some(l => l.text.includes('north Table 2'))).toBe(true); expect(pairs(lines).filter(a => a.side).map(a => a.lines[0]!.text)).toEqual(['Table 1: People in the towns of the north', 'Table 2: Rain'])
  })
  test('one table, talk about tables, lists of tables and notes in the margin stay whole', () => {
    const one = (items: ReturnType<typeof item>[]) => expect(pairs(toLines(items))).toHaveLength(1)
    one([...around, item('Table 1: People', 72, 660), ...table(towns, [72, 260, 410], 640)])
    one([...around, item('Table 1 shows the men', 72, 660), item('Table 2 lists the rain', 340, 660), ...table(towns, [72, 160, 210], 640), ...table(rain, [340, 440], 640)])
    one(Array.from({ length: 9 }, (_, i) => [item(`Table ${i}: Men . . . . . . 3`, 72, 660 - i * 14), item(`Table ${i + 9}: Rain . . . . . . 9`, 340, 660 - i * 14)]).flat())
    one([...around, ...table(towns, [72, 160, 310], 640), item('Table 1: People', 72, 660), ...['Figure 2: A', 'lamp in the', 'window of', 'the house'].map((t, i) => item(t, 480, 640 - i * 10, 8))])
    // A chart in two parts is not a table.
    one([...around, item('(a)', 150, 560), item('(b)', 420, 560), ...table(towns, [72, 160, 210], 640), ...table(rain, [340, 440], 640), item('Figure 5: Two lamps', 200, 540)])
  })
  test('the sign of a currency at the edge of its column goes with its number, and a line over all columns names a group', () => {
    const got = tables(read([item('Table 1: Rent', 72, 660), ...table([['Region', 'Before', 'After'], ['North', '$', '$'], ['South', '$', '$']], [72, 200, 300], 640), item('800', 222, 626), item('1,979', 322, 626), item('900', 222, 612), item('1,200', 322, 612)]))
    expect(got).toEqual(['Region | Before | After\nNorth | $800 | $1,979\nSouth | $900 | $1,200'])
  })
  test('a page made to be slow does not take long', () => {
    const lines = toLines(Array.from({ length: 2900 }, (_, i) => item(i % 7 ? `${i}` : `Table ${i}: Men`, (i * 53) % 560, 780 - Math.floor(i / 12) * 3, 6))), started = Date.now(); pairs(lines); expect(Date.now() - started).toBeLessThan(5000)
  })
})
