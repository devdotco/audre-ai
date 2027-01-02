// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Audre is the program. Where it runs as part of TLK.ai, with AUDRE_PART_OF=tlk on the server, it is called TLK.ai Books
 * and carries the header of tlk.ai. The server writes that into the page, so it also holds without a connection.
 */
export const TLK = typeof document !== 'undefined' && document.documentElement.dataset.partOf === 'tlk'
export const NAME = TLK ? 'TLK.ai Books' : 'Audre'
/** Messages from the server call the program by its own name. */
export const named = (text: string) => TLK ? text.replace(/\bAudre\b(?! (?:app|Cloud|Pro)\b)/g, NAME) : text
