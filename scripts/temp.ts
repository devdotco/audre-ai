// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Gives a test run a temporary folder of its own, removed when the run ends.
 * Everything it starts inherits the folder. The name is short because the path
 * of a socket may have only about 100 characters.
 */
export function ownTemp(): () => void {
  if (process.env.AUDRE_TEST_TEMP) return () => {}
  const dir = mkdtempSync(join(tmpdir(), 'aud-')), clear = () => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* A program that is still closing holds a file. */ } }
  for (const name of ['TMPDIR', 'TEMP', 'TMP', 'AUDRE_TEST_TEMP']) process.env[name] = dir
  process.on('exit', clear); return clear
}
/** For vitest's globalSetup. */
export default ownTemp
