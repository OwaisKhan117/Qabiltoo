#!/usr/bin/env bash
# ─── Qabiltoo — daily database backup ────────────────────────────────────────
#
# PostgreSQL (production — Supabase / Neon):
#   Reads DATABASE_URL from the environment (or .env) and writes a compressed
#   pg_dump archive to ./backups/YYYY-MM-DD/…dump.gz. Schedule it with cron.
#
#   Daily at 02:30 (server time), keep 14 days:
#     30 2 * * * cd /srv/qabiltoo && ./scripts/backup-db.sh >> /var/log/qabiltoo-backup.log 2>&1
#
#   With retention pruning via find (see CLEAN_DAYS below).
#
# SQLite demo (local/docker):
#   The demo database is a single file — back it up by copying db/custom.db
#   (the script also does this when DATABASE_URL is a file: URL).
#
# Restore (PostgreSQL):
#   pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" backups/<file>.dump
# ─────────────────────────────────────────────────────────────────────────────

set -euo pipefail

cd "$(dirname "$0")/.."

# Load .env when present (DATABASE_URL etc.); values already set win.
if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

BACKUP_DIR="${BACKUP_DIR:-backups}"
CLEAN_DAYS="${CLEAN_DAYS:-14}"
STAMP="$(date +%F_%H%M%S)"
mkdir -p "$BACKUP_DIR"

if [[ "${DATABASE_URL:-}" =~ ^postgres ]]; then
  OUT="$BACKUP_DIR/qabiltoo-$STAMP.dump"
  echo "[backup] dumping PostgreSQL → $OUT"
  # Custom-format compressed dump; works with Supabase/Neon pooled or direct URLs.
  pg_dump --format=custom --no-owner --no-privileges --file="$OUT" "$DATABASE_URL"
  echo "[backup] ok ($(du -h "$OUT" | cut -f1))"
elif [[ "${DATABASE_URL:-}" =~ ^file: ]]; then
  DB_FILE="${DATABASE_URL#file:}"
  DB_FILE="${DB_FILE/#\~/$HOME}"
  OUT="$BACKUP_DIR/qabiltoo-sqlite-$STAMP.db.gz"
  echo "[backup] copying SQLite demo db ($DB_FILE) → $OUT"
  gzip -c "$DB_FILE" > "$OUT"
  echo "[backup] ok ($(du -h "$OUT" | cut -f1))"
else
  echo "[backup] DATABASE_URL is not set (postgres://… or file:…). Nothing to do." >&2
  exit 1
fi

# Prune old backups.
find "$BACKUP_DIR" -name 'qabiltoo-*' -type f -mtime +"$CLEAN_DAYS" -print -delete |
  sed 's/^/[backup] pruned: /'

echo "[backup] done."
