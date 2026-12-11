import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { z } from "zod";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Contact-details unlocks — enforced at the query level:
 *
 *  • Free members cannot unlock contact details (upgrade required).
 *  • Paid plans carry a per-plan unlock budget (30/60 Platinum, 50/120
 *    Diamond, 100/180 Assisted, 200 Premium) read from the plans table via
 *    the member's active subscription. Unlocks spent during the current
 *    subscription count against that budget; the Premium plan counts
 *    against its 200-contact allowance all-time.
 *  • Active subscriptions keep the budget frozen at purchase time
 *    (contactUnlocksSnapshot) — plan catalogue changes never reduce the
 *    benefits existing subscribers already paid for, until expiry.
 *  • Re-unlocking the same member never spends twice (unique pair).
 *  • Unlocks only travel between a groom and a bride.
 *
 * Legacy paid tiers without a seeded subscription row fall back to the
 * standard tier budgets so the rule still holds.
 */

const TIER_BUDGETS: Record<string, number> = {
  Silver: 30,
  Gold: 50,
  Assisted: 100,
  Unlimited: 200,
};

const unlockSchema = z.object({
  requesterId: z.string().min(1).max(64),
  targetId: z.string().min(1).max(64),
});

function budgetForTier(tier: string): number {
  return TIER_BUDGETS[tier] ?? 0;
}

/** Active subscription → frozen budget, else the current plan, else tier fallback. */
function budgetFor(
  subscription: { contactUnlocksSnapshot: number | null; plan: { contactUnlocks: number } } | null,
  tier: string
): number {
  if (!subscription) return budgetForTier(tier);
  const snap = subscription.contactUnlocksSnapshot;
  return snap !== null && snap !== undefined ? snap : subscription.plan.contactUnlocks;
}

export async function GET(req: NextRequest) {
  try {
    const requesterId = req.nextUrl.searchParams.get("requesterId");
    if (!requesterId) {
      return NextResponse.json({ error: "requesterId required" }, { status: 400 });
    }

    const requester = await db.profile.findUnique({
      where: { id: requesterId },
      select: { tier: true },
    });
    if (!requester) {
      return NextResponse.json({ error: "Profile not found" }, { status: 404 });
    }

    const [unlocks, subscription] = await Promise.all([
      db.contactUnlock.findMany({
        where: { requesterId },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      db.subscription.findFirst({
        where: { profileId: requesterId, status: "active" },
        orderBy: { startedAt: "desc" },
        include: { plan: true },
      }),
    ]);

    const budget = budgetFor(subscription, requester.tier);

    // Unlocks spent in the current subscription window (all-time for legacy
    // unlimited snapshots) → how many contacts the member can still unlock.
    const since = subscription ? subscription.startedAt : new Date(0);
    const used =
      budget === -1
        ? await db.contactUnlock.count({ where: { requesterId } })
        : await db.contactUnlock.count({
            where: { requesterId, createdAt: { gte: since } },
          });

    return NextResponse.json({
      unlocks: unlocks.map((u) => ({ targetId: u.targetId, at: u.createdAt })),
      total: unlocks.length,
      budget,
      remaining: budget === -1 ? null : Math.max(0, budget - used),
    });
  } catch (error) {
    console.error("GET /api/contact-unlocks error:", error);
    return NextResponse.json({ error: "Failed to fetch unlocks" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const parsed = unlockSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid data" },
        { status: 400 }
      );
    }
    const { requesterId, targetId } = parsed.data;
    if (requesterId === targetId) {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }

    // Modest rate limit — unlock attempts are rare, deliberate actions
    const rl = rateLimit(`unlock:${requesterId}`, 10, 10 * 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Too many unlock attempts. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const [requester, target] = await Promise.all([
      db.profile.findUnique({ where: { id: requesterId } }),
      db.profile.findUnique({ where: { id: targetId } }),
    ]);
    if (!requester || !target) {
      return NextResponse.json({ error: "Profile not found" }, { status: 404 });
    }

    // Unlocks only between a groom and a bride
    const valid = (g: string) => g === "male" || g === "female";
    if (!valid(requester.gender) || !valid(target.gender) || requester.gender === target.gender) {
      return NextResponse.json(
        { error: "Contact details can only be unlocked between a groom and a bride." },
        { status: 403 }
      );
    }

    // The target member's own privacy choice (Edit Profile) always wins.
    const targetVisibility = target.contactVisibility ?? "after_accept";
    const viewerIsAdmin = requester.role === "admin";
    if (targetVisibility === "private" && !viewerIsAdmin) {
      return NextResponse.json(
        { error: "This member keeps their contact details private.", privateProfile: true },
        { status: 403 }
      );
    }
    if (targetVisibility === "open" || viewerIsAdmin) {
      // Member opted to share openly (or the viewer is the platform admin) —
      // reveal directly without spending an unlock from the plan budget.
      return NextResponse.json({
        unlocked: true,
        alreadyUnlocked: false,
        open: true,
        contact: {
          phone: target.phone,
          email: target.email,
          waliName: target.waliName,
          waliPhone: target.waliPhone,
          waliRelation: target.waliRelation,
        },
      });
    }

    const subscription = await db.subscription.findFirst({
      where: { profileId: requesterId, status: "active" },
      orderBy: { startedAt: "desc" },
      include: { plan: true },
    });
    const budget = budgetFor(subscription, requester.tier);

    if (budget === 0) {
      return NextResponse.json(
        {
          error:
            "Contact-details unlocking is available on paid plans. Upgrade your membership to reveal contact details.",
          upgradeRequired: true,
          remaining: 0,
        },
        { status: 403 }
      );
    }

    // Already unlocked? Return the stored contact without spending again.
    const existing = await db.contactUnlock.findUnique({
      where: { requesterId_targetId: { requesterId, targetId } },
    });
    if (existing) {
      // Accurate remaining count — never deduct a second unlock for the same pair.
      const since = subscription ? subscription.startedAt : new Date(0);
      const used =
        budget === -1
          ? await db.contactUnlock.count({ where: { requesterId } })
          : await db.contactUnlock.count({
              where: { requesterId, createdAt: { gte: since } },
            });
      return NextResponse.json({
        unlocked: true,
        alreadyUnlocked: true,
        remaining: budget === -1 ? null : Math.max(0, budget - used),
        contact: {
          phone: target.phone,
          email: target.email,
          waliName: target.waliName,
          waliPhone: target.waliPhone,
          waliRelation: target.waliRelation,
        },
      });
    }

    // Count unlocks spent in the current subscription window (all-time for Unlimited)
    const since = subscription ? subscription.startedAt : new Date(0);
    const used =
      budget === -1
        ? await db.contactUnlock.count({ where: { requesterId } })
        : await db.contactUnlock.count({
            where: { requesterId, createdAt: { gte: since } },
          });

    if (budget !== -1 && used >= budget) {
      return NextResponse.json(
        {
          error:
            "You have used all the contact unlocks included in your plan. Upgrade to unlock more.",
          upgradeRequired: true,
          remaining: 0,
        },
        { status: 403 }
      );
    }

    const unlock = await db.contactUnlock.create({
      data: {
        requesterId,
        targetId,
        subscriptionId: subscription?.id ?? null,
      },
    });

    return NextResponse.json(
      {
        unlocked: true,
        unlockId: unlock.id,
        remaining: budget === -1 ? null : Math.max(0, budget - used - 1),
        contact: {
          phone: target.phone,
          email: target.email,
          waliName: target.waliName,
          waliPhone: target.waliPhone,
          waliRelation: target.waliRelation,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/contact-unlocks error:", error);
    return NextResponse.json({ error: "Failed to unlock contact details" }, { status: 500 });
  }
}
