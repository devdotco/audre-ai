// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vitest'
import { leftOut, type Reading } from '../src/device.ts'

test('only small tables are read where tables are passed over', () => {
  const settings = { readTables: false } as Reading
  expect(leftOut({ kind: 'table' }, settings)).toBe(true); expect(leftOut({ kind: 'table', brief: true }, settings)).toBe(false); expect(leftOut({ kind: 'table' }, { ...settings, readTables: true })).toBe(false)
})
