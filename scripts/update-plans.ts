import { PrismaClient as SQLiteClient } from "@prisma/client";
import { PrismaClient as PostgresClient } from "../src/generated/prisma-pg";
import { ALL_PLANS } from "../src/components/qabiltoo/pricing/plans";

/**
 * One-time plan catalogue update:
 *   1. Freeze the CURRENT unlock budget on every active subscription
 *      (contactUnlocksSnapshot) so existing subscribers keep the benefits
 *      they paid for until expiry.
 *   2. Upsert the plan rows from plans.ts (Platinum/Diamond display names,
 *      new Assisted/Premium prices, new contact budgets).
 *
 * Idempotent — safe to re-run (already-snapshotted subscriptions are kept).
 *   bun scripts/update-plans.ts
 */

const url = process.env.DATABASE_URL?.trim() ?? "";
const isPostgres = /^postgres(ql)?:\/\//i.test(url);
const prisma: any = isPostgres
  ? new PostgresClient({ datasourceUrl: url })
  : new SQLiteClient({ datasourceUrl: url || undefined });

/** Budgets under the previous catalogue (what active subscribers paid for). */
const OLD_BUDGETS: Record<string, number> = {
  "silver-3m": 15,
  "gold-3m": 40,
  "assisted-3m": 60,
  "silver-6m": 30,
  "gold-6m": 80,
  "assisted-6m": 120,
  unlimited: -1,
};

async function main() {
  console.log(`[update-plans] database → ${isPostgres ? "postgresql" : url || "sqlite (default)"}`);

  // 1. Freeze current benefits on active subscriptions.
  const active = await prisma.subscription.findMany({
    where: { status: "active" },
    include: { plan: true },
  });
  let frozen = 0;
  for (const sub of active) {
    if (sub.contactUnlocksSnapshot !== null && sub.contactUnlocksSnapshot !== undefined) continue;
    const legacy = OLD_BUDGETS[sub.planId] ?? sub.plan.contactUnlocks;
    await prisma.subscription.update({
      where: { id: sub.id },
      data: { contactUnlocksSnapshot: legacy },
    });
    frozen++;
    console.log(`   snapshot ${sub.planId} → ${legacy} (${sub.profileId})`);
  }
  console.log(`[update-plans] subscriptions frozen: ${frozen}/${active.length}`);

  // 2. Upsert the new plan catalogue.
  for (const plan of ALL_PLANS) {
    await prisma.plan.upsert({
      where: { id: plan.id },
      create: {
        id: plan.id,
        tier: plan.tier,
        name: plan.name,
        duration: plan.duration,
        durationMonths: plan.durationMonths,
        price: plan.price,
        contactUnlocks: plan.contactUnlocks,
        features: JSON.stringify(plan.features),
        popular: Boolean(plan.popular),
      },
      update: {
        tier: plan.tier,
        name: plan.name,
        duration: plan.duration,
        durationMonths: plan.durationMonths,
        price: plan.price,
        contactUnlocks: plan.contactUnlocks,
        features: JSON.stringify(plan.features),
        popular: Boolean(plan.popular),
      },
    });
    console.log(`   plan ${plan.id} → ${plan.name} · ₹${plan.price} · ${plan.contactUnlocks} contacts`);
  }

  console.log("[update-plans] done");
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error("[update-plans] failed:", err);
    await prisma.$disconnect();
    process.exit(1);
  });
