import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { z } from "zod";

export const dynamic = "force-dynamic";

const getSchema = z.object({ profileId: z.string().min(1).max(64) });
const markReadSchema = z.object({ profileId: z.string().min(1).max(64) });

export async function GET(req: NextRequest) {
  try {
    const parsed = getSchema.safeParse({
      profileId: req.nextUrl.searchParams.get("profileId") ?? "",
    });
    if (!parsed.success) {
      return NextResponse.json({ error: "profileId required" }, { status: 400 });
    }
    const profileId = parsed.data.profileId;
    const notifications = await db.notification.findMany({
      where: { profileId },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return NextResponse.json({ notifications });
  } catch (error) {
    console.error("GET /api/notifications error:", error);
    return NextResponse.json({ error: "Failed to fetch notifications" }, { status: 500 });
  }
}

/** Mark all notifications read for a profile */
export async function POST(req: NextRequest) {
  try {
    const parsed = markReadSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "profileId required" }, { status: 400 });
    }
    await db.notification.updateMany({
      where: { profileId: parsed.data.profileId, read: false },
      data: { read: true },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("POST /api/notifications error:", error);
    return NextResponse.json({ error: "Failed to mark read" }, { status: 500 });
  }
}
