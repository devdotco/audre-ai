// SPDX-License-Identifier: AGPL-3.0-only
/** A static site: nothing runs on a server, so there is nothing to attack or to collect visitors' data. */
export default { output: 'export', reactStrictMode: true, images: { unoptimized: true }, typescript: { ignoreBuildErrors: true }, turbopack: { root: new URL('../..', import.meta.url).pathname } }
