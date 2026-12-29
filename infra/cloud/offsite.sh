#!/bin/sh
# Sends the newest backup to a restic repository on another machine. restic encrypts it before it leaves.
# Does nothing until its settings exist. Run it after backup.sh, as root. "offsite.sh check" fetches the copy back and tests it, every week.
# This machine should only be able to add copies. Delete old ones on the other side, within the time the privacy policy gives. See docs/HOSTED.md.
set -eu
umask 077
settings=${AUDRE_OFFSITE_SETTINGS:-/etc/audre-offsite.env}
[ -f "$settings" ] || exit 0
set -a; . "$settings"; set +a
cd "$(dirname "$0")"
to=${AUDRE_BACKUP_DIR:-/var/backups/audre}; to=$(cd "$to" && pwd)
if [ "${1:-}" = check ]; then
  back=$(mktemp -d); trap 'rm -r "$back"' EXIT
  restic restore latest --quiet --host audre --target "$back"
  AUDRE_BACKUP_DIR=$back$to ./check-backup.sh
  exit
fi
last=$(find "$to" -mindepth 1 -maxdepth 1 -type d -name '2???-??-??' | sort | tail -n 1)
[ -n "$last" ] || { echo "There is no backup in $to."; exit 1; }
restic backup --quiet --host audre "$last"
date +%FT%T >"$to/sent"
echo "Sent $(basename "$last") to the other machine."
