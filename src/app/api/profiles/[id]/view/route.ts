import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { z } from "zod";

export const dynamic = "force-dynamic";

const viewSchema = z.object({
  viewerId: z.string().min(1).max(64),
  profileId: z.string().min(1).max(64),
});

/** Record a profile view (deduped per viewer+profile within 24h). */
export async function POST(req: NextRequest) {
  try {
    const parsed = viewSchema.safeParse(await req.json());
    const viewerId = parsed.success ? parsed.data.viewerId : undefined;
    const profileId = parsed.success ? parsed.data.profileId : undefined;
    if (!viewerId || !profileId || viewerId === profileId) {
      return NextResponse.json({ ok: true, skipped: true });
    }

    // Validate both profiles exist — bogus ids get a clean 400, not a 500 FK error
    const [viewer, target] = await Promise.all([
      db.profile.findUnique({ where: { id: viewerId }, select: { id: true } }),
      db.profile.findUnique({ where: { id: profileId }, select: { id: true } }),
    ]);
    if (!viewer || !target) {
      return NextResponse.json({ error: "Unknown viewerId or profileId" }, { status: 400 });
    }

    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const recent = await db.profileView.findFirst({
      where: { viewerId, profileId, createdAt: { gt: since } },
    });
    if (recent) return NextResponse.json({ ok: true, deduped: true });

    await db.profileView.create({ data: { viewerId, profileId } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("POST /api/profiles/[id]/view error:", error);
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}
