// SPDX-License-Identifier: AGPL-3.0-only
/** A real PostgreSQL in a temporary folder, thrown away after the tests. */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'

const versions = (dir: string, tail: string) => existsSync(dir) ? readdirSync(dir).filter(v => /^\d+$/.test(v)).sort((a, b) => +b - +a).map(v => join(dir, v, tail)) : []
const bin = [process.env.AUDRE_TEST_PG_BIN, ...versions('/usr/lib/postgresql', 'bin'), ...versions('/Applications/Postgres.app/Contents/Versions', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'].find(d => d && existsSync(join(d, 'initdb')))
if (!bin && process.env.AUDRE_REQUIRE_POSTGRES) throw new Error('PostgreSQL was not found, and this run needs it.')
export const havePostgres = !!bin

export async function startPostgres() {
  const dir = mkdtempSync(join(tmpdir(), 'audre-pg-')), made = spawnSync(join(bin!, 'initdb'), ['-D', dir, '-U', 'boss', '-A', 'trust', '-E', 'UTF8', '--locale=C', '-N'], { encoding: 'utf8' }); if (made.status) throw new Error(made.stderr)
  const port = await new Promise<number>(r => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as AddressInfo).port; s.close(() => r(p)) }) })
  const child = spawn(join(bin!, 'postgres'), ['-D', dir, '-p', String(port), '-h', '127.0.0.1', '-k', '', '-F'], { stdio: 'ignore' }), boss = `postgres://boss@127.0.0.1:${port}/postgres`
  for (let i = 0; ; i++) { const c = new pg.Client({ connectionString: boss }); try { await c.connect(); await c.query("CREATE ROLE audre LOGIN"); await c.end(); break } catch (e) { await c.end().catch(() => {}); if (i > 100) throw e; await new Promise(r => setTimeout(r, 100)) } }
  let n = 0
  return {
    boss,
    async database(): Promise<string> { const name = `t${n++}`, c = new pg.Client({ connectionString: boss }); await c.connect(); await c.query(`CREATE DATABASE ${name} OWNER audre`); await c.end(); return `postgres://audre@127.0.0.1:${port}/${name}` },
    async stop() { const gone = new Promise(r => child.once('exit', r)); child.kill('SIGINT'); await gone; rmSync(dir, { recursive: true, force: true }) },
  }
}
