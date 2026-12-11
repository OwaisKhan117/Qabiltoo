import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { z } from "zod";
import type { Profile } from "@prisma/client";
import { hashPassword } from "@/lib/auth/password";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { passwordIssue } from "@/lib/qabiltoo/types";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/reset-password — step 2 of the reset flow.
 *
 * Verifies the one-time code sent by /api/auth/forgot-password and sets the
 * new password (strength policy enforced). All other sessions are logged out
 * by bumping the sessionEpoch; mustChangePassword is cleared.
 */

const schema = z.object({
  identifier: z.string().min(3, "Enter your email or mobile number").max(120),
  code: z.string().min(4).max(6),
  newPassword: z.string().min(1, "Please enter a new password").max(128),
});

export async function POST(req: NextRequest) {
  try {
    const rl = rateLimit(`reset-password:${clientIp(req.headers)}`, 10, 15 * 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Too many attempts. Please wait a while and try again." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 }
      );
    }

    const raw = parsed.data.identifier.trim().toLowerCase();
    const strength = passwordIssue(parsed.data.newPassword);
    if (strength) {
      return NextResponse.json({ error: strength }, { status: 400 });
    }

    // Resolve the account the same way forgot-password did.
    const email = raw.includes("@") ? raw : null;
    const digits = raw.replace(/\D/g, "");
    const phoneCandidates: string[] = [];
    if (!email && digits.length >= 8) {
      phoneCandidates.push(digits, `+${digits}`);
      if (digits.length === 10) phoneCandidates.push(`+91${digits}`);
      if (digits.length === 12 && digits.startsWith("91")) phoneCandidates.push(`+${digits}`);
    }

    let profile: Profile | null = null;
    if (email) {
      profile = await db.profile.findUnique({ where: { email } });
    } else {
      for (const phone of phoneCandidates) {
        profile = await db.profile.findUnique({ where: { phone } });
        if (profile) break;
      }
    }

    if (!profile) {
      return NextResponse.json(
        { error: "Invalid or expired code. Please request a new one." },
        { status: 401 }
      );
    }

    const identifier = email ?? phoneCandidates[0] ?? raw;
    const otp = await db.otpCode.findFirst({
      where: {
        phone: identifier,
        code: parsed.data.code,
        consumed: false,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });

    if (!otp) {
      return NextResponse.json(
        { error: "Invalid or expired code. For this demo the code is 1234." },
        { status: 401 }
      );
    }

    const account = await db.user.findUnique({ where: { profileId: profile.id } });
    const [hash] = await Promise.all([
      hashPassword(parsed.data.newPassword),
      db.otpCode.update({ where: { id: otp.id }, data: { consumed: true } }),
    ]);

    await db.user.upsert({
      where: { profileId: profile.id },
      create: {
        profileId: profile.id,
        email: profile.email,
        phone: profile.phone,
        passwordHash: hash,
      },
      update: {
        passwordHash: hash,
        mustChangePassword: false,
        sessionEpoch: (account?.sessionEpoch ?? 0) + 1,
      },
    });

    return NextResponse.json({
      ok: true,
      // Other sessions are now invalid — sign in again with the new password.
      otherSessionsLoggedOut: true,
    });
  } catch (error) {
    console.error("POST /api/auth/reset-password error:", error);
    return NextResponse.json({ error: "Failed to reset password" }, { status: 500 });
  }
}
