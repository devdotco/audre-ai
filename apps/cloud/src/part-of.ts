// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Audre is the program. AUDRE_PART_OF=tlk is for the copy that runs as TLK.ai Books: people then see that name and look
 * in the reader, in emails and when they add a passkey. Plans and the free app keep their own names.
 */
export type PartOf = 'tlk'
export const partOf = (v: string | undefined): PartOf | undefined => { if (!v) return undefined; if (v !== 'tlk') throw new Error('AUDRE_PART_OF can only be "tlk", or empty.'); return v }
const NAME = 'TLK.ai Books', REST = '(?! (?:app|Cloud|Pro)\\b)'
export const nameIn = (s: string) => s.replace(new RegExp(`\\b([Aa])n Audre\\b${REST}`, 'g'), `$1 ${NAME}`).replace(new RegExp(`\\bAudre\\b${REST}`, 'g'), NAME)
/** The page people open, told whose it is. */
export const page = (html: string) => html.replace('<html lang="en">', '<html lang="en" data-part-of="tlk">').replace(/<title>[^<]*<\/title>/, `<title>${NAME}</title>`).replace(/(name="description" content=")[^"]*/, '$1Your own books, papers and articles, read aloud at TLK.ai.').replace(/(apple-mobile-web-app-title" content=")[^"]*/, `$1${NAME}`)
/** Files that carry the brand have a twin in this folder. */
export const FILES = new Set(['/app.webmanifest', '/icon.svg', '/icon-180.png', '/icon-192.png', '/icon-512.png', '/icon-maskable.png'])
