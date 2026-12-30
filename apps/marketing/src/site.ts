// SPDX-License-Identifier: AGPL-3.0-only
/** Facts that change at launch live here. The copy and the links follow them. */
export const SITE = {
  url: 'https://audre.ai',
  /** The hosted service. */
  app: 'https://app.audre.ai',
  name: 'Audre',
  title: 'Audre.ai - Free AI Audio Reader',
  owner: 'Nead, LLC',
  /** Until this is on, search engines are told to stay away. Set AUDRE_SITE_LIVE=1 when building the public site. */
  live: process.env.AUDRE_SITE_LIVE === '1',
  /** Turn on when the GitHub repository is public. Links to it are hidden before that, because they would not work. */
  sourcePublic: true,
  sourceUrl: 'https://github.com/devdotco/audre-ai',
  /** The preview shows the download link before launch. The public site shows it only once it works for everyone. */
  get sourceLink(): boolean { return this.sourcePublic || !this.live },
  /** An address someone reads. Until it is set, the contact page says there is none. */
  email: 'dev@dev.co' as string | null,
  /** Our tenant number in Payload, where articles are written. Null means only the articles in this repository. */
  payloadTenant: 65 as number | null,
  /** The day the privacy policy and terms take effect, such as 'January 15, 2027'. The owner put them into effect on 2026-12-30, by opening paid plans. A lawyer has not reviewed them. Without a day, they are shown as drafts. */
  legalFrom: 'December 30, 2026' as string | null,
}
/** With `href`, the word is a link and has no menu. */
export const NAV: { label: string; href?: string; links: [string, string, string][] }[] = [
  { label: 'Product', links: [['/ai-book-reader', 'Reader', 'Listen, follow along, take notes'], ['/desktop', 'Desktop', 'Mac, Windows and Linux'], ['/web', 'Browser', 'Runs from your own computer'], ['/voices', 'Voices', 'Hear them'], ['/mobile', 'Mobile', 'Planned']] },
  { label: 'Open source', links: [['/open-source', 'Overview', 'License and what it means'], ['/self-hosted', 'Self-host', 'Docker or Node.js'], ['/docs', 'Docs', 'Install, listen, export'], ['/open-source#take-part', 'Community', 'Take part']] },
  { label: 'Cloud', links: [['/cloud', 'Cloud', 'We run it for you'], ['/compare', 'Compare', 'Audre and others'], ['/security', 'Security', 'How files are handled']] },
  { label: 'Developers', links: [['/developers', 'Overview', 'Build on Audre'], ['/api', 'Local API', 'HTTP on your computer'], ['/cli', 'Command line', 'Scripts and batches'], ['/mcp', 'MCP', 'For AI assistants']] },
  { label: 'Pricing', href: '/pricing', links: [] },
  { label: 'Resources', links: [['/guides', 'Guides', 'One for each kind of file'], ['/books', 'Free books', 'Classics, and where to find more'], ['/blog', 'Blog', 'How it is built'], ['/faq', 'Questions', 'Short answers'], ['/status', 'What works today', 'Tested, and not'], ['/whats-new', 'What’s new', 'Newest changes first']] },
]
