---
title: Local text-to-speech API
heading: The local API
description: Everything the Audre interface does goes through an HTTP API on your own computer. Your scripts can use it too.
group: dev
---
The address is `http://localhost:4747/api/v1` while Audre is running. There is no hosted API. The interface may change until version 1.0.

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
| `POST /documents/:id/exports` | Start an audiobook |
| `GET /exports` | Progress of all exports |
| `GET /exports/:id/file` | The finished file |
| `GET /backup` and `POST /restore` | Back up and restore |

## Errors

Errors come as JSON with a short code and a message a person can read:

```
{ "error": { "code": "import_failed", "message": "This book is protected by DRM. Audre can only open books without it." } }
```

## Calling it from a web page

Other websites cannot call your Audre. Requests that carry another site's origin are refused, and there is no setting to turn that off. Call it from a script, a server or a desktop program.
