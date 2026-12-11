-- Additive columns for the Qabiltoo updates:
--   1. Maslak (faith school of thought) on profiles — optional free fields.
--   2. Auth hardening on users — mustChangePassword (forced first-login
--      change for admin/auto-generated credentials) and sessionEpoch
--      (bumped on password change so other sessions are logged out).
--   3. Frozen contact-unlock budget on subscriptions — existing
--      subscribers keep the benefits they paid for until expiry.
-- All statements are idempotent (IF NOT EXISTS) and additive — no data
-- is modified or removed.

ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "maslak" TEXT;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "maslakOther" TEXT;

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "sessionEpoch" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "contactUnlocksSnapshot" INTEGER;
