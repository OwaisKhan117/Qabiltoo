import fs from "fs";
import path from "path";
import { PrismaClient as SQLiteClient } from "@prisma/client";
import { PrismaClient as PostgresClient } from "@/generated/prisma-pg";

/**
 * Runtime database resolution — two modes, zero config:
 *
 * 1. PostgreSQL (production): when DATABASE_URL is a postgres:// (or
 *    postgresql://) URL — Supabase, Neon or any Postgres — the app talks to
 *    the real database using the PostgreSQL client generated from
 *    prisma/schema.postgres.prisma. Secrets come from the environment only.
 *
 * 2. SQLite demo (default): the seeded demo database ships inside the
 *    deployment bundle, so the demo works everywhere:
 *    - Local / sandbox: DATABASE_URL or the committed db (db/custom.db).
 *    - Serverless (Vercel): /var/task is read-only and /tmp starts empty,
 *      so on first use we copy the bundled db to a writable location (/tmp).
 *      Writes work and data resets on cold starts.
 *
 * Both Prisma clients are generated from schemas with identical model and
 * field names, so the rest of the app is provider-agnostic.
 */

type Db = InstanceType<typeof SQLiteClient>;

const BUNDLED_DB = path.join(process.cwd(), "db", "custom.db");
const MIN_SEEDED_SIZE = 4096; // an initialised SQLite file is always larger than one page

function isPostgresUrl(url: string): boolean {
  return /^postgres(ql)?:\/\//i.test(url.trim());
}

function isSeeded(file: string): boolean {
  try {
    return fs.statSync(file).size > MIN_SEEDED_SIZE;
  } catch {
    return false;
  }
}

function isWritable(target: string): boolean {
  try {
    if (fs.existsSync(target)) {
      fs.accessSync(target, fs.constants.W_OK);
      return true;
    }
    const dir = path.dirname(target);
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Copy the bundled demo database into place (atomic via temp file + rename). */
function seedFromBundle(destination: string): void {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const tmp = `${destination}.seed-${process.pid}-${Date.now()}`;
  fs.copyFileSync(BUNDLED_DB, tmp);
  fs.renameSync(tmp, destination);
}

function resolveDbFile(): string {
  const configured = process.env.DATABASE_URL?.replace(/^file:/, "").trim();
  const bundledAvailable = isSeeded(BUNDLED_DB);

  const candidates: string[] = [];
  if (configured) candidates.push(configured);
  candidates.push(BUNDLED_DB, "/tmp/qabiltoo-demo.db");

  // 1) Any candidate that is already seeded AND writable wins.
  for (const candidate of candidates) {
    if (isSeeded(candidate) && isWritable(candidate)) return candidate;
  }

  // 2) Seed the first writable candidate from the bundled database.
  for (const candidate of candidates) {
    if (isWritable(candidate)) {
      if (bundledAvailable) seedFromBundle(candidate);
      return candidate;
    }
  }

  // 3) Last resort — bundled file (may be read-only: reads still work).
  return bundledAvailable ? BUNDLED_DB : (configured ?? BUNDLED_DB);
}

function createDb(): Db {
  const url = process.env.DATABASE_URL?.trim() ?? "";

  // ── PostgreSQL (production: Supabase / Neon) ────────────────────────────
  if (isPostgresUrl(url)) {
    if (process.env.NODE_ENV !== "test") {
      console.log("[qabiltoo] database → postgresql (external)");
    }
    // Identical model surface — safe cast keeps a single Db type app-wide.
    return new PostgresClient({
      datasources: { db: url },
      log: process.env.NODE_ENV === "production" ? ["error"] : ["query"],
    }) as unknown as Db;
  }

  // ── SQLite demo (default) ───────────────────────────────────────────────
  const dbFile = resolveDbFile();
  const datasourceUrl = `file:${dbFile}`;

  if (process.env.NODE_ENV !== "test") {
    console.log(`[qabiltoo] database → ${dbFile}`);
  }
  return new SQLiteClient({
    datasourceUrl,
    log: process.env.NODE_ENV === "production" ? ["error"] : ["query"],
  });
}

const globalForPrisma = globalThis as unknown as {
  prisma: Db | undefined;
};

export const db: Db = globalForPrisma.prisma ?? createDb();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
