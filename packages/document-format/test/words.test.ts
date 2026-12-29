// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vitest'
import { placesOf, readable, speechText } from '../src/index.ts'

const show = (text: string, options = {}, kind = 'paragraph') => { const said = speechText(readable(text, kind), 'en', options).split(/\s+/).filter(Boolean); return placesOf(text, kind, 'en', options).map((p, i) => `${said[i]}:${p ? text.slice(p.start, p.end) : '-'}`) }
test('plain words match one to one, repeats included', () => { expect(show('The cat and the cat ran.')).toEqual(['The:The', 'cat:cat', 'and:and', 'the:the', 'cat:cat', 'ran.:ran.']) })
test('titles, money, skipped references and chosen pronunciations point at what is printed', () => {
  expect(show('Dr. Lee left.')).toEqual(['Doctor:Dr.', 'Lee:Lee', 'left.:left.'])
  const money = show('It cost $5.20 today.'); expect(money[0]).toBe('It:It'); expect(money.slice(2, -1).every(w => w.endsWith(':$5.20'))).toBe(true); expect(money.at(-1)).toBe('today.:today.')
  expect(show('Nine boats [12] came.', { skipCitations: true })).toEqual(['Nine:Nine', 'boats:boats', 'came.:came.']); expect(show('Ask Siobhan now.', { pronunciations: [{ from: 'Siobhan', to: 'shiv awn' }] })).toEqual(['Ask:Ask', 'shiv:Siobhan', 'awn:Siobhan', 'now.:now.'])
})
test('tables, nothing, and very long text', () => { expect(show('a | b', {}, 'table').map(w => w.split(':')[1])).toEqual(['a', 'b']); expect(placesOf('', 'paragraph', 'en', {})).toEqual([]); expect(placesOf('word '.repeat(5000), 'paragraph', 'en', {}).every(p => p === null)).toBe(true) })
