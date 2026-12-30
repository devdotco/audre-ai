// SPDX-License-Identifier: AGPL-3.0-only
/** Questions to GitHub, Wikipedia and Wikidata. Only for whoever runs the importer. Nothing here is part of the app. */
const AGENT = { 'user-agent': 'audre-catalog/0.1 (https://github.com/devdotco/audre-ai)' }
const ask = async (url: string) => { const r = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(120_000) }); if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}.`); return r }

export async function repository(name: string, commit?: string): Promise<{ commit: string; archive: Uint8Array }> {
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) throw new Error('Give the name of a repository, such as mary-shelley_frankenstein.')
  // The feed of changes needs no key and has no hourly limit.
  const at = commit ?? /Grit::Commit\/([0-9a-f]{40})/.exec(await (await ask(`https://github.com/standardebooks/${name}/commits.atom`)).text())?.[1]
  if (!at || !/^[0-9a-f]{40}$/.test(at)) throw new Error('No version was found.')
  return { commit: at, archive: new Uint8Array(await (await ask(`https://codeload.github.com/standardebooks/${name}/zip/${at}`)).arrayBuffer()) }
}

interface Claim { rank: string; mainsnak: { snaktype: string; datavalue?: { value: { time: string; precision: number } } } }
/** The latest year of death anyone states, or null when none is precise to the year. */
export function latestDeath(claims: Claim[]): number | null {
  const years = claims.filter(c => c.rank !== 'deprecated').map(c => { const v = c.mainsnak.snaktype === 'value' ? c.mainsnak.datavalue?.value : undefined; return v && v.precision >= 9 ? Number(/^[+-]\d+/.exec(v.time)?.[0]) : NaN })
  return years.length && years.every(Number.isFinite) ? Math.max(...years) : null
}
export async function death(link: string | null): Promise<{ died: number | null; source: string | null }> {
  if (!link) return { died: null, source: null }
  const title = decodeURIComponent(new URL(link).pathname.slice('/wiki/'.length))
  const pages = (await (await ask(`https://en.wikipedia.org/w/api.php?action=query&prop=pageprops&ppprop=wikibase_item&redirects=1&format=json&titles=${encodeURIComponent(title)}`)).json() as { query: { pages: Record<string, { pageprops?: { wikibase_item?: string } }> } }).query.pages
  const id = Object.values(pages)[0]?.pageprops?.wikibase_item; if (!id) return { died: null, source: null }
  const { claims } = await (await ask(`https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=${id}&property=P570&format=json`)).json() as { claims: { P570?: Claim[] } }
  return { died: latestDeath(claims.P570 ?? []), source: `https://www.wikidata.org/wiki/${id}` }
}
