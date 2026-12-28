// SPDX-License-Identifier: AGPL-3.0-only
// Builds the website's reader into the website's public folder.
import { join } from 'node:path'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
await build({ configFile: false, root: import.meta.dirname, base: './', publicDir: 'files', plugins: [react()], logLevel: 'warn', build: { target: 'es2022', outDir: join(import.meta.dirname, '../../marketing/public/demo'), emptyOutDir: true } })
