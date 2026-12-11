import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { z } from "zod";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/session-check
 *
 * Lightweight session validation: the client sends the profileId and the
 * users.sessionEpoch it logged in with. When the epoch no longer matches
 * (a password change bumped it) the session is treated as logged out.
 * Missing epoch (older persisted session) is accepted for compatibility.
 */

const schema = z.object({
  profileId: z.string().min(1).max(64),
  epoch: z.number().int().min(0).nullable().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }
    const { profileId, epoch } = parsed.data;

    if (epoch === null || epoch === undefined) {
      return NextResponse.json({ valid: true });
    }

    const account = await db.user.findUnique({
      where: { profileId },
      select: { isActive: true, sessionEpoch: true, mustChangePassword: true },
    });

    if (!account || !account.isActive) {
      return NextResponse.json({ valid: false });
    }

    return NextResponse.json({
      valid: account.sessionEpoch === epoch,
      mustChangePassword: account.mustChangePassword,
    });
  } catch (error) {
    console.error("POST /api/auth/session-check error:", error);
    return NextResponse.json({ error: "Failed to check session" }, { status: 500 });
  }
}
