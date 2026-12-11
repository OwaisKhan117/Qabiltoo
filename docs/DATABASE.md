# Database & Backend — Qabiltoo

**Stack (confirmed): Next.js 16 + Prisma + PostgreSQL (Supabase / Neon).**

The application is dual-provider by design:

| Mode | Provider | How it activates |
| --- | --- | --- |
| Production | PostgreSQL (Supabase / Neon) | Set `DATABASE_URL` to a `postgres://…` URL — the app switches automatically at runtime, zero code changes |
| Demo | SQLite (bundled, pre-seeded) | Default — powers the sandbox, local dev and the public Vercel demo |

Both Prisma clients are generated from schemas with **identical model and field
names**, so every API route works against either provider unchanged.

- `prisma/schema.prisma` — SQLite demo schema (same models)
- `prisma/schema.postgres.prisma` — PostgreSQL production schema, tables
  `@@map`'ed to the canonical snake_case names below

---

## 1. Tables

| Table | Purpose |
| --- | --- |
| `users` | Auth credentials: email/phone, **bcrypt password hash**, role (`user`/`admin`), active flag, last login |
| `profiles` | Matrimonial profiles (1:1 with `users`) |
| `photos` | One row per photo — **only the URL** (binaries live in object storage) |
| `states` | All Indian states (dropdowns) |
| `cities` | Indian cities scoped to a state (dropdowns) |
| `plans` | Pricing catalogue: Silver/Gold/Assisted × 3/6 months + Unlimited, with per-plan contact-unlock budgets |
| `subscriptions` | Active memberships per profile (status, start, expiry) |
| `payments` | Payment ledger (demo gateway; Razorpay/Stripe plug in later) |
| `conversations` | Chat threads (`threadKey` = sorted id pair, `lastMessageAt`) |
| `messages` | Chat messages |
| `blocks` | Block pairs — excluded from discovery and chat |
| `reports` | Moderation reports |
| `notifications` | Per-profile notifications |
| `contact_unlocks` | Ledger enforcing the per-plan contact-details limit |
| `profile_views` | Profile visit log |

Supporting tables carried over from existing features: `interests` (proposals),
`saved_profiles`, `otp_codes`, `verification_requests`, `success_stories`.

### Indexes

Fast filtering is indexed where it matters:

- `profiles`: `gender`, `city`, `state`
- `interests` / `messages` / `profile_views` / `saved_profiles`: both user-id columns
- `subscriptions` / `payments` / `photos` / `notifications`: `profileId`
- `contact_unlocks` / `blocks`: unique `(a, b)` pair + per-side indexes
- `cities`: `name`, `stateId`, composite `(stateId, popular, name)`

## 2. Migrations & seed

```bash
# Generate both Prisma clients (also runs automatically on install)
bun run db:generate && bun run db:generate:pg

# Apply the PostgreSQL migration (prisma/migrations/20260101000000_init)
DATABASE_URL="postgres://…" bun run db:migrate:pg

# Seed everything (same script works for both providers)
DATABASE_URL="postgres://…" bun run db:seed
# …or regenerate the bundled SQLite demo database:
bun run db:push && bun run db:seed

# Full town-level cities dataset (36 states/UTs, ~4,300 cities):
bun run db:seed:cities   # idempotent, safe to re-run
```

The seed (`scripts/seed.ts` + `scripts/seed-data.ts`) creates:

- **The demo accounts** — Ayesha (bride demo), all demo profiles, and the Admin
  (Operations) demo account. Passwords are stored as **bcrypt hashes**; demo
  members remain passwordless-friendly exactly as before, admin signs in with
  the admin password verified against the hash.
- **All Indian states and cities** for the dropdowns (served via
  `GET /api/locations`, cached for an hour). These curated hubs are stored with
  `popular: true` — see the cities-dataset section below.
- **The pricing plans** — sourced from `pricing/plans.ts` (single source of
  truth), including per-plan contact-unlock budgets.
- Subscriptions + payments for paid demo members, profile photos (URLs only),
  the Ayesha↔Zaid conversation and a sample contact unlock.

### Complete India cities dataset (`scripts/seed-cities.ts`)

`bun run db:seed:cities` imports the **complete town-level dataset** — all 36
states/UTs, ~4,300 cities — into the same `states`/`cities` tables the curated
seed uses. It is idempotent (upserts only, never deletes) and works against
both providers.

- **Source** — `scripts/data/india-states-cities.json`, a bundled India extract
  of [dr5hn/countries-states-cities-database](https://github.com/dr5hn/countries-states-cities-database)
  (ODbL). The app never calls an external API at runtime. A live re-fetch is
  available for one-off refreshes:
  `bun scripts/seed-cities.ts --source=countriesnow` (CountriesNow API, no key).
- **Cleaning** — trim + collapse spaces, case-insensitive per-state dedupe,
  legacy names renamed to current official ones (Bangalore → Bengaluru,
  "Prayagraj (Allahabad)" → Prayagraj, …). Same-name towns in different states
  (Aurangabad MH/BR, Bilaspur ×3, …) are genuine and kept. The city count per
  state is logged on every run.
- **`popular` flag** — `true` only for the curated major hubs the State
  dropdown has always shown. `GET /api/locations` filters on it, so the
  dropdown payload stays exactly what it was before the import while the
  tables also hold every town.
- **Additive columns** — `states.code` (ISO 3166-2 without the `IN-` prefix,
  e.g. `MH`) and `cities.popular`, added to both schemas.

Location APIs (read-only, same `{ error }` shape as the other routes):

| Endpoint | Purpose |
| --- | --- |
| `GET /api/locations/cities?state=<code\|id\|name>` | Complete city list of one state — popular hubs first, then everything else A-Z |
| `GET /api/locations/cities/search?state=…&q=…&limit=20` | Type-ahead search within one state (`limit` 1–100, default 20) |
| `GET /api/locations/cities/:id` | One city + its state — used to validate saved location data |

`state` accepts the ISO code (`MH`), the numeric state id, or the name in any
reasonable spelling (`delhi`, `Jammu and Kashmir`, `Orissa` are all resolved).

## 3. Security

- **Passwords** — bcrypt (cost 10) via `src/lib/auth/password.ts`. Plain-text
  passwords are never stored or logged. First-boot admin bootstrap uses
  `ADMIN_DEMO_PASSWORD` (env) and upgrades itself to a hash immediately.
- **Role-based access** — admin API routes use `requireAdminId()`, which checks
  the profile role AND the `users` row (role + active). Members cannot reach
  admin endpoints.
- **Rules enforced in the queries**
  - *Gender-based visibility*: a signed-in groom sees only brides (and
    vice-versa) — contradicting filters are overridden server-side
    (`GET /api/profiles`).
  - *City-based visibility*: profiles from the viewer's city rank first.
  - *Blocks*: blocked pairs never appear in discovery, proposals or chat.
  - *Chat only between groom and bride*: enforced in `/api/messages` and
    `/api/interests`, on top of the existing mutual-acceptance gate.
  - *Contact-unlock limit per plan*: `POST /api/contact-unlocks` reads the
    member's active subscription + plan budget from the database, counts
    unlocks in the subscription window (all-time for Unlimited) and refuses
    with an upgrade hint when exhausted. Free members cannot unlock at all.
    Re-unlocking the same member never spends twice.
- **Input validation** — every API body/query is validated with zod schemas.
- **Rate limiting** — sliding-window limiter (`src/lib/rate-limit.ts`):
  login 10 / 5 min per IP, chat 20 / min per sender, OTP 6 / 15 min, uploads
  and unlock attempts modestly capped. In-memory per instance; swap the Map
  for Redis/Upstash in multi-instance deployments (call sites unchanged).
  All knobs live in env (`RATE_LIMIT_*`, see `.env.example`).
- **CORS** — `src/middleware.ts` answers preflights and attaches CORS headers
  for `/api/*`. Same-origin always works; extra origins only via the
  `ALLOWED_ORIGINS` env allow-list.
- **Secrets** — read exclusively from environment variables. `.env.example`
  documents every variable; no keys are hardcoded.

## 4. Photos

Photos live in **object storage**; the database stores URLs only
(`photos.url`, profile `image`/`photos` JSON).

- Configure Supabase Storage via `SUPABASE_URL` + `SUPABASE_SERVICE_KEY`
  (+ `SUPABASE_STORAGE_BUCKET`). `POST /api/photos/upload` accepts multipart
  JPG/PNG/WebP (≤ 5 MB), stores the object, and saves the URL.
- Without storage credentials the demo falls back to the local
  `public/uploads` directory (dev/docker); serverless platforms get a clear
  501 asking for configuration.

## 5. Account deletion

`DELETE /api/account` with `{ profileId, password? }`:

- password-protected accounts must confirm their password,
- removes **all** user data in one transaction (profile, user, messages,
  conversations, proposals, notifications, views, saved profiles,
  subscriptions, payments, contact unlocks, blocks, photos, verifications,
  reports made and received, OTP codes),
- the platform operations (admin) account cannot self-delete,
- the navbar user menu exposes “Delete Account” with an explicit confirm
  dialog (desktop + mobile).

## 6. Async APIs

All API routes are `async` and non-blocking; independent reads/writes run in
parallel (`Promise.all`), heavy work never blocks the UI, and responses keep
their existing shapes — no routes were renamed and no fields removed.

## 7. Daily backups

See **docs/BACKUP.md** and `scripts/backup-db.sh` (cron-ready `pg_dump`
snapshots with retention pruning; SQLite demo file backup included).

## 8. Demo-mode notes

The public demo (qabiltoo.vercel.app) keeps running on the bundled SQLite
database so every reviewer flow works with zero setup. To run the real
PostgreSQL deployment:

1. Create a database on Supabase or Neon.
2. Set `DATABASE_URL` (pooled) + `DIRECT_URL` (direct) in your host env.
3. `bun run db:migrate:pg && DATABASE_URL="postgres://…" bun run db:seed`.
4. Restart the app — `[qabiltoo] database → postgresql (external)` confirms
   the switch.

## 9. Plans, auth & profile updates

### Membership plans (display names changed, ids never)

The catalogue in `src/components/qabiltoo/pricing/plans.ts` is the single
source of truth. Tier values and plan ids (`silver-3m`, `gold-3m`,
`assisted-3m`, `unlimited`, …) are stable identifiers used by checkout,
subscriptions, invoices and the database — only the member-facing labels
changed:

| Tier value (stable) | Display name | 3 Months | 6 Months | Contacts |
| --- | --- | --- | --- | --- |
| `Silver` | **Platinum** | ₹1,299 | ₹1,999 | 30 / 60 |
| `Gold` | **Diamond** | ₹2,499 | ₹3,799 | 50 / 120 |
| `Assisted` | **Assisted** | ₹6,999 | ₹11,999 | 100 / 180 |
| `Unlimited` | **Premium** | ₹9,999 one-time | — | 200 |

`bun run db:update-plans` applies the catalogue to the database and freezes
the purchased budget on every active subscription
(`subscriptions.contactUnlocksSnapshot`), so existing subscribers keep their
current benefits until expiry; new purchases get the new limits. The unlock
budget resolution order: snapshot → plan row → tier fallback
(`TIER_BUDGETS` in `/api/contact-unlocks`).

### Authentication

- **Username** = the member's email **or** mobile number; passwords are
  bcrypt-hashed, min 8 chars with letters and numbers (policy in
  `types.ts` → `passwordIssue`).
- **Registration** collects a self-chosen password (Step 2 of onboarding)
  and creates the `users` row with the hash.
- **Change Password** — `POST /api/auth/change-password` (5 / 15 min per IP).
  Verifies the current password, rejects reuse, bumps
  `users.sessionEpoch` — every other session holding an older epoch is
  signed out (`POST /api/auth/session-check` detects it client-side).
- **Forgot Password** — `POST /api/auth/forgot-password` +
  `POST /api/auth/reset-password` (one-time code via `otp_codes`; demo shows
  the code on screen, production wires an email/SMS gateway).
- Accounts created by the admin or with auto-generated credentials carry
  `users.mustChangePassword` — the first login forces a password change
  before the app can be used. Temporary passwords are delivered through the
  same secure (email/SMS) channel; plain text is never stored or logged.
- Login remains rate-limited (10 / 5 min per IP) and OTP-only demo accounts
  are unchanged.

### Profile updates

- **Maslak** (`profiles.maslak` + free-text `maslakOther` for "Other") —
  asked during registration (Faith step), editable in Edit Profile →
  "Faith & practice", shown on the profile view and filterable in Discover
  (`GET /api/profiles?maslak=…`). Validated server-side against
  `MASLAK_OPTIONS`.
- **Religious Level** options are now Normal / Moderate / Practicing
  (legacy stored values remain readable and selectable via `withCurrent`).
- **"What you seek in a spouse"** was removed from the registration career
  step, Edit Profile, the profile view and the create/update API schemas.
  The `profiles.partnerPreference` column and its data are kept untouched.
- **"Save for Later"** (bookmarks) was removed everywhere; the
  `saved_profiles` table and its data are kept untouched.
- **View Contact** sits next to the Message button on the profile view and
  reuses `POST /api/contact-unlocks` — plan budget enforced server-side,
  confirmation shows the remaining contact count, re-opening is free.
- Marital Status renders in full everywhere (no truncation/ellipsis).
