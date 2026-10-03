#!/usr/bin/env bash
# ============================================================================
# Apply every migration to a throwaway Postgres and run the entitlement tests.
#
# This is what stands in for a staging database until you have one. It catches
# the class of bug that is expensive to find in production: a resolver that
# hands out Pro to the wrong person, a gating trigger that does not fire, a
# migration that only works because your live database already has the schema.
#
#   ./scripts/verify-migrations.sh
#
# Needs a local postgres (psql, initdb). pg_cron is skipped — it does not exist
# outside Supabase, and the one migration that uses it is not under test.
# ============================================================================

set -euo pipefail

cd "$(dirname "$0")/.."

PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
export PATH="$PGBIN:$PATH"
export PGHOST=/tmp PGPORT="${PGPORT:-55432}" PGUSER=postgres

DATA_DIR="${DATA_DIR:-/tmp/mywise-verify-pg}"
DB=mywise_verify

cleanup() {
  pg_ctl -D "$DATA_DIR" stop -m fast >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "→ starting a throwaway postgres on port $PGPORT"
rm -rf "$DATA_DIR"
mkdir -p "$DATA_DIR"

if [ "$(id -u)" = "0" ]; then
  chown postgres:postgres "$DATA_DIR"
  chmod 700 "$DATA_DIR"
  su postgres -c "PATH=$PGBIN:\$PATH initdb -D $DATA_DIR -U postgres --auth=trust" >/dev/null
  su postgres -c "PATH=$PGBIN:\$PATH pg_ctl -D $DATA_DIR -o '-p $PGPORT -k /tmp' -l /tmp/mywise-verify.log start" >/dev/null
else
  chmod 700 "$DATA_DIR"
  initdb -D "$DATA_DIR" -U postgres --auth=trust >/dev/null
  pg_ctl -D "$DATA_DIR" -o "-p $PGPORT -k /tmp" -l /tmp/mywise-verify.log start >/dev/null
fi

sleep 2

psql -q -d postgres -c "DROP DATABASE IF EXISTS $DB;" -c "CREATE DATABASE $DB;"

echo "→ installing the supabase shim"
psql -q -d "$DB" -v ON_ERROR_STOP=1 -f scripts/test-harness.sql 2>/dev/null

echo "→ applying migrations"
for f in $(ls supabase/migrations/*.sql | sort); do
  name="$(basename "$f")"

  # pg_cron is Supabase-only. Match an actual uncommented CREATE EXTENSION,
  # not a file that merely mentions pg_cron in a comment — the initial schema
  # does exactly that, and skipping it makes every later migration fail in a
  # way that looks like an ordering bug.
  if grep -qiE '^[[:space:]]*CREATE[[:space:]]+EXTENSION.*pg_cron' "$f"; then
    echo "   skip $name (needs pg_cron)"
    continue
  fi

  if psql -q -d "$DB" -v ON_ERROR_STOP=1 -f "$f" >/tmp/mywise-mig.log 2>&1; then
    echo "   ok   $name"
  else
    echo "   FAIL $name"
    sed -n '1,12p' /tmp/mywise-mig.log
    exit 1
  fi
done

for suite in entitlements credits models retirement hardening long-context plus journey practice practice-hardening knowledge-files calendar-feed task-proposals memory-wiring agent-schedule webhook-delivery projects sections proposal-folders; do
  f="scripts/test-$suite.sql"
  [ -f "$f" ] || continue
  echo "→ running $suite tests"
  psql -q -d "$DB" -v ON_ERROR_STOP=1 -f "$f" 2>&1 \
    | sed 's/^psql:[^ ]*//' | grep -v '^$'
done

echo
echo "✓ migrations apply cleanly from empty and every rule holds."
