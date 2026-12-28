// SPDX-License-Identifier: AGPL-3.0-only
import { unzipSync } from 'fflate'
import { ImportError } from './error.ts'

const MAX_ENTRIES = 10_000, MAX_ENTRY = 100e6, MAX_TOTAL = 400e6, MAX_RATIO = 200

/** Entries stay in memory under their archive names; nothing is written to disk. */
export function readZip(data: Uint8Array): Map<string, Uint8Array> {
  let entries = 0, total = 0
  try {
    const files = unzipSync(data, { filter: ({ name, size, originalSize }) => {
      total += originalSize
      if (++entries > MAX_ENTRIES || originalSize > MAX_ENTRY || total > MAX_TOTAL
        || (originalSize > 1e6 && originalSize > size * MAX_RATIO)) throw new ImportError('This file expands to an unreasonable size, so it was not opened.')
      return !name.endsWith('/')
    } })
    return new Map(Object.entries(files))
  } catch (error) {
    if (error instanceof ImportError) throw error
    throw new ImportError('This file is damaged or is not a valid archive.', { cause: error })
  }
}
