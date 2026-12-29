# Cost model

## Measured on an Apple M4, 10 cores, 16 GB

From `pnpm audre bench --threads 4 --concurrency 1,10,50` on 2026-12-28. Raw output: [benchmark-m4.json](benchmark-m4.json).

| Listeners at once | Real-time factor | First audio, median | First audio, 95th percentile |
|---|---|---|---|
| 1 | 0.109 | 0.4 s | 1.2 s |
| 10 | 0.107 | 3.8 s | 6.5 s |
| 50 | 0.109 | 16.7 s | 33.2 s |

One process makes about 9 seconds of audio per second. That is ample for one person. It could keep about 9 listeners supplied at normal speed, but if many press play at once they wait. A hosted service needs a pool. Peak memory was 753 MB.

A 20 min 56 s M4B export took 171 s while other work ran.

A whole book of 142,000 characters, 2 h 13 min of audio, took 17 minutes at low priority on the same computer.

## Hosted price per million characters

Published figures for DeepInfra disagreed on 2026-12-28: $0.62, $0.80 and $0.99. Confirm with the provider. The price is a setting, never fixed in code.

At the measured 55,500 characters per audio hour:

| | At $0.62 | At $0.99 |
|---|---|---|
| One audio hour | $0.034 | $0.055 |
| 80,000-word book (480,000 characters, about 8.6 h) | $0.30 | $0.48 |
| Cloud plan, all 50 h used (2.78 M characters) | $1.72 | $2.75 |
| Pro plan, all 100 h used (5.55 M characters) | $3.44 | $5.49 |

After a 15% store fee, $7.99 leaves $6.79 and $14.99 leaves $12.74, before storage, failed requests, support and tax. The owner approved these prices on 2026-12-28. Nothing is on sale yet.

## Not measured

GPU cost, Hetzner CPU speed, phones, battery and heat. Whether to host Kokoro or buy it depends on the first two. Run the same command on the real server first.
