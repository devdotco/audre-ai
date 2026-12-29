#!/bin/sh
# Restores the newest backup into a database of its own, without a network, and checks that every book listed there has its text and its original file, unharmed.
# It never touches the running service. Run it every week, as root.
set -eu
unset COMPOSE_FILE
cd "$(dirname "$0")"
to=${AUDRE_BACKUP_DIR:-/var/backups/audre}
last=$(find "$to" -mindepth 1 -maxdepth 1 -type d -name '2???-??-??' | sort | tail -n 1)
[ -n "$last" ] || { echo "There is no backup in $to."; exit 1; }
name=audre-restore-check; books=$(mktemp)
trap 'docker rm -f $name >/dev/null 2>&1 || true; rm -f "$books"' EXIT
docker rm -f $name >/dev/null 2>&1 || true
docker run -d --name $name --network none --memory 512m -e POSTGRES_PASSWORD=check -e AUDRE_DB_PASSWORD=check -v "$PWD/database.sh:/docker-entrypoint-initdb.d/audre.sh:ro" postgres:18-bookworm >/dev/null
n=0; until docker exec $name psql -h 127.0.0.1 -U postgres -d audre -c 'SELECT 1' >/dev/null 2>&1; do n=$((n + 1)); [ $n -lt 60 ] || { echo "The test database did not start."; exit 1; }; sleep 1; done
docker exec -i $name pg_restore -U postgres -d audre --exit-on-error <"$last/database.dump"
people=$(docker exec $name psql -U postgres -d audre -Atc 'SELECT count(*) FROM accounts')
docker exec $name psql -U postgres -d audre -Atc 'SELECT account_id, id, file_hash, revision FROM documents' -F ' ' >"$books"
bad=0; all=0
while read -r account id hash revision; do
  all=$((all + 1)); folder=$last/files/a/$account/d/$id
  if [ -f "$folder/original" ] && [ "$(sha256sum <"$folder/original" | cut -d' ' -f1)" = "$hash" ] && grep -q "\"revision\":\"$revision\"" "$folder/text"; then :
  elif [ -f "$last/books" ] && ! grep -qx "$id" "$last/books"; then all=$((all - 1)) # Deleted while the backup was made.
  else bad=$((bad + 1)); echo "Damaged or missing: $id"; fi
done <"$books"
[ ! -f "$last/billing.db" ] || docker compose --profile billing run --rm --no-deps -T -v "$last/billing.db:/check.db:ro" --user 0 --cap-add DAC_READ_SEARCH billing node -e "const r=new(require('node:sqlite').DatabaseSync)('file:/check.db?immutable=1',{readOnly:true}).prepare('PRAGMA integrity_check').get();if(r.integrity_check!=='ok')process.exit(1)" </dev/null || { echo "The payment records are damaged."; bad=$((bad + 1)); }
[ "$bad" = 0 ] || { echo "$(basename "$last"): $bad problems."; exit 1; }
echo "$(basename "$last"): restored. Accounts: $people. Books with every file unharmed: $all."
