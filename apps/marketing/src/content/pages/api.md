---
title: Local text-to-speech API
heading: The local API
description: Everything the Audre interface does goes through an HTTP API on your own computer. Your scripts can use it too.
group: dev
---
The address is `http://localhost:4747/api/v1` while Audre is running. The interface may change until version 1.0.

## A first request

```
curl http://localhost:4747/api/v1/health
```

If you set a password, send it with each request:

```
curl -H "Authorization: Bearer $AUDRE_PASSWORD" \
  https://books.example.com/api/v1/documents
```

## Add a book

```
curl --data-binary @book.epub \
  "http://localhost:4747/api/v1/documents?name=book.epub"
```

Web pages and pasted text have their own addresses:

```
curl -H "Content-Type: application/json" \
  -d '{"title":"Note","text":"The kettle is on."}' \
  http://localhost:4747/api/v1/documents/text
```

## Get speech

Audio is made one sentence at a time. Sentences are numbered from zero.

```
curl -o first.wav "http://localhost:4747/api/v1/documents/ID/sentences/0/audio?provider=kokoro-local&voice=af_heart"
```

The answer is a WAV file. Status 204 means the sentence has nothing to say, such as a row of stars.

## Speech for any text

This takes the same requests as OpenAI's speech service, so many programs made for that can use Audre. Give them `http://localhost:4747/api/v1` as the base address, and any API key.

```
curl -H "Content-Type: application/json" \
  -d '{"input":"The kettle is on.","voice":"audre"}' \
  -o kettle.mp3 http://localhost:4747/api/v1/audio/speech
```

- `input` holds up to 4,096 characters.
- `voice` is an id from `/voices`. OpenAI's own voice names do not work.
- `response_format` is `mp3`, `opus`, `aac`, `flac`, `wav` or `pcm`. All but the last two need FFmpeg.
- `speed` goes from 0.5 to 2.

Sound is sent while it is being made, except for WAV. Nothing is added to your library.

## Make an audiobook

```
curl -H "Content-Type: application/json" \
  -d '{"provider":"kokoro-local","voice":"bf_emma","format":"m4b"}' \
  http://localhost:4747/api/v1/documents/ID/exports
```

Then look at `/exports` until its status is `done`, and fetch `/exports/EXPORT_ID/file`.

## From TypeScript

The source code has a client in `packages/client`. It has no dependencies.

```
import { Audre } from '@audre/client'

const audre = new Audre()
const { document } = await audre.addText('Note', 'The kettle is on.')
const wav = await audre.speech(document.id, 0, { voice: 'audre' })
```

It is not published on npm yet.

## All addresses

The full description, in OpenAPI 3.1 form, is at `/openapi.json`. It includes every field, and most tools that work with APIs can read it.


| Method and address | What it does |
|---|---|
| `GET /health` | Whether it is running, and the version |
| `GET /openapi.json` | The full description of this API |
| `GET /status` | Voice, storage and FFmpeg |
| `POST /model` | Download the voice |
| `GET /voices` | List voices |
| `GET /documents` | List the library |
| `POST /documents?name=` | Add a file |
| `POST /documents/url` | Add a web page |
| `POST /documents/text` | Add pasted text |
| `GET /documents/:id` | The text, with notes |
| `PATCH /documents/:id` | Change title, author, tags or folder |
| `DELETE /documents/:id` | Delete a book with its notes and audio |
| `PUT /documents/:id/position` | Save the place |
| `POST /documents/:id/annotations` | Add a bookmark or highlight |
| `GET /documents/:id/sentences/:n/audio` | Speech for one sentence |
| `POST /audio/speech` | Speech for any text |
| `GET /search?q=` | Find words in every book |
| `POST /documents/:id/exports` | Start an audiobook |
| `GET /exports` | Progress of all exports |
| `GET /exports/:id/file` | The finished file |
| `GET /backup` and `POST /restore` | Back up and restore |

## On Audre Cloud

[Audre Cloud](/cloud) is not open yet. It answers the same addresses for books, speech and audiobooks. The differences:

- Each request needs an access key from your account, sent as `Authorization: Bearer YOUR_KEY`.
- Speech counts toward your monthly hours. A WAV of loose text holds up to 1,000 characters.
- `POST /hooks` adds a web address that is told when an audiobook is done or fails, so you need not keep asking.

A message looks like this. It holds ids, never a title or any text:

```
{ "type": "export.done", "timestamp": "2026-12-29T10:15:00.000Z",
  "data": { "id": "…", "documentId": "…", "format": "m4b" } }
```

Messages are signed the way [Standard Webhooks](https://www.standardwebhooks.com) describes, so its ready-made libraries can check them. Compare the time in `webhook-timestamp` with your clock, and ignore a `webhook-id` you have already handled. Any answer from 200 to 299 counts as received. Otherwise Audre tries again, eight times over about three hours.

## Errors

Errors come as JSON with a short code and a message a person can read:

```
{ "error": { "code": "import_failed", "message": "This book is protected by DRM. Audre can only open books without it." } }
```

## Calling it from a web page

Other websites cannot call your Audre. Requests that carry another site's origin are refused, and there is no setting to turn that off. Call it from a script, a server or a desktop program.
