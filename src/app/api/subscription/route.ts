import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { serializeProfile } from "@/lib/qabiltoo/serialize";
import { findPlan } from "@/components/qabiltoo/pricing/plans";

export const dynamic = "force-dynamic";

/**
 * POST /api/subscription
 * Demo checkout: activates a membership plan on a profile.
 * The real gateway (Razorpay / Stripe) will confirm payment here later —
 * the response shape will stay the same.
 */
const activationSchema = z.object({
  profileId: z.string().min(1, "profileId is required"),
  planId: z.string().min(1, "planId is required"),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = activationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid data" },
        { status: 400 }
      );
    }
    const { profileId, planId } = parsed.data;

    const plan = findPlan(planId);
    if (!plan) {
      return NextResponse.json({ error: "Unknown plan" }, { status: 400 });
    }

    const profile = await db.profile.findUnique({ where: { id: profileId } });
    if (!profile) {
      return NextResponse.json({ error: "Profile not found" }, { status: 404 });
    }

    // Expire any previous active memberships, then activate the plan:
    // profile update + member notification + new subscription row are
    // independent writes → run in parallel; the payment row follows.
    await db.subscription.updateMany({
      where: { profileId: profile.id, status: "active" },
      data: { status: "expired" },
    });

    const now = new Date();
    const expiresAt =
      plan.durationMonths !== null
        ? new Date(now.getTime() + plan.durationMonths * 30 * 24 * 3600 * 1000)
        : null;

    const [updated, , subscription] = await Promise.all([
      db.profile.update({
        where: { id: profile.id },
        data: { tier: plan.tier },
      }),
      db.notification.create({
        data: {
          profileId: profile.id,
          type: "system",
          title: `${plan.name} activated`,
          body:
            plan.durationMonths === null
              ? `Your ${plan.shortName} membership is active until you find your match — chat is now unlocked. Barakallahu feek.`
              : `Your ${plan.duration} ${plan.shortName} membership is active — chat is now unlocked. Barakallahu feek.`,
        },
      }),
      db.subscription.create({
        data: {
          profileId: profile.id,
          planId: plan.id,
          status: "active",
          startedAt: now,
          expiresAt,
          // Freeze the purchased benefit: this subscription keeps its unlock
          // budget even if the plan catalogue changes later.
          contactUnlocksSnapshot: plan.contactUnlocks || null,
        },
      }),
    ]);

    await db.payment.create({
      data: {
        profileId: profile.id,
        subscriptionId: subscription.id,
        amount: plan.price,
        currency: "INR",
        status: "captured",
        gateway: "demo",
        gatewayRef: `demo_${subscription.id}`,
      },
    });

    return NextResponse.json({ profile: serializeProfile(updated) });
  } catch (error) {
    console.error("POST /api/subscription error:", error);
    return NextResponse.json({ error: "Failed to activate plan" }, { status: 500 });
  }
}
