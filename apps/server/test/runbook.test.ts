// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

test('every setting in the code is explained in the runbook, and none is left over', () => {
  const root = join(import.meta.dirname, '../../..'), NAME = /\b(?:AUDRE|STRIPE|POSTGRES)_[A-Z0-9]+(?:_[A-Z0-9]+)*\b/g
  const files = execFileSync('git', ['ls-files', '-z', 'apps', 'packages', 'infra', 'scripts', 'tests', 'compose.yaml', 'Dockerfile', '*.config.ts', '.github'], { cwd: root, encoding: 'utf8' }).split('\0').filter(f => /\.(ts|tsx|mjs|js|sh|ya?ml|cron)$|Dockerfile$/.test(f) && !f.endsWith('runbook.test.ts'))
  const names = (text: string) => text.match(NAME) ?? [], used = new Set(files.flatMap(f => names(readFileSync(join(root, f), 'utf8')))), told = new Set(names(readFileSync(join(root, 'docs/RUNBOOK.md'), 'utf8')))
  expect({ missing: [...used].filter(n => !told.has(n)).toSorted(), extra: [...told].filter(n => !used.has(n)).toSorted() }).toEqual({ missing: [], extra: [] })
})
