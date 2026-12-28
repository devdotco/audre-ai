---
title: What an hour of audio costs
heading: What an hour of audio costs
date: 2026-12-28
description: We measured how fast a laptop can read aloud, and what the same hour would cost on rented servers. The answer explains how Audre is priced.
group: blog
---
Text-to-speech services limit their free plans tightly. We wanted to know what the real cost is, so we measured it.

## On a laptop

The voice in Audre is Kokoro, a small open model. On a Mac with an M4 chip and 16 GB of memory, one second of speech takes about 0.11 seconds to make. An hour of listening is between six and seven minutes of work.

Half the time, the first sound came within 0.4 seconds of pressing play. In the slowest one in twenty, it took 1.2 seconds. Memory peaked at 753 MB.

The cost to us is zero, because it is not our computer. That is the whole reason the app can be free without a limit.

## With many people at once

Then we pretended that 50 people pressed play at the same moment on the same machine.

| Listeners | Typical wait for the first sound | Slowest 5% |
|---|---|---|
| 1 | 0.4 s | 1.2 s |
| 10 | 3.8 s | 6.5 s |
| 50 | 16.7 s | 33.2 s |

The machine did not slow down. It made speech at the same pace throughout. But everyone was in one line. This is what a hosted service has to solve, and it does so with more machines, which cost money whether or not anyone is listening.

## Buying it by the character

Companies sell Kokoro speech by the million characters. We found published prices for one provider between $0.62 and $0.99, depending on where we looked.

In our test, an hour of audio used about 55,500 characters. That puts an hour at 3 to 6 cents, and a novel of 80,000 words at 30 to 48 cents.

That is cheap, but it is not nothing. Someone who listens for four hours a day would use $4 to $7 of speech a month, before storage, support, payment fees and tax. More expressive voices can cost many times more.

## What follows from this

- **The app on your computer has no limit.** There is nothing to pay for.
- **A cloud service has to have one.** If we [open one](/cloud), it will come with a number of hours, shown to you. We would not call it unlimited and hope that you never test it.

## Try it on your own machine

The benchmark is part of Audre:

```
pnpm audre bench --concurrency 1,10,50
```

These figures are from a single computer. We have not measured older laptops, graphics cards or rented servers yet.
