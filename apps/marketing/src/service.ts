// SPDX-License-Identifier: AGPL-3.0-only
/** Whether TLK.ai Books answers, asked from the website's server, which is another machine. */
const CLOUD = process.env.AUDRE_CLOUD_URL?.replace(/\/$/, ''), KEEP = 30_000, SLOW = 120
export interface Answer { state: 'working' | 'slow' | 'silent'; at: Date }
let last: Promise<Answer> | undefined, asked = 0

async function ask(): Promise<Answer> {
  const once = async (): Promise<Answer> => {
    const r = await fetch(`${CLOUD}/api/v1/ready`, { cache: 'no-store', signal: AbortSignal.timeout(5000) }), said = await r.json() as { ok?: boolean; waiting?: { kind: string; oldestSeconds: number }[] }
    if (!r.ok || said.ok !== true) throw new Error('Not ready.')
    return { state: said.waiting?.some(w => w.kind === 'speech' && w.oldestSeconds > SLOW) ? 'slow' : 'working', at: new Date() }
  }
  // One lost answer is not an outage.
  return once().catch(once).catch((): Answer => ({ state: 'silent', at: new Date() }))
}
/** Undefined when this website has no hosted service. However many people look, it asks once in half a minute. */
export function service(): Promise<Answer> | undefined {
  if (!CLOUD) return
  if (!last || Date.now() - asked > KEEP) { asked = Date.now(); last = ask() }
  return last
}
