#!/bin/sh
# Looks for trouble and emails the admins when it starts and when it ends. Run it every 10 minutes, as root.
# It cannot report that the whole server is gone. Have something elsewhere ask for /api/v1/ready too.
set -eu
unset COMPOSE_FILE
cd "$(dirname "$0")"
to=${AUDRE_BACKUP_DIR:-/var/backups/audre}; before=/var/lib/audre-watch; found=$(mktemp); trap 'rm -f "$found"' EXIT
touch "$before"
ready=$(curl -fsS -m 10 http://127.0.0.1:4748/api/v1/ready 2>/dev/null) || { sleep 20; ready=$(curl -fsS -m 10 http://127.0.0.1:4748/api/v1/ready 2>/dev/null) || echo 'The service does not answer.' >>"$found"; }
docker compose --profile proxy --profile billing ps -a --format '{{.Service}} {{.State}} {{.Health}}' </dev/null | while read -r service state health; do
  [ "$state" = running ] && [ "$health" != unhealthy ] || echo "Not running properly: $service."
done >>"$found"
echo "$ready" | grep -oE '"kind":"[a-z]+"[^}]*"oldestSeconds":[0-9]+' | sed 's/"kind":"\([a-z]*\)".*:\([0-9]*\)$/\1 \2/' | while read -r kind seconds; do
  # An audiobook may wait for hours behind another. The rest may not.
  case $kind in export|backup|restore) continue ;; esac
  [ "$seconds" -lt 600 ] || echo "Work is stuck: $kind."
done >>"$found"
[ "$(df --output=pcent / | tail -n 1 | tr -dc 0-9)" -lt 85 ] || echo 'The disk is more than 85% full.' >>"$found"
[ -n "$(find "$to" -mindepth 1 -maxdepth 1 -type d -name '2???-??-??' -newermt '-26 hours')" ] || echo 'There has been no backup for more than a day.' >>"$found"
[ ! -f "${AUDRE_OFFSITE_SETTINGS:-/etc/audre-offsite.env}" ] || [ -n "$(find "$to/sent" -newermt '-26 hours' 2>/dev/null)" ] || echo 'No backup has reached the other machine for more than a day.' >>"$found"
[ ! -s "$to/check-failed" ] || echo 'The last test of the backups failed.' >>"$found"
cmp -s "$found" "$before" && exit 0
# Remembered only once the message is on its way, so a failure is tried again.
{ if [ -s "$found" ]; then cat "$found"; else echo 'Everything is working again.'; fi; } | docker compose run --rm --no-deps -T web node apps/cloud/src/main.ts alert && cp "$found" "$before"
