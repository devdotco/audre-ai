#!/bin/sh
# Runs once, when the database is first made. Audre gets an ordinary user, because row level security does not hold back a superuser.
set -eu
psql -v ON_ERROR_STOP=1 -v password="$AUDRE_DB_PASSWORD" -U postgres <<'SQL'
CREATE ROLE audre LOGIN PASSWORD :'password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE DATABASE audre OWNER audre;
REVOKE CONNECT ON DATABASE audre FROM PUBLIC;
SQL
