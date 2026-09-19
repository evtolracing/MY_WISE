#!/usr/bin/env bash
# ============================================================================
# Fix the migration ordering. Run this ONCE, from the repo root.
#
# The problem: migrations 003–013 sort alphabetically BEFORE
# 20260304230000_initial_schema.sql, so `supabase db push` against a fresh
# database applies ALTER statements to tables that do not exist yet. Your live
# database is fine — it was built by applying the files by hand in the right
# order — but no new environment can be stood up, which means no staging, which
# means testing Stripe against production. That is why this has to be fixed
# before the billing work goes live.
#
# What this does:
#   1. git mv each numeric migration to a timestamp that sorts correctly
#   2. print the `supabase migration repair` commands to tell the LIVE database
#      that the renamed versions are already applied
#
# It does not touch your database. Step 2 is printed, not run — read it first.
# ============================================================================

set -euo pipefail

cd "$(dirname "$0")/.."

MIG="supabase/migrations"

if [ ! -d "$MIG" ]; then
  echo "error: run this from the repo root (no $MIG here)" >&2
  exit 1
fi

# old numeric name -> new timestamped name, ordered after the baseline schema
declare -a RENAMES=(
  "003_tasks_goals.sql|20260306010000_tasks_goals.sql"
  "004_calendar.sql|20260306020000_calendar.sql"
  "005_habits_journal.sql|20260306030000_habits_journal.sql"
  "006_settings_integrations.sql|20260306040000_settings_integrations.sql"
  "007_agents.sql|20260306050000_agents.sql"
  "008_reminders.sql|20260306060000_reminders.sql"
  "009_schedule_reminders_cron.sql|20260306070000_schedule_reminders_cron.sql"
  "010_documents.sql|20260306080000_documents.sql"
  "011_task_delayed_status.sql|20260306090000_task_delayed_status.sql"
  "012_deduplicate_tasks.sql|20260306100000_deduplicate_tasks.sql"
  "013_deduplicate_tasks_again.sql|20260306110000_deduplicate_tasks_again.sql"
)

echo "Renaming migrations…"
moved=0
for pair in "${RENAMES[@]}"; do
  old="${pair%%|*}"
  new="${pair##*|}"

  if [ -f "$MIG/$old" ]; then
    git mv "$MIG/$old" "$MIG/$new"
    echo "  $old -> $new"
    moved=$((moved + 1))
  elif [ -f "$MIG/$new" ]; then
    echo "  $new already renamed, skipping"
  else
    echo "  $old not found, skipping"
  fi
done

echo
echo "Renamed $moved file(s)."
echo
cat <<'EOF'
────────────────────────────────────────────────────────────────────────────
NEXT: tell the live database about the new version numbers.

The migration history table still lists the OLD versions as applied. Without
this step, `supabase db push` will try to re-run every renamed file.

Review these, then run them:

EOF

for pair in "${RENAMES[@]}"; do
  old="${pair%%|*}"
  new="${pair##*|}"
  old_ver="${old%%_*}"
  new_ver="${new%%_*}"
  echo "supabase migration repair --status reverted $old_ver"
  echo "supabase migration repair --status applied  $new_ver"
done

cat <<'EOF'

Then confirm the histories agree:

  supabase migration list

Every row should show the same version on both sides. If one does not, do NOT
run `db push` — fix the mismatch first.
────────────────────────────────────────────────────────────────────────────
EOF
