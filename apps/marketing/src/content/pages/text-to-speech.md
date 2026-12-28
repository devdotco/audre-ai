---
title: Free text to speech with natural voices
heading: Free text to speech, without the meter
description: Paste text or open a file, and hear it in a natural voice. There are no character limits, because it runs on your own computer.
group: guide
---
[[sample]]

## Why most text to speech is metered

Online services run the voice on their computers, and each sentence costs them something. That is why free plans stop after a few minutes, or keep the good voices for paying customers.

Audre runs the voice on your computer instead. The electricity is yours, and it is a small amount. So there is nothing to count, and no reason to hold back a better voice.

## What you can do with it

- **Listen** to anything you paste in, or to text, Markdown, HTML, Word, PDF and EPUB files.
- **Save** it as WAV, or as MP3 and M4B if you have FFmpeg.
- **Pick** from 29 English voices.
- **Correct** the way a word is spoken.
- **Script it** from the command line:

```
pnpm audre speak "The kettle is on." --out kettle.wav
```

## How it reads numbers and symbols

A voice needs words. Before speaking, Audre works out what "$1.2 million", "Dr." or "2019–2021" should sound like. This box uses the same code as the app:

[[speech]]

The original text is never changed. If you highlight a passage or export your notes, you get what the author wrote.

## Using the audio

Kokoro, the voice model, allows commercial use, and Audre claims no rights in what you make. Two things are still up to you: having the right to use the text, and saying that the voice is synthetic where the law or a platform asks for it.

## Where it falls short

Audre reads English only. It gives steady narration, not acting. If you need another language, a strong emotional performance or a copy of a particular voice, an online service will suit you better today. [A comparison with other readers](/compare)

[[get]]
