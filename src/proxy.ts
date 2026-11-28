import { NextRequest, NextResponse } from "next/server";
import { corsHeaders, preflightResponse } from "@/lib/api/cors";

/**
 * Edge proxy for /api/* (Next 16 "proxy" convention, formerly "middleware"):
 *  - answers CORS preflight (OPTIONS) requests centrally
 *  - attaches CORS + hardening headers to every API response
 *
 * Keep it light — no database, no Node-only APIs (runs on the edge).
 */
export const config = {
  matcher: "/api/:path*",
};

export function proxy(req: NextRequest) {
  if (req.method === "OPTIONS") {
    return preflightResponse(req);
  }

  const res = NextResponse.next();
  const headers = corsHeaders(req);
  for (const [key, value] of Object.entries(headers)) {
    res.headers.set(key, value);
  }
  return res;
}
