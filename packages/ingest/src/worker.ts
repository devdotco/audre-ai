// SPDX-License-Identifier: AGPL-3.0-only
import { parentPort, workerData } from 'node:worker_threads'
import { ImportError } from './error.ts'

/** What is wrong with a backup is written for the person who has it. */
const backup = async () => {
  const { readBackup } = await import('@audre/library/backup-file')
  try { return readBackup(workerData.backup, workerData.from, workerData.limits) } catch (e) { throw e instanceof Error && /backup/.test(e.message) ? new ImportError(e.message, { cause: e.cause }) : e }
}
const answer = async (): Promise<object> => 'backup' in workerData ? { backup: await backup() } : 'feed' in workerData
  ? { feed: (await import('./feed.ts')).parseFeed(workerData.feed, workerData.base) }
  : { document: await (await import('./parse.ts')).parseDocument(workerData, (done, total) => parentPort!.postMessage({ done, total })) }
answer().then(
  a => parentPort!.postMessage(a),
  (error: Error) => parentPort!.postMessage(error instanceof ImportError ? { message: error.message, scan: error.scan } : { message: 'This file could not be read.', detail: error.stack }),
)
