// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { rules, type Rules } from '../src/art.ts'
import { asks, boxes, settle } from '../src/form.ts'
import { layoutToSections, toLines, type Line } from '../src/pdf.ts'

const line = (text: string, x: number, y: number, size = 8): Line => ({ text, x, right: x + text.length * size * 0.5, y, size })
const across = (at: number, from = 36, to = 576) => ({ at, from, to }), down = (at: number, from: number, to: number) => ({ at, from, to })
const NONE: Rules = { across: [], down: [], checks: [] }
/** The top of a tax form: a name at the left, and boxes of different widths beside it. */
const lines = () => [
  line('Certificate of Withholding', 200, 740, 14), line('OMB No. 1545-0074', 500, 740),
  line('Step 1:', 36, 690, 10), line('Enter', 36, 675, 10), line('Personal', 36, 663, 10), line('Information', 36, 651, 10),
  line('(a)', 98, 697), line('First name and middle initial', 112, 697), line('Last name', 280, 697), line('(b)', 480, 697), line('Social security number', 494, 697),
  line('Address', 98, 673), line('Does your name', 480, 675), line('match the name on', 480, 667), line('your card?', 480, 659),
  line('City or town, state, and ZIP code', 98, 649),
  line('This certificate is for the employer, and is to be kept with the other papers of the firm.', 36, 625),
]
const form: Rules = { across: [across(708), across(684, 94, 576), across(660, 94, 475), across(636)], down: [down(475, 636, 756), down(94, 636, 708), down(274, 684, 708)], checks: [] }
const read = (l: Line[], r: Rules) => layoutToSections([{ number: 1, width: 612, height: 792, lines: l, rules: r }], [], 'Form').sections.flatMap(s => s.blocks)

describe('forms', () => {
  test('each box is read by itself, with the name of its part first', () => {
    expect(read(lines(), form).map(b => b.text)).toEqual(['Certificate of Withholding', 'OMB No. 1545-0074', 'Step 1: Enter Personal Information', '(a) First name and middle initial', 'Last name', '(b) Social security number', 'Address', 'City or town, state, and ZIP code', 'Does your name match the name on your card?', 'This certificate is for the employer, and is to be kept with the other papers of the firm.'])
  })
  test('a page without boxes is left as it was', () => {
    expect(boxes(lines(), NONE)).toBeUndefined(); expect(boxes(lines(), { ...NONE, across: [across(708), across(636)] })).toBeUndefined()
    // A line that crosses words divides nothing.
    expect(boxes(lines(), { ...form, down: [down(130, 600, 756), down(300, 600, 756)] })).toBeUndefined()
  })
  test('choices with a square to check are apart, and one that wraps stays whole', () => {
    const into = new Map<Line, Line>(), square = (x: number, y: number) => ({ x, right: x + 8, y: y - 1, top: y + 7 })
    const all = [line('5', 36, 100), line('Single', 60, 100), line('REQUEST', 120, 100), line('INVITATION', 200, 100), line('FOR QUOTE', 120, 91), line('FOR BID', 200, 91), line('Head of household', 60, 80)]
    const out = settle({ lines: all, label: false }, { ...NONE, checks: [square(50, 100), square(110, 100), square(190, 100), square(50, 80)] }, into)
    expect(out.map(l => l.text)).toEqual(['5 Single', 'REQUEST FOR QUOTE', 'INVITATION FOR BID', 'Head of household']); expect(out.every(l => l.fresh)).toBe(true); expect(into.size).toBe(3)
  })
  test('a sentence with places to write in stays a sentence', () => {
    const out = read([...lines(), line('My fees are $', 36, 610), line('for travel and $', 150, 610), line('for services.', 280, 610)], form)
    expect(out.at(-1)!.text).toContain('My fees are $ for travel and $ for services.')
  })
  test('the number of a box and the dollar sign in it are not read', () => {
    const out = read([...lines().slice(0, -1), line('Enter the total of all that you expect to be paid', 36, 620), line('4(a)', 480, 620), line('$', 510, 620)], { ...form, across: [...form.across, across(612)], down: [...form.down, down(475, 612, 636), down(504, 612, 636)] })
    expect(out.filter(b => b.kind === 'formula').map(b => b.text).join(' ')).toBe('4(a) $'); expect(out.filter(b => b.kind !== 'formula').map(b => b.text).join(' ')).not.toMatch(/\$|4\(a\)/)
  })
  test('a line on the page ends a line of text', () => {
    const items = [{ text: 'Date', x: 100, y: 50, width: 20, size: 8 }, { text: 'Phone', x: 126, y: 50, width: 25, size: 8 }]
    expect(toLines(items).map(l => l.text)).toEqual(['Date Phone']); expect(toLines(items, [down(123, 40, 70)]).map(l => l.text)).toEqual(['Date', 'Phone'])
  })
  test('pages that ask for a name and an address are looked at more closely', () => {
    expect(asks([{ text: 'First name' }, { text: 'Last name' }, { text: 'City' }, { text: 'ZIP code' }])).toBe(true)
    expect(asks([{ text: 'She walked through the city in the state she was in.' }])).toBe(false)
  })
  test('straight lines are found in what is painted, and pieces that meet are one', () => {
    const OPS = { save: 1, restore: 2, transform: 3, constructPath: 4, endPath: 5, clip: 9, eoClip: 10, stroke: 20, fill: 21 }, view = [0, 0, 612, 792]
    const path = (points: number[], op = 20) => { const xs = points.filter((_, i) => i % 3 === 1), ys = points.filter((_, i) => i % 3 === 2); return [op, [points], [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]] }
    const found = rules([4, 4, 4, 4, 4, 4], [path([0, 36, 700, 1, 200, 700]), path([0, 199, 700, 1, 576, 700]), path([0, 94, 600, 1, 94, 700]), path([0, 100, 610, 1, 108, 610, 1, 108, 618, 1, 100, 618]), path([0, 50, 500, 1, 500, 500, 1, 500, 501, 1, 50, 501], 21), path([0, 36, 90, 1, 576, 90], 5)], OPS, view)
    expect(found.across).toEqual([{ at: 500.5, from: 50, to: 500 }, { at: 700, from: 36, to: 576 }]); expect(found.down).toEqual([{ at: 94, from: 600, to: 700 }]); expect(found.checks).toHaveLength(1)
    // A page made to be slow.
    const t = performance.now(); rules([4], [path(Array.from({ length: 60_000 }, (_, i) => [1, i % 600, (i * 7) % 700]).flat())], OPS, view); boxes(Array.from({ length: 1400 }, (_, i) => line('First name', i % 500, i % 700)), { ...form, across: Array.from({ length: 1400 }, (_, i) => across(i / 2)), down: Array.from({ length: 1400 }, (_, i) => down(i / 3, 0, 700)) }); expect(performance.now() - t).toBeLessThan(4000)
  })
})
