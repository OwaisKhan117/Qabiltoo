import { NextRequest, NextResponse } from "next/server";

/**
 * CORS rules for /api/*.
 *
 * - Same-origin requests (the app itself) always work: no CORS headers are
 *   needed and none are added.
 * - Extra origins may be allow-listed via the ALLOWED_ORIGINS environment
 *   variable (comma-separated). Nothing is trusted implicitly.
 * - Preflight (OPTIONS) requests are answered centrally by the middleware.
 */

export function corsHeaders(req: NextRequest): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, x-admin-id",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };

  const origin = req.headers.get("origin");
  if (origin) {
    const allowed = (process.env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (allowed.includes(origin)) {
      headers["Access-Control-Allow-Origin"] = origin;
    }
  }
  return headers;
}

/** Central preflight handler used by the middleware. */
export function preflightResponse(req: NextRequest): NextResponse {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req) });
}
