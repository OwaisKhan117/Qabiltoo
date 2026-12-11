import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { z } from "zod";
import { serializeProfile } from "@/lib/qabiltoo/serialize";
import { hashPassword } from "@/lib/auth/password";
import { MASLAK_OPTIONS, passwordIssue } from "@/lib/qabiltoo/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim();
    const gender = sp.get("gender") ?? undefined;
    const minAge = sp.get("minAge") ? Number(sp.get("minAge")) : undefined;
    const maxAge = sp.get("maxAge") ? Number(sp.get("maxAge")) : undefined;
    const city = sp.get("city")?.trim();
    const state = sp.get("state")?.trim();
    const country = sp.get("country")?.trim();
    const maritalStatus = sp.get("maritalStatus") ?? undefined;
    const sect = sp.get("sect") ?? undefined;
    const maslak = sp.get("maslak")?.trim() ?? undefined;
    const education = sp.get("education")?.trim();
    const profession = sp.get("profession")?.trim();
    const income = sp.get("income") ?? undefined;
    const relocate = sp.get("relocate");
    const verificationTier = sp.get("verificationTier") ?? undefined;
    const viewerId = sp.get("viewerId")?.trim();
    const sort = sp.get("sort") ?? "recent";
    const page = Math.max(1, Number(sp.get("page") ?? 1));
    const limit = Math.min(48, Math.max(1, Number(sp.get("limit") ?? 12)));

    /* ── Visibility rules (applied at query level) ─────────────────────
       1. Gender: a signed-in groom sees only brides, a bride only grooms —
          any requested gender filter that contradicts this is overridden.
       2. City: profiles from the viewer's own city are ranked FIRST
          (priority ordering, not exclusion).                                   */
    const viewer = viewerId
      ? await db.profile.findUnique({ where: { id: viewerId } })
      : null;
    const viewerGender = viewer?.gender === "male" ? "male" : viewer?.gender === "female" ? "female" : null;
    const oppositeGender =
      viewerGender === "male" ? "female" : viewerGender === "female" ? "male" : null;

    // ── Blocks: profiles this viewer blocked, and profiles who blocked the
    //    viewer, never appear in discovery (city priority still applies). ──
    let blockedIds: string[] = [];
    if (viewer) {
      const blocks = await db.block.findMany({
        where: { OR: [{ blockerId: viewer.id }, { blockedId: viewer.id }] },
        select: { blockerId: true, blockedId: true },
      });
      blockedIds = [
        ...new Set(
          blocks.map((b) => (b.blockerId === viewer.id ? b.blockedId : b.blockerId))
        ),
      ];
    }

    const where: Record<string, unknown> = {};
    where.role = { not: "admin" }; // operations accounts never appear in member discovery
    if (blockedIds.length) where.id = { notIn: blockedIds };
    if (oppositeGender) {
      where.gender = oppositeGender;
    } else if (gender === "male" || gender === "female") {
      where.gender = gender; // anonymous visitors may browse freely
    }
    if (maritalStatus) where.maritalStatus = maritalStatus;
    if (sect) where.sect = sect;
    if (maslak) where.maslak = maslak;
    if (city) where.city = { contains: city };
    if (state) where.state = { contains: state };
    if (country) where.country = country;
    if (education) where.education = { contains: education };
    if (profession) where.profession = { contains: profession };
    if (income) where.income = { contains: income };
    if (verificationTier) where.verificationTier = verificationTier;
    if (relocate === "true") where.relocate = true;
    if (relocate === "false") where.relocate = false;
    if (
      (minAge !== undefined && !Number.isNaN(minAge)) ||
      (maxAge !== undefined && !Number.isNaN(maxAge))
    ) {
      const ageFilter: Record<string, number> = {};
      if (minAge !== undefined && !Number.isNaN(minAge)) ageFilter.gte = minAge;
      if (maxAge !== undefined && !Number.isNaN(maxAge)) ageFilter.lte = maxAge;
      where.age = ageFilter;
    }
    if (q) {
      where.OR = [
        { fullName: { contains: q } },
        { city: { contains: q } },
        { profession: { contains: q } },
        { education: { contains: q } },
      ];
    }

    const orderBy =
      sort === "trust"
        ? { trustScore: "desc" as const }
        : sort === "active"
          ? { lastActive: "desc" as const }
          : { createdAt: "desc" as const };

    // Demo-scale dataset: fetch the filtered set, apply city-priority ranking
    // server-side, then paginate. Gender filtering itself happens in the WHERE.
    const [rows, total] = await Promise.all([
      db.profile.findMany({ where, orderBy, take: 200 }),
      db.profile.count({ where }),
    ]);

    const ranked = viewer?.city
      ? [...rows].sort((a, b) => {
          const aLocal = a.city === viewer.city ? 0 : 1;
          const bLocal = b.city === viewer.city ? 0 : 1;
          return aLocal - bLocal; // stable sort keeps the orderBy order within groups
        })
      : rows;

    const pageRows = ranked.slice((page - 1) * limit, page * limit);

    return NextResponse.json({
      profiles: pageRows.map(serializeProfile),
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      viewerGender: viewerGender ?? null,
      cityPriority: Boolean(viewer?.city),
    });
  } catch (error) {
    console.error("GET /api/profiles error:", error);
    return NextResponse.json({ error: "Failed to fetch profiles" }, { status: 500 });
  }
}

const createProfileSchema = z.object({
  fullName: z.string().min(2, "Name is too short").max(80),
  gender: z.enum(["male", "female"]),
  age: z.coerce.number().int().min(18, "Must be at least 18").max(80),
  height: z.string().max(20).optional().nullable(),
  city: z.string().max(60).optional().nullable(),
  state: z.string().max(60).optional().nullable(),
  country: z.string().max(60).optional().nullable(),
  education: z.string().max(120).optional().nullable(),
  profession: z.string().max(120).optional().nullable(),
  income: z.string().max(60).optional().nullable(),
  maritalStatus: z.string().max(40).optional().nullable(),
  sect: z.string().max(40).optional().nullable(),
  religiousLevel: z.string().max(40).optional().nullable(),
  maslak: z.string().max(40).optional().nullable(),
  maslakOther: z.string().max(40).optional().nullable(),
  namaz: z.string().max(40).optional().nullable(),
  quranLevel: z.string().max(40).optional().nullable(),
  hijabBeard: z.string().max(40).optional().nullable(),
  about: z.string().min(10, "Please tell us a little about yourself").max(2000),
  familyInfo: z.string().max(2000).optional().nullable(),
  image: z.string().max(300).optional().nullable(),
  photos: z.array(z.string().max(300)).max(6).optional(),
  email: z.string().email("Please enter a valid email").max(120).optional().nullable(),
  phone: z.string().max(20).optional().nullable(),
  // Login credentials chosen by the member (username = email or mobile).
  password: z.string().max(128).optional(),
  onBehalfOf: z.enum(["self", "family"]).optional(),
  waliName: z.string().max(80).optional().nullable(),
  waliPhone: z.string().max(30).optional().nullable(),
  waliRelation: z.string().max(40).optional().nullable(),
  relocate: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = createProfileSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid data" },
        { status: 400 }
      );
    }
    const d = parsed.data;

    if (!d.email && !d.phone) {
      return NextResponse.json(
        { error: "Either an email or phone number is required." },
        { status: 400 }
      );
    }

    // Maslak: must be a listed option; "Other" requires the free-text value.
    if (d.maslak) {
      if (!(MASLAK_OPTIONS as readonly string[]).includes(d.maslak)) {
        return NextResponse.json(
          { error: "Please choose a maslak from the list." },
          { status: 400 }
        );
      }
      if (d.maslak === "Other" && !d.maslakOther?.trim()) {
        return NextResponse.json(
          { error: "Please type your maslak, or choose a listed option." },
          { status: 400 }
        );
      }
    }

    // Password chosen at registration (strength policy, never stored plain).
    const password = d.password ?? "";
    if (password) {
      const issue = passwordIssue(password);
      if (issue) {
        return NextResponse.json({ error: issue }, { status: 400 });
      }
    }

    // Duplicate checks run in parallel — they are independent lookups
    const [existingByEmail, existingByPhone] = await Promise.all([
      d.email ? db.profile.findUnique({ where: { email: d.email } }) : Promise.resolve(null),
      d.phone ? db.profile.findUnique({ where: { phone: d.phone } }) : Promise.resolve(null),
    ]);
    if (existingByEmail) {
      return NextResponse.json(
        { error: "An account with this email already exists. Please sign in instead." },
        { status: 409 }
      );
    }
    if (existingByPhone) {
      return NextResponse.json(
        { error: "An account with this phone already exists. Please sign in instead." },
        { status: 409 }
      );
    }

    const initials = d.fullName
      .split(" ")
      .map((p) => p[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();

    // `password` is not a Profile column — it becomes a bcrypt hash on the
    // auth users row below (plain text is never persisted).
    const { password: chosenPassword, ...profileFields } = d;

    const profile = await db.profile.create({
      data: {
        ...profileFields,
        height: d.height ?? "",
        city: d.city ?? "",
        state: d.state ?? "",
        education: d.education ?? "",
        profession: d.profession ?? "",
        maritalStatus: d.maritalStatus ?? "Never Married",
        maslak: d.maslak ?? null,
        maslakOther: d.maslak === "Other" ? d.maslakOther?.trim() || null : null,
        about: d.about,
        image: d.image || `/api/avatar/${initials || "QT"}`,
        photos: JSON.stringify(d.photos?.length ? d.photos : d.image ? [d.image] : []),
        verificationStatus: "none",
        trustScore: 45,
        tier: "Free",
        verificationTier: "blue",
      },
    });

    // Login credentials: username = email or mobile; password hashed (bcrypt).
    if (chosenPassword) {
      const hash = await hashPassword(chosenPassword);
      await db.user.create({
        data: {
          profileId: profile.id,
          email: profile.email,
          phone: profile.phone,
          passwordHash: hash,
        },
      });
    }

    return NextResponse.json({ profile: serializeProfile(profile) }, { status: 201 });
  } catch (error) {
    console.error("POST /api/profiles error:", error);
    // Unique-constraint race (two concurrent signups) → clean 409, not 500
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json(
        { error: "An account with this email or phone already exists. Please sign in instead." },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: "Failed to create profile" }, { status: 500 });
  }
}
