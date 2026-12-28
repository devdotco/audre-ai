---
title: Open-source text to speech for reading
heading: Open-source text to speech you can read with
description: There are good open voice models. What is often missing is something pleasant to read with. That is the part Audre adds.
group: guide
---
## A model is not a reader

A voice model turns a sentence into sound. To listen to a book you also need something that opens the file, works out the reading order, splits it into sentences, keeps the audio flowing, follows along on the page and remembers where you stopped.

Audre is that program. It is built on open parts, and it is open itself:

| Part | What it does | License |
|---|---|---|
| Audre | The reader, library and exporter | AGPL-3.0-only |
| [Kokoro-82M](/kokoro-text-to-speech) | The voice | Apache 2.0 |
| eSpeak NG | Works out pronunciation | GPL-3.0-or-later |
| ONNX Runtime | Runs the voice on your processor | MIT |

## Why the license matters to you

- **You can check it.** Claims about privacy can be read in the code.
- **You can keep it.** If we stopped tomorrow, your copy would go on working and others could carry on the work.
- **You can change it.** If you run a changed version for other people over a network, you must offer them your changes too. That is what the AGPL asks. [More about the license](/open-source)

## Choosing a different voice

Audre is not tied to one model. Anything that offers the OpenAI speech format can be connected, including servers you run yourself. Your text then goes to that server, so Audre asks first.

## Other open projects

Audre is not the only one, and some others do things it does not. [Our comparison with OpenReader](/openreader-alternative) covers two that are worth a look. If you want to build your own tool, use Kokoro directly.

[[get]]
