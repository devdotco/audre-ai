// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { grids } from '../src/grid.ts'
import { layoutToSections, type Line } from '../src/pdf.ts'

const line = (text: string, x: number, y: number, size = 10): Line => ({ text, x, right: x + text.length * size * 0.45, y, size })
/** The names of rows stand at the left, and the numbers end at the same place. */
const rows = (all: string[][], ends = [300, 380, 460], y = 600): Line[] => all.flatMap((r, i) => r.map((c, k) => k ? { ...line(c, 0, y - i * 13), x: ends[k - 1]! - c.length * 4.5, right: ends[k - 1]! } : line(c, 60, y - i * 13)))
const read = (all: string[][]) => grids(rows(all)).map(g => g.text)
const text = (all: string[][]) => all.map(r => r.join(' | ')).join('\n')
const limits = [['Filing Status', 'Threshold Amount'], ['Married filing jointly', '$250,000'], ['Married filing separately', '$125,000'], ['Single', '$200,000']]

describe('tables of numbers without a title', () => {
  test('a name and its number in each row', () => {
    expect(read(limits)).toEqual([text(limits)])
    const before = line('The tax starts when what you earn is more than the amount for your status in this list.', 60, 640), after = line('Keep a record of what you earn, and of what you have paid in the year before this one.', 60, 520)
    const blocks = layoutToSections([{ number: 1, width: 612, height: 792, lines: [before, ...rows(limits), after] }], [], 'Tax').sections.flatMap(s => s.blocks)
    expect(blocks.filter(b => b.kind === 'table').map(b => b.text)).toEqual([text(limits)]); expect(blocks.find(b => b.kind === 'table')!.brief).toBe(true); expect(blocks.filter(b => b.kind !== 'table').map(b => b.text).join(' ')).toBe(`${before.text} ${after.text}`)
  })
  test('two rows with several amounts, and rows named by their year', () => {
    const few = [['Coverage', 'Self-only', 'Family'], ['Lowest deductible', '$1,650', '$3,300'], ['Highest deductible', '$8,300', '$16,600']], years = [['Year', 'Deductible', 'Left over'], ['2018', '2,000', '1,000'], ['2019', '2,000', '900'], ['2020', '1,000', '300']]
    expect(read(few)).toEqual([text(few)]); expect(read(years)).toEqual([text(years)])
  })
  test('dots that lead to an amount are left out', () => {
    const led = limits.slice(1).map(r => [`${r[0]} . . . . . . .`, r[1]!]); expect(read(led)).toEqual([text(limits.slice(1))])
  })
  test.each([
    ['a list of contents', [['First steps', '3'], ['Your library', '9'], ['Voices', '14'], ['Settings', '14']]],
    ['a list of contents with dots', [['First steps . . . . . . .', '3'], ['Your library . . . . . . .', '9'], ['Voices . . . . . . .', '4']]],
    ['events and their years', [['The first bridge', '1931'], ['A new school', '1904'], ['The harbor', '1960']]],
    ['the lines of a worksheet', [['1. Enter what you paid', '$1,200'], ['2. Enter what you got back', '$300'], ['3. Take line 2 from line 1', '$900']]],
    ['sentences that end in a number', [['You may take off what you have paid for the home up to', '$1,200'], ['If you live there with someone else you may each take up to', '$300'], ['What is left can be taken in the next year up to', '$900']]],
    ['numbers that name no row', [['5 years', '6 years'], ['7 years', '9 years'], ['3 years', '4 years']]],
    ['words', [['Boat', 'Small license'], ['Shop', 'Large license'], ['Farm', 'No license']]],
  ])('not %s', (_, all) => { expect(read(all)).toEqual([]) })
  test('a piece of a wider table does not stand for all of it', () => {
    const g = grids(rows(limits)); expect(g[0]!.bare).toBe(true)
    const wide = [...rows(limits), ...['$260,000', '$130,000', '$210,000'].map((t, i) => line(t, 420, 587 - i * 13))]
    expect(layoutToSections([{ number: 1, width: 612, height: 792, lines: wide }], [], 'Tax').sections.flatMap(s => s.blocks).some(b => b.kind === 'table' && !b.text.includes('$260,000'))).toBe(false)
  })
})
