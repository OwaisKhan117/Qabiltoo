import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * POST /api/photos/upload — multipart photo upload.
 *
 * Photos are stored in OBJECT STORAGE (Supabase Storage when configured via
 * SUPABASE_URL + SUPABASE_SERVICE_KEY); the database keeps only the URL in
 * the photos table. Without storage credentials the demo falls back to the
 * local public/uploads directory (dev / docker; serverless platforms are
 * read-only and report a clear configuration error instead).
 */

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export async function POST(req: NextRequest) {
  try {
    const rl = rateLimit(`upload:${req.headers.get("x-forwarded-for") ?? "local"}`, 20, 10 * 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Too many uploads. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const form = await req.formData();
    const file = form.get("file");
    const profileId = String(form.get("profileId") ?? "").trim();
    const requesterId = String(form.get("requesterId") ?? "").trim();

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "A photo file is required." }, { status: 400 });
    }
    if (!profileId) {
      return NextResponse.json({ error: "profileId is required." }, { status: 400 });
    }
    if (!requesterId) {
      return NextResponse.json(
        { error: "Please sign in to upload photos." },
        { status: 401 }
      );
    }
    const ext = ALLOWED_TYPES[file.type];
    if (!ext) {
      return NextResponse.json(
        { error: "Only JPG, PNG or WebP photos are accepted." },
        { status: 415 }
      );
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: "Photos must be 5 MB or smaller." },
        { status: 413 }
      );
    }

    // Ownership: a member may only add photos to their own profile.
    // The platform admin may manage any member's photos.
    const [requester, profile] = await Promise.all([
      db.profile.findUnique({
        where: { id: requesterId },
        select: { id: true, role: true },
      }),
      db.profile.findUnique({
        where: { id: profileId },
        select: { id: true },
      }),
    ]);
    if (!profile) {
      return NextResponse.json({ error: "Profile not found" }, { status: 404 });
    }
    if (!requester) {
      return NextResponse.json(
        { error: "Please sign in to upload photos." },
        { status: 401 }
      );
    }
    if (requester.id !== profileId && requester.role !== "admin") {
      return NextResponse.json(
        { error: "You can only upload photos to your own profile." },
        { status: 403 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const objectKey = `profiles/${profileId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    let url: string | null = null;

    // ── 1) Object storage: Supabase Storage (URL only lands in the DB) ────
    const supabaseUrl = process.env.SUPABASE_URL?.trim();
    const supabaseKey = process.env.SUPABASE_SERVICE_KEY?.trim();
    const bucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || "photos";

    if (supabaseUrl && supabaseKey) {
      const res = await fetch(
        `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/${bucket}/${objectKey}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${supabaseKey}`,
            "Content-Type": file.type,
            "x-upsert": "true",
          },
          body: new Uint8Array(buffer),
        }
      );
      if (!res.ok) {
        console.error("Supabase storage upload failed:", res.status, await res.text().catch(() => ""));
        return NextResponse.json(
          { error: "Photo storage is temporarily unavailable. Please try again." },
          { status: 502 }
        );
      }
      url = `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/${bucket}/${objectKey}`;
    } else {
      // ── 2) Demo fallback: local filesystem (dev / docker only) ──────────
      const { default: fs } = await import("fs");
      const { default: path } = await import("path");
      const uploadsDir = path.join(process.cwd(), "public", "uploads");
      try {
        fs.mkdirSync(uploadsDir, { recursive: true });
        fs.accessSync(uploadsDir, fs.constants.W_OK);
        const fileName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
        fs.writeFileSync(path.join(uploadsDir, fileName), buffer);
        url = `/uploads/${fileName}`;
      } catch {
        // ── 3) Serverless fallback (read-only filesystem, e.g. Vercel): ────
        //    keep the edited profile working everywhere by storing the image
        //    as an inline data URL (still a URL string — no binaries column).
        //    Guard the size so list responses stay light; the client
        //    downscales photos before upload, so this is rarely hit.
        if (buffer.length > 600_000) {
          return NextResponse.json(
            {
              error:
                "Photo storage is not configured and the image is too large for the inline fallback. Please use a smaller photo (under 600 KB).",
            },
            { status: 413 }
          );
        }
        url = `data:${file.type};base64,${buffer.toString("base64")}`;
      }
    }

    // Database keeps the URL only.
    const existingCount = await db.photo.count({ where: { profileId } });
    const photo = await db.photo.create({
      data: {
        profileId,
        url,
        isPrimary: existingCount === 0,
        position: existingCount,
      },
    });

    return NextResponse.json({ url, photo: { id: photo.id, url: photo.url } }, { status: 201 });
  } catch (error) {
    console.error("POST /api/photos/upload error:", error);
    return NextResponse.json({ error: "Failed to upload photo" }, { status: 500 });
  }
}
