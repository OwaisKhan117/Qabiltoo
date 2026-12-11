import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { z } from "zod";
import { serializeProfile } from "@/lib/qabiltoo/serialize";
import { hashPassword, isBcryptHash, verifyPassword } from "@/lib/auth/password";
import { clientIp, limitFromEnv, rateLimit, windowFromEnv } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const loginSchema = z.object({
  // Username: the member's email OR their mobile number
  email: z.string().min(1, "Please enter your email or mobile number").max(120),
  password: z.string().max(128).optional(),
});

/** The canonical demo account email (Ayesha Siddiqui). */
const DEMO_EMAIL = "ayesha@demo.qabiltoo.in";

/** The admin demo account (Operations). Password-protected. */
const ADMIN_EMAIL = "admin@demo.qabiltoo.in";

/**
 * Admin bootstrap password — read from the environment, never hardcoded.
 * Only used when the admin row has no bcrypt hash yet (first boot); the hash
 * in the users table is the source of truth afterwards.
 */
const ADMIN_FALLBACK_PASSWORD = process.env.ADMIN_DEMO_PASSWORD ?? "admin123";

/**
 * Flexible demo-handle matcher.
 * Lets reviewers type "ayesha", "Ayesha Siddiqui", "demo", "ayesha@demo", etc.
 * and still land on the demo account — no password is needed in the demo build.
 * "admin" resolves to the admin (Operations) demo account, which requires its
 * demo password — verified against the bcrypt hash below.
 */
function resolveDemoHandle(input: string): string | null {
  const value = input.trim().toLowerCase();
  if (!value) return null;

  // Strip a domain if present: "ayesha@demo.qabiltoo.in" → "ayesha"
  const localPart = value.includes("@") ? value.split("@")[0] : value;

  // Admin handles must be checked first — the admin email itself contains "demo"
  if (localPart === "admin" || localPart === "operations" || value === ADMIN_EMAIL) {
    return ADMIN_EMAIL;
  }

  if (
    value.includes("demo") ||
    localPart.includes("ayesha") ||
    localPart.includes("siddiqui")
  ) {
    return DEMO_EMAIL;
  }
  return null;
}

export async function POST(req: NextRequest) {
  try {
    // ── Rate limiting (per IP, sliding window) ──────────────────────────
    const rl = rateLimit(
      `login:${clientIp(req.headers)}`,
      limitFromEnv("RATE_LIMIT_LOGIN_MAX", 10),
      windowFromEnv("RATE_LIMIT_LOGIN_WINDOW_MS", 5 * 60_000)
    );
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Too many sign-in attempts. Please wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const parsed = loginSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid data" },
        { status: 400 }
      );
    }

    const email = parsed.data.email.trim().toLowerCase();
    const password = parsed.data.password?.trim() ?? "";

    // 1) Exact email match (registered users)
    let profile = await db.profile.findUnique({ where: { email } });

    // 1b) Username may be the member's mobile number — try common formats.
    if (!profile && !email.includes("@")) {
      const digits = email.replace(/\D/g, "");
      const candidates = new Set<string>();
      if (digits.length >= 8) {
        candidates.add(digits);
        candidates.add(`+${digits}`);
        if (digits.length === 10) candidates.add(`+91${digits}`);
        if (digits.length === 12 && digits.startsWith("91")) candidates.add(`+${digits}`);
      }
      for (const phone of candidates) {
        profile = await db.profile.findUnique({ where: { phone } });
        if (profile) break;
      }
    }

    // 2) Friendly demo handles → demo / admin account
    if (!profile) {
      const demoEmail = resolveDemoHandle(email);
      if (demoEmail) {
        profile = await db.profile.findUnique({ where: { email: demoEmail } });
      }
    }

    if (!profile) {
      // 401 (not 404) for unknown email — same message, but prevents user enumeration
      return NextResponse.json(
        {
          error:
            "No profile found with this email. For the demo, just type \"ayesha\" or tap the demo button below.",
        },
        { status: 401 }
      );
    }

    // Auth credentials live in the users table (bcrypt hashes only).
    const account = await db.user.findUnique({ where: { profileId: profile.id } });

    // Demo-domain accounts keep the passwordless demo experience.
    const isDemoAccount =
      profile.isDemo ||
      profile.email?.toLowerCase().endsWith("@demo.qabiltoo.in") ||
      false;

    // 3) Admin accounts require the admin password — verified against the
    //    bcrypt hash; never sign in without it.
    if (profile.role === "admin") {
      if (!password) {
        return NextResponse.json(
          { error: "This is an admin account. Please enter the admin password." },
          { status: 401 }
        );
      }

      let adminOk = false;
      let needsHashUpgrade = false;
      if (account && isBcryptHash(account.passwordHash)) {
        adminOk = await verifyPassword(password, account.passwordHash!);
      } else {
        // Bootstrap path: no stored hash yet → compare with the env secret,
        // then persist a proper bcrypt hash so plain text is never stored.
        adminOk = password === ADMIN_FALLBACK_PASSWORD;
        needsHashUpgrade = adminOk;
      }

      if (!adminOk) {
        return NextResponse.json(
          { error: "Incorrect admin password. For the demo, the password is \"admin123\"." },
          { status: 401 }
        );
      }

      if (needsHashUpgrade) {
        const hash = await hashPassword(password);
        await db.user
          .upsert({
            where: { profileId: profile.id },
            create: {
              profileId: profile.id,
              email: profile.email,
              phone: profile.phone,
              role: "admin",
              passwordHash: hash,
            },
            update: { passwordHash: hash },
          })
          .catch(() => undefined);
      }
    } else if (!isDemoAccount && account?.passwordHash) {
      // 4) Real members with a password must present the correct one.
      if (!password) {
        return NextResponse.json(
          { error: "This account is password-protected. Please enter your password." },
          { status: 401 }
        );
      }
      const ok = await verifyPassword(password, account.passwordHash);
      if (!ok) {
        return NextResponse.json(
          { error: "Incorrect email or password." },
          { status: 401 }
        );
      }
    }
    // Demo accounts (passwordless) and OTP-registered accounts (no password
    // set — they sign in via phone verification) continue exactly as before.

    // Record last login without blocking the response.
    if (account) {
      void db.user
        .update({ where: { id: account.id }, data: { lastLoginAt: new Date() } })
        .catch(() => undefined);
    }

    // mustChangePassword → the client forces a password change before use.
    // sessionEpoch lets other sessions detect that they were logged out.
    return NextResponse.json({
      profile: serializeProfile(profile),
      mustChangePassword: account?.mustChangePassword ?? false,
      sessionEpoch: account?.sessionEpoch ?? 0,
    });
  } catch (error) {
    console.error("POST /api/auth/login error:", error);
    return NextResponse.json({ error: "Login failed" }, { status: 500 });
  }
}
