import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { serializeProfile } from "@/lib/qabiltoo/serialize";
import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { MASLAK_OPTIONS } from "@/lib/qabiltoo/types";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const profile = await db.profile.findUnique({
      where: { id },
    });
    if (!profile) {
      return NextResponse.json({ error: "Profile not found" }, { status: 404 });
    }
    return NextResponse.json({ profile: serializeProfile(profile) });
  } catch (error) {
    console.error("GET /api/profiles/[id] error:", error);
    return NextResponse.json({ error: "Failed to fetch profile" }, { status: 500 });
  }
}

/* ── PATCH /api/profiles/[id] — Edit Profile ──────────────────────
 *
 * Role rules (enforced here, never in the client):
 *   • A signed-in member may update ONLY their own profile → 403 otherwise.
 *   • An admin (role === "admin") may update any profile.
 *   • Anonymous visitors are rejected (401).
 *
 * Integrity rules:
 *   • Gender is fixed after registration — the field is not part of the
 *     schema below, so a gender value in the body is silently ignored
 *     (and the client never offers the control).
 *   • Role, trust score, tier and verification state cannot be changed
 *     through this endpoint.
 *   • Email/phone uniqueness is re-checked (409 on conflict) and the
 *     auth `users` row is kept in sync so sign-in keeps working.
 *   • Photos stay URL-based (object storage / uploads endpoint); the
 *     profile keeps only the URL string.
 *   • Contact privacy preference must be one of the known values.
 */

const patchSchema = z.object({
  requesterId: z.string().min(1, "Sign in to edit a profile").max(64),
  fullName: z.string().min(2, "Name is too short").max(80).optional(),
  age: z.coerce.number().int("Age must be a whole number").min(18, "Must be at least 18").max(80).optional(),
  height: z.string().max(20).optional(),
  maritalStatus: z.string().max(40).optional(),
  state: z.string().max(60).optional(),
  city: z.string().max(60).optional(),
  education: z.string().max(120).optional(),
  profession: z.string().max(120).optional(),
  income: z.string().max(60).nullable().optional(),
  about: z.string().min(10, "Please tell us a little about yourself").max(2000).optional(),
  familyInfo: z.string().max(2000).nullable().optional(),
  sect: z.string().max(40).nullable().optional(),
  religiousLevel: z.string().max(40).nullable().optional(),
  maslak: z.string().max(40).nullable().optional(),
  maslakOther: z.string().max(40).nullable().optional(),
  image: z.string().max(600_000).optional(),
  photos: z.array(z.string().max(600_000)).max(6).optional(),
  email: z
    .string()
    .max(120)
    .refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Please enter a valid email")
    .nullable()
    .optional(),
  phone: z.string().max(20).nullable().optional(),
  contactVisibility: z.enum(["after_accept", "private", "open"]).optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    // Modest rate limit — profile saves are deliberate, infrequent actions
    const rl = rateLimit(`profile-update:${clientIp(req.headers)}`, 30, 10 * 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Too many updates in a short time. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const parsed = patchSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid data" },
        { status: 400 }
      );
    }
    const { requesterId, ...fields } = parsed.data;

    /* ── Role-based access: self or admin only ─────────────────────── */
    const [requester, target] = await Promise.all([
      db.profile.findUnique({ where: { id: requesterId }, select: { id: true, role: true } }),
      db.profile.findUnique({ where: { id } }),
    ]);
    if (!requester) {
      return NextResponse.json(
        { error: "Please sign in to edit a profile." },
        { status: 401 }
      );
    }
    if (!target) {
      return NextResponse.json({ error: "Profile not found" }, { status: 404 });
    }
    const isAdmin = requester.role === "admin";
    if (requester.id !== id && !isAdmin) {
      return NextResponse.json(
        { error: "You can only edit your own profile." },
        { status: 403 }
      );
    }

    /* ── Contact details: at least one channel must remain ─────────── */
    const nextEmail =
      fields.email !== undefined ? (fields.email ?? "") : (target.email ?? "");
    const nextPhone =
      fields.phone !== undefined ? (fields.phone ?? "") : (target.phone ?? "");
    if (!nextEmail.trim() && !nextPhone.trim()) {
      return NextResponse.json(
        { error: "Please provide at least one contact detail — a phone number or an email." },
        { status: 400 }
      );
    }

    /* ── Uniqueness re-checks (email/phone are @unique) ────────────── */
    const [emailConflict, phoneConflict] = await Promise.all([
      fields.email && fields.email.trim()
        ? db.profile.findFirst({
            where: { email: fields.email.trim(), id: { not: id } },
            select: { id: true },
          })
        : Promise.resolve(null),
      fields.phone && fields.phone.trim()
        ? db.profile.findFirst({
            where: { phone: fields.phone.trim(), id: { not: id } },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);
    if (emailConflict) {
      return NextResponse.json(
        { error: "Another account already uses this email." },
        { status: 409 }
      );
    }
    if (phoneConflict) {
      return NextResponse.json(
        { error: "Another account already uses this phone number." },
        { status: 409 }
      );
    }

    /* ── Maslak: listed option only; "Other" requires the free text ──── */
    if (fields.maslak !== undefined && fields.maslak !== null) {
      if (!(MASLAK_OPTIONS as readonly string[]).includes(fields.maslak)) {
        return NextResponse.json(
          { error: "Please choose a maslak from the list." },
          { status: 400 }
        );
      }
      const other = fields.maslakOther?.trim() ?? "";
      if (fields.maslak === "Other" && !other) {
        return NextResponse.json(
          { error: "Please type your maslak, or choose a listed option." },
          { status: 400 }
        );
      }
    }

    /* ── Build the update (gender/role/etc. are NOT updatable here) ── */
    const data: Record<string, unknown> = {};
    if (fields.fullName !== undefined) data.fullName = fields.fullName.trim();
    if (fields.age !== undefined) data.age = fields.age;
    if (fields.height !== undefined) data.height = fields.height;
    if (fields.maritalStatus !== undefined) data.maritalStatus = fields.maritalStatus;
    if (fields.state !== undefined) data.state = fields.state.trim();
    if (fields.city !== undefined) data.city = fields.city.trim();
    if (fields.education !== undefined) data.education = fields.education;
    if (fields.profession !== undefined) data.profession = fields.profession.trim();
    if (fields.income !== undefined) data.income = fields.income?.trim() || null;
    if (fields.about !== undefined) data.about = fields.about.trim();
    if (fields.familyInfo !== undefined)
      data.familyInfo = fields.familyInfo?.trim() || null;
    if (fields.sect !== undefined) data.sect = fields.sect?.trim() || null;
    if (fields.religiousLevel !== undefined)
      data.religiousLevel = fields.religiousLevel?.trim() || null;
    if (fields.maslak !== undefined) data.maslak = fields.maslak?.trim() || null;
    if (fields.maslakOther !== undefined || fields.maslak !== undefined) {
      // Free text is kept only alongside maslak === "Other".
      const other =
        fields.maslakOther !== undefined
          ? fields.maslakOther?.trim() || null
          : (target.maslakOther ?? null);
      data.maslakOther = (fields.maslak ?? target.maslak) === "Other" ? other : null;
    }
    if (fields.contactVisibility !== undefined)
      data.contactVisibility = fields.contactVisibility;
    if (fields.email !== undefined)
      data.email = fields.email?.trim() || null;
    if (fields.phone !== undefined)
      data.phone = fields.phone?.trim() || null;

    // Primary photo: keep the photos gallery in sync with the new primary.
    // Empty string = "remove photo" → fall back to the standard placeholder.
    if (fields.image !== undefined) {
      const previous = Array.isArray(target.photos)
        ? (JSON.parse(target.photos) as string[])
        : [];
      const others = previous.filter(
        (p) => p && p !== target.image && p !== fields.image
      );
      const newImage = fields.image || "/images/avatar-placeholder.svg";
      data.image = newImage;
      data.photos = JSON.stringify([newImage, ...others].slice(0, 6));
    } else if (fields.photos !== undefined) {
      data.photos = JSON.stringify(fields.photos);
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ profile: serializeProfile(target) });
    }

    const updated = await db.profile.update({ where: { id }, data });

    // Keep the auth account in sync best-effort so sign-in keeps working
    // with the new contact details (both columns are unique — a conflict
    // here is impossible because we pre-checked, but stay defensive).
    if (fields.email !== undefined || fields.phone !== undefined) {
      void db.user
        .updateMany({
          where: { profileId: id },
          data: {
            ...(fields.email !== undefined
              ? { email: fields.email?.trim() || null }
              : {}),
            ...(fields.phone !== undefined
              ? { phone: fields.phone?.trim() || null }
              : {}),
          },
        })
        .catch(() => undefined);
    }

    return NextResponse.json({ profile: serializeProfile(updated) });
  } catch (error) {
    console.error("PATCH /api/profiles/[id] error:", error);
    return NextResponse.json({ error: "Failed to update profile" }, { status: 500 });
  }
}
