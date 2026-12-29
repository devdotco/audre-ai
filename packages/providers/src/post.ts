// SPDX-License-Identifier: AGPL-3.0-only
/** How to reach a service. A hosted Audre uses one that cannot reach private addresses. */
export type Post = (url: string, body: string, headers: Record<string, string>, signal: AbortSignal) => Promise<{ status: number; body: Uint8Array }>
export const ordinary: Post = async (url, body, headers, signal) => { const r = await fetch(url, { method: 'POST', redirect: 'error', signal, headers, body }); return { status: r.status, body: new Uint8Array(await r.arrayBuffer()) } }
