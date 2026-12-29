// SPDX-License-Identifier: AGPL-3.0-only
/** The message is written for the person importing the file. */
export class ImportError extends Error {
  override name = 'ImportError'
  /** A PDF made of pictures. Reading it needs text recognition, which takes a while, so a person decides. */
  scan = false
}
