// SPDX-License-Identifier: AGPL-3.0-only
import { parentPort, workerData } from 'node:worker_threads'
import { ImportError } from './error.ts'

const answer = async (): Promise<object> => 'feed' in workerData
  ? { feed: (await import('./feed.ts')).parseFeed(workerData.feed, workerData.base) }
  : { document: await (await import('./parse.ts')).parseDocument(workerData, (done, total) => parentPort!.postMessage({ done, total })) }
answer().then(
  a => parentPort!.postMessage(a),
  (error: Error) => parentPort!.postMessage(error instanceof ImportError ? { message: error.message, scan: error.scan } : { message: 'This file could not be read.', detail: error.stack }),
)
