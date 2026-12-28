# Architecture

One Node process serves the interface and does the work. The desktop app runs the same process inside Electron, and Docker runs it as a server.

```
 browser or Electron window (apps/web, React)
        │  /api/v1, same origin only
 apps/server (Hono): access rules, validation, errors
        ├── packages/ingest ── worker thread ── EPUB, PDF, DOCX, HTML, text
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

The player fetches three sentences ahead and no more. Kokoro's ONNX model returns no word times, so highlighting is by sentence.

## Exports

The first pass makes every sentence and learns exact lengths. The second streams the same audio to FFmpeg with chapter marks. A stopped export continues from the cache.

## Local and hosted

The local library is for one person, in SQLite. A hosted service needs its own storage behind the same interfaces: PostgreSQL with tenant rules, object storage and durable jobs. It is not built. The cache key already includes a tenant.

## Phony

Reviewed on 2026-12-28, read only. Phony supports Cartesia and Deepgram, has **no Kokoro**, and its public API has no text-to-speech endpoint. Audre therefore needs nothing from it. If Phony later offers one, this is the contract Audre would use:

```
POST /v1/speech   Authorization: Bearer <scoped service key>   Idempotency-Key: <cache key>
{ "model": "kokoro-82m-v1.0", "voice": "af_heart", "input": "…", "response_format": "wav", "speed": 1 }
200 audio/wav, with X-Characters-Billed and X-Model-Version
429 with Retry-After when the narration queue is full
```

It must run apart from live calls, so that a long export cannot delay a phone conversation.
