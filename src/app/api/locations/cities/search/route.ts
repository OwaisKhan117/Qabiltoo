import { NextRequest, NextResponse } from "next/server";
import { resolveStateParam } from "@/lib/qabiltoo/location-lookup";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/locations/cities/search?state=<stateCode>&q=<text>&limit=20
 *
 * Type-ahead search within one state's cities. Same ordering as the list
 * endpoint: popular hubs first, then A to Z. `limit` defaults to 20 (1-100).
 *
 * Response: { "state": "Maharashtra", "query": "mum", "count": 1,
 *             "cities": [ { "id": 1, "name": "Mumbai", "popular": true } ] }
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const raw = params.get("state");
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

    // SQLite LIKE is ASCII case-insensitive; strip LIKE wildcards from input
    // (city names never contain % or _, so nothing valid is lost).
    const q = (params.get("q") ?? "").trim().replace(/[%_]/g, "");
    const limit = Math.min(Math.max(Number(params.get("limit")) || 20, 1), 100);

    const cities = await db.city.findMany({
      where: { stateId: state.id, name: { contains: q } },
      orderBy: [{ popular: "desc" }, { name: "asc" }],
      take: limit,
      select: { id: true, name: true, popular: true },
    });

    return NextResponse.json({ state: state.name, query: q, count: cities.length, cities });
  } catch (error) {
    console.error("GET /api/locations/cities/search error:", error);
    return NextResponse.json({ error: "Failed to search cities" }, { status: 500 });
  }
}
