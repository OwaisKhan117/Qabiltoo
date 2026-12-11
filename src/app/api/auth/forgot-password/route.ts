import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { z } from "zod";
import type { Profile } from "@prisma/client";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/forgot-password — step 1 of the reset flow.
 *
 * Sends a one-time code to the account identified by email OR mobile number.
 * The code reuses the otp_codes table (the identifier is stored in its phone
 * column). Demo mode shows the code on screen — production sends it by
 * email/SMS gateway. The response never reveals whether the account exists
 * (no user enumeration).
 */

const schema = z.object({
  identifier: z.string().min(3, "Enter your email or mobile number").max(120),
});

export async function POST(req: NextRequest) {
  try {
    const rl = rateLimit(`forgot-password:${clientIp(req.headers)}`, 5, 15 * 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Too many reset requests. Please wait a while and try again." },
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

    // Demo mode: fixed, predictable code (same convention as the sign-in OTP).
    const code = "1234";

    if (profile) {
      // Identifier stored in otpCode.phone — a channel key, email or phone.
      await db.otpCode.create({
        data: {
          phone: email ?? phoneCandidates[0] ?? raw,
          code,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        },
      });
    }

    // Same response for known and unknown accounts (no enumeration).
    return NextResponse.json({
      sent: true,
      devCode: code,
      channel: email ? "email" : "sms",
    });
  } catch (error) {
    console.error("POST /api/auth/forgot-password error:", error);
    return NextResponse.json({ error: "Failed to send the reset code" }, { status: 500 });
  }
}
