// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { listed, lists } from '../src/lists.ts'
import { layoutToSections, type Line } from '../src/pdf.ts'

const line = (text: string, x: number, y: number, size = 8): Line => ({ text, x, right: x + text.length * size * 0.45, y, size })
const list = () => [
  line('Paper', 40, 700), line('Who sends it', 160, 700), line('Where it goes', 320, 700),
  line('Boat license', 40, 684), line('The owner of the boat, or', 160, 684), line('The county office', 320, 684), line('whoever uses it most', 160, 675),
  line('School form', 40, 659), line('A parent', 160, 659), line('The school in which the', 320, 659), line('child begins in the fall', 320, 650),
  line('Shop permit', 40, 634), line('The person who runs', 160, 634), line('City hall', 320, 634), line('the shop', 160, 625),
]
const read = (l: Line[]) => lists(l)?.take().map(e => e.lines.map(o => o.text).join(' '))
const entries = ['Paper', 'Who sends it', 'Where it goes', 'Boat license', 'The owner of the boat, or whoever uses it most', 'The county office', 'School form', 'A parent', 'The school in which the child begins in the fall', 'Shop permit', 'The person who runs the shop', 'City hall']

describe('lists in three parts or more without lines between', () => {
  test('each entry is read from left to right, every cell to its end', () => {
    expect(read(list())).toEqual(entries)
    const page = [line('What to send and where', 40, 740, 12), ...list(), line('Keep a copy of each paper that you send to an office, and write down the day on which you have sent it.', 40, 595)]
    expect(layoutToSections([{ number: 1, width: 440, height: 792, lines: page }], [], 'List').sections.flatMap(s => s.blocks).map(b => b.text).slice(-13)).toEqual([...entries, page.at(-1)!.text])
  })
  test('a line with words of several cells is divided', () => {
    const parts = [{ text: 'Shop permit', x: 40, right: 80 }, { text: 'The person who runs', x: 160, right: 228 }, { text: 'City hall', x: 320, right: 352 }], all = list().filter(l => l.y !== 634)
    expect(read([...all, { text: parts.map(p => p.text).join(' '), x: 40, right: 352, y: 634, size: 8, parts }])).toEqual(entries)
  })
  test('cells that stand in the middle of the longest one are of its entry', () => {
    expect(read(list().map(l => l.text === 'Boat license' || l.text === 'The county office' ? { ...l, y: 679.5 } : l))).toEqual(entries)
  })
  test('two numbered lists beside each other are read one after the other', () => {
    const row = (n: number, y: number, a: string[], b: string[]) => [line(`${n}.`, 40, y), line(`${n}.`, 220, y), ...a.map((t, i) => line(t, 55, y - i * 9)), ...b.map((t, i) => line(t, 235, y - i * 9))]
    expect(read([...row(1, 700, ['The child must be yours', 'or your brother'], ['The person is no child']), ...row(2, 675, ['The child must be young'], ['The person lives with', 'you all year']), ...row(3, 650, ['The child lives with you'], ['You pay for the person'])])?.join(' | ')).toBe('1. | The child must be yours or your brother | 2. | The child must be young | 3. | The child lives with you | 1. | The person is no child | 2. | The person lives with you all year | 3. | You pay for the person')
  })
  test('text in three columns, a bulleted list beside text, and numbers are no such list', () => {
    const column = (x: number, gaps: number[]) => Array.from({ length: 14 }, (_, i) => line(i % 3 ? 'and the words of it go on' : 'The words of a sentence go', x, 700 - i * 9 - gaps.filter(g => g <= i).length * 6))
    expect(read([...column(40, [3, 9]), ...column(200, [6, 12]), ...column(360, [4, 8])])).toBeUndefined()
    expect(read([0, 1, 2, 3, 4].flatMap(i => [line('You may leave this out when it is', 40, 700 - i * 25), line('small and no one asks.', 40, 691 - i * 25), line('•', 200, 700 - i * 25), line('Something that you have', 212, 700 - i * 25), line('to send', 212, 691 - i * 25)]))).toBeUndefined()
    expect(read(list().map(l => l.x === 320 ? { ...l, text: '1,204' } : l))).toBeUndefined()
  })
  test('nothing in one is taken for a note at the side', () => { const all = list(); expect(listed(all).size).toBe(all.length) })
  test('a page made to be slow', () => {
    const t = performance.now(); lists(Array.from({ length: 600 }, (_, i) => line('Some words', (i * 37) % 500, 700 - (i >> 2) * 3))); lists(Array.from({ length: 600 }, (_, i) => line(i % 7 ? 'word' : 'some words', 40 + (i % 5) * 90, 700 - Math.floor(i / 5) * (i % 2 ? 9 : 9.5)))); expect(performance.now() - t).toBeLessThan(800)
  })
})
