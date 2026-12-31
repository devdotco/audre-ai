// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vitest'
import { paceFor } from '../src/player.ts'

/** Half an hour of listening to a book whose sentences are made one after the other, `supply` seconds of sound in each second. */
function listen(supply: number, rate: number, keep: boolean, seed = 7) {
  let s = seed; const random = () => (s = (s * 48271) % 2147483647) / 2147483647, next = () => 1.5 + random() ** 2 * 20
  let left = 0, stops = 0, silent = 0, heard = 0, dry = true, sound = 0, time = 0, making = next(), begun = 0, pace = rate, changes = 0; const STEP = 0.05
  for (let now = 0; now < 1800; now += STEP) {
    // The voice is not equally fast all the time.
    if (left < 300 * rate && now - begun >= making / (supply * (0.85 + 0.3 * (Math.floor(now / 20) % 2)))) {
      sound = sound * 0.8 + making; time = time * 0.8 + now - begun; left += making; making = next(); begun = now; dry = false
      const p = keep ? paceFor(rate, sound / time, left, making, pace) : rate; if (p !== pace) changes++; pace = p
    } else if (left >= 300 * rate) begun = now
    if (left > 0) { const play = Math.min(left, pace * STEP); left -= play; heard += play } else { if (!dry) stops++; dry = true; silent += STEP }
  }
  return { stops, silent: Math.round(silent), speed: heard / 1800, changes }
}

test('listening goes on without a stop, though the voice is made more slowly than it is heard', () => {
  for (const rate of [1.75, 2, 2.5, 3]) for (const supply of [1.3, 1.6]) for (const seed of [3, 7, 11]) {
    const before = listen(supply, rate, false, seed), after = listen(supply, rate, true, seed)
    expect(before.stops, `at ${rate}`).toBeGreaterThan(20)
    expect(after.stops, `at ${rate}, made at ${supply}`).toBeLessThanOrEqual(3); expect(after.silent).toBeLessThan(20); expect(after.speed).toBeGreaterThan(before.speed * 0.95)
  }
})
test('the chosen speed is kept where the voice is made fast enough, or nothing is known yet', () => {
  expect(paceFor(2, undefined, 3)).toBe(2); expect(paceFor(2, 30, 3)).toBe(2); expect(paceFor(1.5, 1.6, 30)).toBe(1.5); expect(paceFor(2, 1.6, 120)).toBe(2)
  expect(paceFor(2, 1.6, 25)).toBe(1.6); expect(paceFor(2, 1.6, 11, 16)).toBe(1); expect(paceFor(2, 1.6, 30, 5, 1.6)).toBe(1.6); expect(paceFor(2, 0.4, 2)).toBe(1); expect(paceFor(0.75, 0.4, 2)).toBe(0.75); expect(paceFor(1, 0.4, 2)).toBe(1)
})
// SHOW=1 prints what each speed would be like.
if (process.env['SHOW']) for (const rate of [1.5, 2, 3]) for (const supply of [1.3, 1.6, 3]) console.log(rate, supply, JSON.stringify(listen(supply, rate, false)), JSON.stringify(listen(supply, rate, true)))
