#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Starts the Docker setup as a new person would, and has it make real speech. Used by CI on x64 and ARM.
set -eu
export AUDRE_PASSWORD=correct-horse-battery; at=http://localhost:4747/api/v1; out=$(mktemp -d)
docker compose up -d --build --wait
curl -fsS "$at/health"; test "$(curl -s -o /dev/null -w '%{http_code}' "$at/documents")" = 401
docker compose exec -T audre node apps/cli/src/main.ts model install
for kind in wav mp3; do
  curl -fsS "$at/audio/speech" -H "Authorization: Bearer $AUDRE_PASSWORD" -H 'Content-Type: application/json' -d "{\"input\": \"The lamp was lit, and nobody spoke for a long while.\", \"voice\": \"audre\", \"response_format\": \"$kind\"}" -o "$out/lamp.$kind"
done
# About three seconds of it: 24,000 samples a second, two bytes each.
size=$(wc -c < "$out/lamp.wav"); echo "WAV: $size bytes, MP3: $(wc -c < "$out/lamp.mp3") bytes, on $(uname -m)"; test "$size" -gt 96000; test "$size" -lt 300000; test "$(wc -c < "$out/lamp.mp3")" -gt 10000
# Loud enough to be speech, not silence.
docker compose exec -T audre ffmpeg -hide_banner -i pipe:0 -af volumedetect -f null - < "$out/lamp.wav" 2>&1 | grep -E 'max_volume: -?([0-9]|1[0-9])\.'
