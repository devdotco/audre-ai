// SPDX-License-Identifier: AGPL-3.0-only
import { parentPort, workerData } from 'node:worker_threads'
import { ImportError } from './error.ts'
import { parseDocument } from './parse.ts'

parseDocument(workerData, (done, total) => parentPort!.postMessage({ done, total })).then(
  document => parentPort!.postMessage({ document }),
  (error: Error) => parentPort!.postMessage(error instanceof ImportError ? { message: error.message, scan: error.scan } : { message: 'This file could not be read.', detail: error.stack }),
)
