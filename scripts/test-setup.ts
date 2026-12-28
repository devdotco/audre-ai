// SPDX-License-Identifier: AGPL-3.0-only
// ffmpeg-static is a development tool only. It must never ship: see docs/LICENSE-AUDIT.md.
import ffmpeg from 'ffmpeg-static'
if (ffmpeg) process.env.AUDRE_FFMPEG ??= ffmpeg as unknown as string
