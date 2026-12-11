import { NextRequest, NextResponse } from "next/server";
import { resolveStateParam } from "@/lib/qabiltoo/location-lookup";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/locations/cities?state=<stateCode or stateId>
 *
 * Complete city/town list of one Indian state or UT, served from the
 * State/City tables seeded by scripts/seed-cities.ts (36 states, ~4,300
 * cities). Popular hubs come first, everything else follows, each group
 * sorted A to Z.
 *
 * Response: { "state": "Maharashtra", "count": 545,
 *             "cities": [ { "id": 1, "name": "Mumbai", "popular": true } ] }
 */
export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get("state");
  if (!raw?.trim()) {
    return NextResponse.json(
      { error: "Missing required query parameter: state (stateCode or stateId)" },
      { status: 400 },
    );
  }

  try {
    const state = await resolveStateParam(raw);
    if (!state) {
      return NextResponse.json({ error: `Unknown state: "${raw}"` }, { status: 404 });
    }

    const cities = await db.city.findMany({
      where: { stateId: state.id },
      orderBy: [{ popular: "desc" }, { name: "asc" }],
      select: { id: true, name: true, popular: true },
    });

    return NextResponse.json({ state: state.name, count: cities.length, cities });
  } catch (error) {
    console.error("GET /api/locations/cities error:", error);
    return NextResponse.json({ error: "Failed to fetch cities" }, { status: 500 });
  }
}
