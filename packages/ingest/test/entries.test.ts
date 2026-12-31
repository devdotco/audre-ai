// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { entries } from '../src/entries.ts'
import { grids } from '../src/grid.ts'
import { layoutToSections, type Line } from '../src/pdf.ts'

const line = (text: string, x: number, y: number, size = 8): Line => ({ text, x, right: x + text.length * size * 0.45, y, size })
const list = () => [
  line('1. Individual', 40, 700), line('The individual', 200, 700),
  line('2. Two or more people (joint account)', 40, 685), line('The actual owner of the account or,', 200, 685), line('other than an account kept by', 50, 676), line('if combined funds, the first', 200, 676), line('a foreign bank', 50, 667), line('individual on the account', 200, 667),
  line('3. Custodial account of a minor', 40, 652), line('The minor', 200, 652), line('(Uniform Gift to Minors Act)', 50, 643),
]
const read = (l: Line[]) => entries(l)?.take().map(e => e.lines.map(o => o.text).join(' '))

describe('lists in two parts without lines between', () => {
  test('each entry is read to its end before what stands beside it', () => {
    expect(read(list())).toEqual(['1. Individual', 'The individual', '2. Two or more people (joint account) other than an account kept by a foreign bank', 'The actual owner of the account or, if combined funds, the first individual on the account', '3. Custodial account of a minor (Uniform Gift to Minors Act)', 'The minor'])
    const blocks = layoutToSections([{ number: 1, width: 400, height: 792, lines: [line('Whose name to give', 40, 730, 12), ...list(), line('Give the name that is on the card of the person.', 40, 610)] }], [], 'List').sections.flatMap(s => s.blocks).map(b => b.text)
    expect(blocks).toContain('2. Two or more people (joint account) other than an account kept by a foreign bank'); expect(blocks.at(-1)).toBe('Give the name that is on the card of the person.')
  })
  test('a line that has words of both parts is divided', () => {
    const all = list(), long = '3. Custodial account of a minor child', parts = [{ text: long, x: 40, right: 190 }, { text: 'The minor', x: 200, right: 232 }]
    const joined: Line = { text: `${long} The minor`, x: 40, right: 232, y: 652, size: 8, parts }
    expect(read([...all.filter(l => l.y !== 652), joined])!.slice(-2)).toEqual([`${long} (Uniform Gift to Minors Act)`, 'The minor'])
  })
  test('text in two columns, words that are spread out, and an index are no list', () => {
    const column = (x: number, gaps: number[]) => Array.from({ length: 12 }, (_, i) => line('The words of a sentence go on here', x, 700 - i * 9 - gaps.filter(g => g <= i).length * 5))
    expect(entries([...column(40, [3, 7]), ...column(220, [5, 10])])).toBeUndefined()
    const spread = Array.from({ length: 8 }, (_, i): Line => ({ text: 'words that are and spread wide', x: 40, right: 300, y: 700 - i * 9, size: 8, parts: [{ text: 'words that are', x: 40, right: 190 }, { text: 'and spread wide', x: 200, right: 300 }] })); expect(entries(spread)).toBeUndefined()
    expect(entries(list().map(l => ({ ...l, text: `${l.text} 13, 18` })))).toBeUndefined()
  })
  test('lines that match one to one are rows', () => {
    const all = [line('Margin', 40, 700), line('Length', 200, 700), line('Paper width', 40, 684), line('8 inches', 200, 684), line('Paper height', 40, 672), line('11 inches', 200, 672), line('Text width', 40, 660), line('6 inches', 200, 660)]
    expect(read(all)).toEqual(['Margin', 'Length', 'Paper width', '8 inches', 'Paper height', '11 inches', 'Text width', '6 inches'])
  })
  test('a page made to be slow', () => {
    const t = performance.now(); entries(Array.from({ length: 400 }, (_, i) => line('Some words', (i * 37) % 500, 700 - (i >> 2) * 3))); expect(performance.now() - t).toBeLessThan(500)
  })
})

test('dots that lead to a number are not the columns of a table', () => {
  const row = (y: number, text: string, n: string): Line[] => [line(text, 40, y), ...Array.from({ length: 12 }, (_, i) => ({ text: '.', x: 260 + i * 12, right: 262 + i * 12, y, size: 8 })), line(n, 430, y)]
  expect(grids([...row(700, 'Did the firm sell shares?', '17'), ...row(688, 'Is it a cooperative?', '18'), ...row(676, 'Were payments made?', '19'), ...row(664, 'Is interest owed?', '20')]).every(g => !/\. \| \./.test(g.text))).toBe(true)
})

test('what stands in a box of a form is read on every copy, though it is at the top of each page', () => {
  const page = (number: number) => ({ number, width: 612, height: 792, lines: [line('Employer number', 40, 770), line('Wages and tips', 320, 770), ...Array.from({ length: 6 }, (_, i) => line(`Copy ${'ABCD'[number]} says something else ${'abcdef'[i]}`, 40, 600 - i * 40))], rules: { across: [{ at: 780, from: 36, to: 576 }, { at: 750, from: 36, to: 576 }], down: [{ at: 310, from: 750, to: 780 }], checks: [] } })
  const said = layoutToSections([page(0), page(1), page(2), page(3)], [], 'Form').sections.flatMap(s => s.blocks).map(b => b.text).join(' '); expect(said.match(/Employer number/g)).toHaveLength(4); expect(said.match(/Wages and tips/g)).toHaveLength(4)
})
