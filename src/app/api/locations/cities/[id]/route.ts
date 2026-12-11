import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/locations/cities/:id
 *
 * Single city with its state — used to validate saved location data.
 *
 * Response: { "city": { "id": 1, "name": "Mumbai", "popular": true,
 *                       "state": { "id": 20, "name": "Maharashtra", "code": "MH" } } }
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  try {
    if (!/^\d+$/.test(id)) {
      return NextResponse.json({ error: `Invalid city id: "${id}"` }, { status: 404 });
    }

    const city = await db.city.findUnique({
      where: { id: Number(id) },
      select: {
        id: true,
        name: true,
        popular: true,
        state: { select: { id: true, name: true, code: true } },
      },
    });

    if (!city) {
      return NextResponse.json({ error: `No city with id ${id}` }, { status: 404 });
    }

    return NextResponse.json({ city });
  } catch (error) {
    console.error("GET /api/locations/cities/[id] error:", error);
    return NextResponse.json({ error: "Failed to fetch city" }, { status: 500 });
  }
}
