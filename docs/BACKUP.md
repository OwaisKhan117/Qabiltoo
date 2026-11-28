# Daily Backups — Qabiltoo

## PostgreSQL (production — Supabase / Neon)

`scripts/backup-db.sh` produces a compressed `pg_dump` archive per run and
prunes anything older than `CLEAN_DAYS` (default 14). It reads `DATABASE_URL`
from the environment or your `.env`.

### Manual run

```bash
DATABASE_URL="postgres://…" ./scripts/backup-db.sh
# → backups/qabiltoo-2026-01-01_023000.dump
```

### Daily schedule (cron)

Daily at 02:30, keeping 14 days of snapshots:

```cron
30 2 * * * cd /srv/qabiltoo && ./scripts/backup-db.sh >> /var/log/qabiltoo-backup.log 2>&1
```

With the retention prune built into the script. Rotate the log separately if
needed (logrotate) — the log is small.

### Managed provider backups (recommended on top of dumps)

- **Supabase** — paid plans include daily automatic backups (Dashboard →
  Database → Backups); enable Point-in-Time Recovery if available.
- **Neon** — the platform keeps restore windows per branch; combine with the
  cron dump above for off-provider copies.

Best practice: keep the cron dumps on a different machine/bucket than the
database host (e.g. object storage with lifecycle rules).

### Restore

```bash
# List archive contents
pg_restore --list backups/qabiltoo-<stamp>.dump

# Restore into an empty database (drop-and-recreate objects)
pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" \
  backups/qabiltoo-<stamp>.dump
```

After restoring, restart the app instances so Prisma pools reconnect cleanly.

## SQLite demo database (local / docker)

The demo DB is a single file — `db/custom.db` (committed, pre-seeded).

```bash
# Included in the same script (copies + gzips the file):
./scripts/backup-db.sh
# → backups/qabiltoo-sqlite-<stamp>.db.gz
```

Or copy `db/custom.db` anywhere safe; restore by replacing the file and
restarting. Note the Vercel demo copies this file into `/tmp` per instance —
demo data is intentionally ephemeral there, so backups target the committed
file in the repository, not the serverless copies.

## Verification checklist (monthly)

1. `pg_restore --list <newest dump>` succeeds and table count ≥ 20.
2. Restore the dump into a scratch database and boot the app against it.
3. Confirm cron actually ran: `grep backup /var/log/qabiltoo-backup.log | tail`.
4. Confirm retention pruning keeps ~14 days and nothing newer.
