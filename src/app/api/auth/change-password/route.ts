import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { z } from "zod";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { passwordIssue } from "@/lib/qabiltoo/types";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/change-password
 *
 * Change Password (My Profile → Settings): verifies the current password,
 * enforces the strength policy and rejects reusing the old password. On
 * success the user's sessionEpoch is bumped — every other session that
 * logged in earlier is considered signed out, while the current session
 * receives the new epoch.
 */

const schema = z.object({
  profileId: z.string().min(1, "Sign in first").max(64),
  currentPassword: z.string().min(1, "Please enter your current password").max(128),
  newPassword: z.string().min(1, "Please enter a new password").max(128),
  // confirmPassword is validated client-side too; enforced here when present
  confirmPassword: z.string().max(128).optional(),
});

export async function POST(req: NextRequest) {
  try {
    // Password changes are rare, deliberate actions — strict rate limit.
    const rl = rateLimit(`change-password:${clientIp(req.headers)}`, 5, 15 * 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Too many password-change attempts. Please wait a while and try again." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid data" },
        { status: 400 }
      );
    }
    const { profileId, currentPassword, newPassword } = parsed.data;

    if (parsed.data.confirmPassword !== undefined && parsed.data.confirmPassword !== newPassword) {
      return NextResponse.json({ error: "New passwords do not match." }, { status: 400 });
    }

    const strength = passwordIssue(newPassword);
    if (strength) {
      return NextResponse.json({ error: strength }, { status: 400 });
    }
    if (newPassword === currentPassword) {
      return NextResponse.json(
        { error: "The new password must be different from the current one." },
        { status: 400 }
      );
    }

    const profile = await db.profile.findUnique({ where: { id: profileId } });
    if (!profile) {
      return NextResponse.json({ error: "Profile not found" }, { status: 404 });
    }

    const account = await db.user.findUnique({ where: { profileId: profile.id } });
    if (!account?.passwordHash) {
      return NextResponse.json(
        { error: "This account has no password yet — use Forgot Password to set one." },
        { status: 400 }
      );
    }

    const ok = await verifyPassword(currentPassword, account.passwordHash);
    if (!ok) {
      return NextResponse.json(
        { error: "Your current password is incorrect." },
        { status: 401 }
      );
    }

    const [hash] = await Promise.all([hashPassword(newPassword)]);
    const nextEpoch = account.sessionEpoch + 1;

    await db.user.update({
      where: { id: account.id },
      data: {
        passwordHash: hash,
        sessionEpoch: nextEpoch,
        mustChangePassword: false,
      },
    });

    return NextResponse.json({
      ok: true,
      // The current session adopts this epoch; older sessions are now invalid.
      sessionEpoch: nextEpoch,
      otherSessionsLoggedOut: true,
    });
  } catch (error) {
    console.error("POST /api/auth/change-password error:", error);
    return NextResponse.json({ error: "Failed to change password" }, { status: 500 });
  }
}
