import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { z } from "zod";
import { verifyPassword } from "@/lib/auth/password";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/account — account deletion that removes the user's data.
 *
 * Irreversible. Removes the profile and every record tied to it in a single
 * transaction: subscriptions, payments, contact unlocks, blocks, messages,
 * conversations, proposals, notifications, profile views, saved profiles,
 * photos, verification requests, reports (made and received), OTP codes and
 * the auth user row.
 *
 * • Password-protected accounts must confirm their password.
 * • The platform operations account (admin) cannot self-delete.
 */

const deleteSchema = z.object({
  profileId: z.string().min(1).max(64),
  password: z.string().max(128).optional(),
});

export async function DELETE(req: NextRequest) {
  try {
    const rl = rateLimit(`delete-account:${clientIp(req.headers)}`, 3, 10 * 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Too many attempts. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const parsed = deleteSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid data" },
        { status: 400 }
      );
    }
    const { profileId } = parsed.data;

    const profile = await db.profile.findUnique({ where: { id: profileId } });
    if (!profile) {
      return NextResponse.json({ error: "Profile not found" }, { status: 404 });
    }

    // The operations account keeps the platform running — no self-deletion.
    if (profile.role === "admin") {
      return NextResponse.json(
        { error: "The platform operations account cannot be deleted." },
        { status: 403 }
      );
    }

    const account = await db.user.findUnique({ where: { profileId: profile.id } });

    // Password-protected accounts must confirm the password.
    if (account?.passwordHash) {
      const password = parsed.data.password?.trim() ?? "";
      if (!password) {
        return NextResponse.json(
          { error: "Please confirm your password to delete your account.", passwordRequired: true },
          { status: 401 }
        );
      }
      const ok = await verifyPassword(password, account.passwordHash);
      if (!ok) {
        return NextResponse.json(
          { error: "Incorrect password. Your account was not deleted.", passwordRequired: true },
          { status: 401 }
        );
      }
    }

    // Cascading removal — children first, then the profile and user rows.
    await db.$transaction([
      db.payment.deleteMany({ where: { profileId: profile.id } }),
      db.subscription.deleteMany({ where: { profileId: profile.id } }),
      db.contactUnlock.deleteMany({
        where: { OR: [{ requesterId: profile.id }, { targetId: profile.id }] },
      }),
      db.block.deleteMany({
        where: { OR: [{ blockerId: profile.id }, { blockedId: profile.id }] },
      }),
      db.conversation.deleteMany({
        where: {
          OR: [
            { participantAId: profile.id },
            { participantBId: profile.id },
            { threadKey: { contains: profile.id } },
          ],
        },
      }),
      db.message.deleteMany({
        where: { OR: [{ fromId: profile.id }, { toId: profile.id }] },
      }),
      db.interest.deleteMany({
        where: { OR: [{ fromId: profile.id }, { toId: profile.id }] },
      }),
      db.savedProfile.deleteMany({
        where: { OR: [{ fromId: profile.id }, { toId: profile.id }] },
      }),
      db.profileView.deleteMany({
        where: { OR: [{ viewerId: profile.id }, { profileId: profile.id }] },
      }),
      db.notification.deleteMany({ where: { profileId: profile.id } }),
      db.verificationRequest.deleteMany({ where: { profileId: profile.id } }),
      db.report.deleteMany({
        where: { OR: [{ profileId: profile.id }, { reporterId: profile.id }] },
      }),
      db.photo.deleteMany({ where: { profileId: profile.id } }),
      db.otpCode.deleteMany({ where: { phone: profile.phone ?? "__never__" } }),
      db.user.deleteMany({ where: { profileId: profile.id } }),
      db.profile.delete({ where: { id: profile.id } }),
    ]);

    return NextResponse.json({ ok: true, deleted: profile.id });
  } catch (error) {
    console.error("DELETE /api/account error:", error);
    return NextResponse.json({ error: "Failed to delete account" }, { status: 500 });
  }
}
