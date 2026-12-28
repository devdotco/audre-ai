---
title: Did it read every word?
heading: Did it read every word?
date: 2026-12-28
description: A synthetic voice can skip a line without anyone noticing. Here is how we checked, what we found, and what we have not checked yet.
group: blog
---
A person reading aloud notices when they lose their place. A voice model does not. It can drop a clause, repeat a phrase or fall silent, and carry on in the same confident tone. You would only know if you were following on the page, and the point of listening is that you are not.

So we wanted a check that does not depend on someone paying attention for eight hours.

## The method

We exported the first two chapters of *Alice's Adventures in Wonderland* as an audiobook: 20 minutes and 56 seconds. Then we gave parts of it to Whisper, an open speech recognition model, and asked it to write down what it heard. Whisper had no access to the book.

Finally, we compared its transcript with the original, word by word.

## The result

We compared five minutes of audio. Nothing was missing, and nothing was said twice. The differences that remained were of two kinds: spelling, and words that sound the same.

In an earlier test on short passages, the transcript matched the text at 98.8 percent or better with two of the voices.

## The false alarm

There was one bad moment. The first comparison showed a gap of several words, just the kind of fault we were looking for.

The audio was fine. Whisper listens in windows of 30 seconds, and the passage we gave it was slightly longer, so it had cut off the end. We ran that part again in shorter pieces and the words were there.

It is a useful reminder that a test can be wrong as well as the thing it tests.

## What this does not show

- **It was five minutes, not a whole book.** The method scales, and a full book is the next step.
- **It cannot judge the voice.** A transcript says the words are right. It does not say whether the emphasis falls in the right place, or whether you would want to listen for an evening.
- **It is forgiving about pronunciation.** If a name is said oddly but recognizably, Whisper may write it correctly anyway.

Those need people with patience and good headphones. Until they have listened, our [list of what works](/status) says so.
