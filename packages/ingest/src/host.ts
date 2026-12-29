// SPDX-License-Identifier: AGPL-3.0-only
/** The process that opens one file and ends. Started by run.ts, without rights it does not need. */
import { failure, inThread, type Job, type Reply } from './run.ts'

const tell = (r: Reply, then?: () => void) => process.send!(r, () => then?.())
process.once('message', ({ input, gives, timeoutMs, megabytes }: Job) => {
  inThread(input, gives, { ...(timeoutMs ? { timeoutMs } : {}), ...(megabytes ? { megabytes } : {}), onPage: (done, total) => tell({ done, total }) })
    .then(answer => ({ answer }), failure).then(r => tell(r, () => process.disconnect()))
})
process.once('disconnect', () => process.exit())
