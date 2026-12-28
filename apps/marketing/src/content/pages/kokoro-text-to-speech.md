---
title: Kokoro text to speech: what it is and how fast
heading: Kokoro, the voice inside Audre
description: Kokoro is a small open voice model that runs well on an ordinary computer. Here is how Audre uses it, with our measurements.
group: guide
---
[[sample]]

## What Kokoro is

Kokoro-82M is a text-to-speech model published by hexgrad under the Apache 2.0 license. The number is its size: 82 million parameters, which is small for a modern voice model. That is why it can run on a laptop without a graphics card.

Audre uses version 1.0, in a form prepared for ONNX Runtime. It offers the 28 English voices, and one more called Audre that we mixed from three of them. Kokoro has voices in other languages too, but they need pronunciation rules that Audre does not have yet.

## How fast it is

We measured it on a Mac with an M4 chip and 16 GB of memory, using the standard version and four processor threads.

| People listening at once | Time to make one second of audio | First sound, typical | First sound, slowest 5% |
|---|---|---|---|
| 1 | 0.11 s | 0.4 s | 1.2 s |
| 10 | 0.11 s | 3.8 s | 6.5 s |
| 50 | 0.11 s | 16.7 s | 33.2 s |

For one person, that is about nine times faster than listening. The other rows show why a shared server needs more than one worker: the total speed is the same, but people wait in line. Memory peaked at 753 MB.

## Standard or full precision

The standard download is 92 MB, plus the voices. The full-precision version is 326 MB and runs at about half the speed. Start with the standard one. If you hear roughness in a voice you like, try the other.

## How the text gets there

1. Audre splits the text into sentences.
2. It writes out numbers, titles and symbols as words.
3. eSpeak NG turns the words into phonemes, the sounds of speech.
4. Kokoro turns the phonemes into audio.
5. Audre trims the silence at each end and adds pauses that suit the punctuation.

The finished sentence is stored, so it is only made once.

## Checking the files

Audre downloads Kokoro from Hugging Face at one fixed version, and compares the size and SHA-256 fingerprint of each file with a list in the source code. A changed file is refused.

## Running the numbers yourself

```
pnpm audre bench --threads 4 --concurrency 1,10,50
```

[[get]]
