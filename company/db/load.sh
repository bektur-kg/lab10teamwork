#!/usr/bin/env bash
# Load the TooTech database into the Lab 9 Postgres container (idempotent).
#
# Creates database `tootech` if missing, then (re)creates tables products/orders
# from seed.sql and the read-only role `tootech_agent`.
# The existing `helpdesk` database is not touched.
#
# Credentials: the container superuser is `lab9` (local socket inside the container, no password).
# The agent role password comes from $TOOTECH_AGENT_PASSWORD, default `tootech_agent_dev`.
# That default is a LOCAL-ONLY lab credential (the DB has no published host port); override it
# for anything else.
#
# Usage: bash company/db/load.sh        (works from any directory)
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONTAINER="${PG_CONTAINER:-lab9-postgres}"
SUPERUSER="${PG_SUPERUSER:-lab9}"
AGENT_PASSWORD="${TOOTECH_AGENT_PASSWORD:-tootech_agent_dev}"

psql_exec() { docker exec -i "$CONTAINER" psql -U "$SUPERUSER" -v ON_ERROR_STOP=1 "$@"; }

if [ ! -f "$DIR/seed.sql" ]; then
  echo "seed.sql not found; generating it" >&2
  python3 "$DIR/make_seed.py"
fi

# CREATE DATABASE cannot run inside a transaction or DO block, so check first.
exists="$(psql_exec -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='tootech'")"
if [ "$exists" != "1" ]; then
  psql_exec -d postgres -c "CREATE DATABASE tootech"
  echo "created database tootech"
else
  echo "database tootech already exists"
fi

psql_exec -d tootech -v "agent_password=$AGENT_PASSWORD" -q < "$DIR/seed.sql"

echo "orders:   $(psql_exec -d tootech -tAc 'SELECT count(*) FROM orders')"
echo "products: $(psql_exec -d tootech -tAc 'SELECT count(*) FROM products')"
echo "done"
