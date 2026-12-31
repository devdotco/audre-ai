# Architecture

One Node process serves the interface and does the work. The desktop app runs the same process inside Electron, and Docker runs it as a server.

```
 browser or Electron window (apps/web, React)
        │  /api/v1, same origin only
 apps/server (Hono): access rules, validation, errors
        ├── packages/ingest ── its own process ── EPUB, PDF, DOCX, HTML, text
        │        └── fetchPublic: checked, pinned addresses
        ├── packages/library ── SQLite + files named by SHA-256
        └── packages/narration: queue, audio cache, exports ── FFmpeg
                 └── packages/tts-contract (SpeechProvider)
                        ├── packages/kokoro    ONNX Runtime + eSpeak NG
                        └── packages/providers macOS voices, OpenAI-compatible
 apps/cli uses the same packages without the server, and `audre mcp` serves assistants
 packages/client calls /api/v1 from other programs
 apps/web/demo is the website's reader: the same interface, answered from recorded audio
```

## Document format

`AudreDocument` (format version 1) holds sections, blocks and sentences. A sentence is a pair of offsets into the exact original text of its block. `revision` is a hash of the content. Speech text is made from it on demand by `speechText`, which has its own version.

## From sentence to sound

1. `spokenText` applies reading settings. Skipped content returns nothing, and the player moves on.
2. The cache key covers tenant, provider, engine version, voice, locale, pace, normalizer version and exact text. A change to any one makes new audio for the affected sentences only.
3. On a miss, the job joins a queue. Playback goes ahead of exports, identical requests share one job, and a job nobody waits for is dropped.
4. Silence is trimmed and edges faded. Pauses are added when served, so they are not in the cache.

The player fetches three sentences ahead and no more. Over the internet it joins the sentences into one sound that never ends in between, with silence where the next is late (`apps/web/src/stream.ts`), because a locked phone stops a page that plays nothing. There it begins with 30 seconds ahead and goes up to two minutes. Kokoro works out how long each phoneme lasts, but its ONNX file does not return that. `packages/kokoro` names the internal value as an extra output while loading, which changes neither the file nor the sound. The times travel in an `aWrd` chunk inside each WAV, and the reader matches spoken words to printed ones. Voices without times mark the sentence only.

## Exports

The first pass makes every sentence and learns exact lengths. The second streams the same audio to FFmpeg with chapter marks. A stopped export continues from the cache.

## Local and hosted

The local library is for one person, in SQLite. `apps/cloud` is the hosted service. It answers the same `/api/v1` addresses, so both use one interface, and it shares the importer, narration and voice.

```
 browser ── web (accounts, API) ── PostgreSQL ── worker (speech, audiobooks)
              └──────── reader (opens files, no network) ────────┘
                     └────────── private files ──────────┘
```

- **Separation.** Every private table has forced row level security. A query runs inside one account, and a query that names none sees nothing. File names start with the account.
- **Jobs** are rows in PostgreSQL, taken with a one-minute lease. A job holds a book's id and a sentence number, never text. People take turns.
- **Usage.** Time is held before speech is made, corrected after, and given back on failure. The row's key is the cache key, so the same speech cannot count twice in a month.
- **Deletion.** A list of files to delete is written in the same transaction that removes the rows. The worker empties the list.

- **Sync.** `packages/library/src/sync.ts` holds one merge that both sides run. The app starts every exchange. A book travels as a one-book backup.

The local app never needs `apps/cloud`, and `apps/cloud` works without `apps/billing`.

## Phony

Reviewed on 2026-12-28, read only. Phony supports Cartesia and Deepgram, has **no Kokoro**, and its public API has no text-to-speech endpoint. Audre therefore needs nothing from it. If Phony later offers one, this is the contract Audre would use:

```
POST /v1/speech   Authorization: Bearer <scoped service key>   Idempotency-Key: <cache key>
{ "model": "kokoro-82m-v1.0", "voice": "af_heart", "input": "…", "response_format": "wav", "speed": 1 }
200 audio/wav, with X-Characters-Billed and X-Model-Version
429 with Retry-After when the narration queue is full
```

It must run apart from live calls, so that a long export cannot delay a phone conversation.
