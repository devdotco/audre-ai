// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { entries, stacks } from '../src/entries.ts'
import { layoutToSections, type Line } from '../src/pdf.ts'

const line = (text: string, x: number, y: number, size = 7): Line => ({ text, x, right: x + text.length * size * 0.45, y, size })
const head = [line('If you lived in', 40, 700), line('or your business', 40, 691), line('was in:', 40, 682), line('Mail or fax to:', 160, 695)]
const states = (names: string[], y: number) => names.map((n, i) => line(`${n},`, 40, y - i * 8.3)), office = (city: string, y: number) => ['Internal Revenue Service', 'RAIVS Team', city].map((t, i) => line(t, 160, y - i * 8.3))
const west = 'Alabama,Alaska,Arizona,Arkansas,California,Colorado,Florida,Hawaii,Idaho,Iowa,Kansas,Louisiana,Minnesota,Mississippi,Missouri,Montana,Nebraska,Nevada,Oregon,Texas'.split(','), east = 'Connecticut,Delaware,Georgia,Illinois,Indiana,Kentucky,Maine,Maryland,Ohio,Vermont'.split(',')
const text = (l: Line[]) => l.map(o => o.text).join(' ')

describe('a long list beside a short text', () => {
  test('twenty states are read before the address beside them', () => {
    const all = [...states(west, 660), ...office('Ogden, UT', 660), ...states(east, 480), ...office('Kansas City, MO', 480)]
    expect(entries(all)!.take().map(e => text(e.lines))).toEqual([`${west.join(', ')},`, 'Internal Revenue Service RAIVS Team Ogden, UT', `${east.join(', ')},`, 'Internal Revenue Service RAIVS Team Kansas City, MO'])
    const said = layoutToSections([{ number: 1, width: 300, height: 792, lines: [...head, ...all] }], [], 'Chart').sections.flatMap(s => s.blocks).map(b => b.text)
    expect(said.slice(0, 3)).toEqual(['If you lived in or your business was in:', 'Mail or fax to:', `${west.join(', ')},`])
  })
  test('two long columns of text are not such a list', () => {
    const column = (x: number, top: number) => Array.from({ length: 20 }, (_, i) => line(i % 5 ? 'and goes on to the next line' : 'A sentence begins here now', x, top - i * 8.3))
    expect(entries([...column(40, 660), ...column(220, 660), ...column(40, 480), ...column(220, 480)])).toBeUndefined()
  })
})
describe('two short texts at different heights', () => {
  test('the left one comes first', () => { expect(stacks(head).map(text)).toEqual(['If you lived in or your business was in:', 'Mail or fax to:']) })
  test('what is above and below stays where it was', () => {
    const above = line('Where to send it, and when it has to be there', 40, 730), below = line('Send it by the end of the month, or call the office first.', 40, 650)
    expect(stacks([above, ...head, below]).map(text)).toEqual([above.text, 'If you lived in or your business was in:', 'Mail or fax to:', below.text])
  })
  test.each([
    ['rows of a table', [line('Alabama', 40, 700), line('Ogden', 160, 700), line('Maine', 40, 691), line('Boston', 160, 691)]],
    ['a web address', [line('See https://www.', 40, 700), line('example.com/page', 40, 691), line('for more', 40, 682), line('Address', 160, 691)]],
    ['names, each of its own', [line('Alabama', 40, 700), line('Alaska', 40, 691), line('Arizona', 40, 682), line('Ogden', 160, 691)]],
  ])('not %s', (_, all) => { expect(stacks(all)).toEqual([all]) })
})
