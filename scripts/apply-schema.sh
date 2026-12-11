#!/usr/bin/env bash
# Deploy-time schema step (runs before `next build` in CI/CD).
#
# Production runs PostgreSQL (DATABASE_URL in the host env). Applies pending
# migrations with `prisma migrate deploy`; if the migrations table is out of
# sync (e.g. the database was set up with `db push`), falls back to
# `prisma db push` — additive columns only, never destructive.
#
# Local/dev SQLite URLs are skipped entirely. The step never blocks the
# deployment: a failure logs a loud warning so the deployment can proceed
# while pointing at the exact remediation.
set -u

PRISMA=""
for c in "$PWD/node_modules/.bin/prisma" "$(command -v prisma || true)"; do
  [ -n "$c" ] && [ -x "$c" ] && PRISMA="$c" && break
done
if [ -z "$PRISMA" ]; then
  PRISMA="npx prisma"
fi

url="${DATABASE_URL:-}"
case "$url" in
  postgres://*|postgresql://*)
    echo "[apply-schema] PostgreSQL detected — applying migrations…"
    if "$PRISMA" migrate deploy --schema prisma/schema.postgres.prisma; then
      echo "[apply-schema] migrations applied ✔"
      exit 0
    fi
    echo "[apply-schema] migrate deploy failed — falling back to db push…"
    if "$PRISMA" db push --skip-generate --schema prisma/schema.postgres.prisma; then
      echo "[apply-schema] schema pushed (fallback) ✔"
      exit 0
    fi
    echo "[apply-schema] ⚠ could not apply the schema. Deploy proceeds, but the"
    echo "[apply-schema] ⚠ new columns may be missing — run manually against prod:"
    echo "[apply-schema] ⚠   DATABASE_URL=… npx prisma migrate deploy --schema prisma/schema.postgres.prisma"
    exit 0
    ;;
  *)
    echo "[apply-schema] DATABASE_URL is not PostgreSQL — skipping (local/dev)."
    exit 0
    ;;
esac
