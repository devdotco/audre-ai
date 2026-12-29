#!/bin/sh
# Copies the database, the payment records and everyone's books to a folder named after today, and deletes copies older than 30 days.
# Run it every night, as root. Unchanged files take no extra room. Speech is left out, because it can be made again.
# With files in S3 or R2, only the database and payment records are copied. Turn on the bucket's own versioning for the rest.
set -eu
umask 077
unset COMPOSE_FILE
cd "$(dirname "$0")"
to=${AUDRE_BACKUP_DIR:-/var/backups/audre}; days=${AUDRE_BACKUP_DAYS:-30}
mkdir -p "$to"; to=$(cd "$to" && pwd); today=$to/$(date +%F); new=$to/unfinished
place() { docker volume inspect -f '{{.Mountpoint}}' "audre-cloud_$1"; }

[ ! -d "$new" ] || rm -r "$new"
mkdir "$new"
# The database first: a book added after this has files nobody lists, never the other way round.
docker compose exec -T database pg_dump -U postgres -Fc audre </dev/null >"$new/database.dump"
if docker compose --profile billing ps --status running --services </dev/null | grep -qx billing; then
  docker compose --profile billing exec -T billing node -e "const{DatabaseSync}=require('node:sqlite'),fs=require('node:fs'),t='/data/copy.db';fs.rmSync(t,{force:true});new DatabaseSync('/data/billing.db').exec(\"VACUUM INTO '\"+t+\"'\")" </dev/null
  mv "$(place billing)/copy.db" "$new/billing.db"
fi
last=$(find "$to" -mindepth 1 -maxdepth 1 -type d -name '2???-??-??' | sort | tail -n 1)
mkdir "$new/files"
rsync -a ${last:+--link-dest="$last/files"} --exclude=/model/ --exclude='/a/*/in/' --exclude='/a/*/say/' --exclude=speech/ --exclude=export/ --exclude='*.tmp' "$(place files)/" "$new/files/" || [ $? = 24 ] # 24: a book was deleted while this ran.
# The books that are still there. One missing here was deleted by its owner while this ran, or must be deleted again after a restore.
docker compose exec -T database psql -U postgres -d audre -Atc 'SELECT id FROM documents' </dev/null >"$new/books"
[ ! -d "$today" ] || rm -r "$today"
mv "$new" "$today"

# Kept for the published time and no longer. See the privacy policy.
oldest=$(date -d "-$days days" +%F)
for d in "$to"/2???-??-??; do
  [ -d "$d" ] || continue
  if expr "$(basename "$d")" '<=' "$oldest" >/dev/null; then rm -r "$d"; fi
done
echo "Saved $today ($(du -sh "$today" | cut -f1))."
