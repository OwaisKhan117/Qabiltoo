import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/locations — Indian states and cities for the cascading dropdowns,
 * served from the database (states/cities tables) with an in-memory cache.
 * The cache keeps the endpoint non-blocking: after the first call it answers
 * instantly without touching the database again for one hour.
 */

interface LocationsPayload {
  states: { name: string; cities: string[] }[];
}

let cache: { data: LocationsPayload; at: number } | null = null;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

export async function GET() {
  try {
    if (cache && Date.now() - cache.at < CACHE_TTL_MS) {
      return NextResponse.json(cache.data);
    }

    const states = await db.state.findMany({
      // The tables also hold the complete imported dataset (4,300+ towns from
      // scripts/seed-cities.ts). Filtering on `popular` keeps this dropdown
      // payload exactly the curated hub set it has always been.
      where: { cities: { some: { popular: true } } },
      orderBy: { name: "asc" },
      select: {
        name: true,
        cities: {
          where: { popular: true },
          orderBy: { name: "asc" },
          select: { name: true },
        },
      },
    });

    const data: LocationsPayload = {
      states: states.map((s) => ({ name: s.name, cities: s.cities.map((c) => c.name) })),
    };

    cache = { data, at: Date.now() };
    return NextResponse.json(data);
  } catch (error) {
    console.error("GET /api/locations error:", error);
    return NextResponse.json({ error: "Failed to fetch locations" }, { status: 500 });
  }
}
