// SPDX-License-Identifier: AGPL-3.0-only
export type SpeechErrorCode = 'not_ready' | 'unknown_voice' | 'cancelled' | 'provider_failed' | 'invalid_input'
export class SpeechError extends Error {
  readonly code: SpeechErrorCode
  constructor(code: SpeechErrorCode, message: string, options?: ErrorOptions) { super(message, options); this.code = code; this.name = 'SpeechError' }
}
