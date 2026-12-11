import { PrismaClient as SQLiteClient } from "@prisma/client";
import { PrismaClient as PostgresClient } from "../src/generated/prisma-pg";
import bcrypt from "bcryptjs";
import { profiles, stories } from "./seed-data";
import { INDIA_STATES } from "../src/lib/qabiltoo/india-locations";
import { ALL_PLANS } from "../src/components/qabiltoo/pricing/plans";

/**
 * Seed script — works against BOTH providers:
 *   • SQLite demo (default): regenerates the bundled demo database.
 *   • PostgreSQL (production): DATABASE_URL=postgres://… bun scripts/seed.ts
 *
 * Seeds: demo accounts (bcrypt-hashed passwords), all Indian states + cities
 * for the dropdowns, the pricing plans, subscriptions + payments for paid
 * demo members, photos (URLs only), conversations and a contact unlock.
 */

const url = process.env.DATABASE_URL?.trim() ?? "";
const isPostgres = /^postgres(ql)?:\/\//i.test(url);
const prisma: any = isPostgres
  ? new PostgresClient({ datasources: { db: url } })
  : new SQLiteClient({ datasourceUrl: url || undefined });

console.log(`[seed] database → ${isPostgres ? "postgresql" : url || "sqlite (default)"}`);

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const now = Date.now();
const ago = (ms: number) => new Date(now - ms);

const BCRYPT_ROUNDS = 10;
/** Demo members are seeded with a hashed password; demo login stays passwordless. */
const DEMO_MEMBER_PASSWORD = "demo1234";

async function main() {
  console.log("🧹 Clearing existing data...");
  await prisma.report.deleteMany();
  await prisma.verificationRequest.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.otpCode.deleteMany();
  await prisma.contactUnlock.deleteMany();
  await prisma.block.deleteMany();
  await prisma.conversation.deleteMany();
  await prisma.photo.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.subscription.deleteMany();
  await prisma.message.deleteMany();
  await prisma.profileView.deleteMany();
  await prisma.savedProfile.deleteMany();
  await prisma.interest.deleteMany();
  await prisma.successStory.deleteMany();
  await prisma.user.deleteMany();
  await prisma.profile.deleteMany();
  await prisma.plan.deleteMany();
  await prisma.city.deleteMany();
  await prisma.state.deleteMany();

  console.log("👤 Creating 20 profiles...");
  const created: Record<string, any> = {};
  for (const p of profiles) {
    const row = await prisma.profile.create({
      data: {
        ...p,
        photos: JSON.stringify(p.photos ?? [p.image]),
        lastActive: ago(Math.floor(Math.random() * 3 * DAY)),
        createdAt: ago(Math.floor(Math.random() * 60 * DAY) + 2 * DAY),
      },
    });
    created[p.fullName] = row;
  }
  const A = created["Ayesha Siddiqui"];
  const Z = created["Zaid Ahmed"];
  const IM = created["Imran Siddique"];
  const AR = created["Arman Hussain"];
  const YU = created["Yusuf Patel"];
  const BI = created["Bilal Mirza"];
  const OM = created["Omar Faruqi"];
  const TA = created["Tariq Mahmood"];

  console.log("🕌 Setting maslak on a few demo profiles...");
  const MASLAK_FOR: Record<string, [string, string?]> = {
    "Ayesha Siddiqui": ["Deobandi"],
    "Zaid Ahmed": ["Barelvi"],
    "Imran Siddique": ["Ahle Hadees"],
    "Yusuf Patel": ["Tablighi Jamaat"],
    "Tariq Mahmood": ["Other", "Shafii-leaning household"],
  };
  for (const [name, [maslak, other]] of Object.entries(MASLAK_FOR)) {
    const row = created[name];
    if (!row) continue;
    await prisma.profile.update({
      where: { id: row.id },
      data: { maslak, maslakOther: other ?? null },
    });
  }

  console.log("💌 Creating proposals (interests)...");
  const mkInterest = async (from: any, to: any, message: string | null, status: string, hoursAgo: number) =>
    prisma.interest.create({
      data: { fromId: from.id, toId: to.id, message, status, createdAt: ago(hoursAgo * HOUR) },
    });

  // Ayesha's world
  await mkInterest(Z, A, "Assalamu Alaikum Ayesha. Your profile resonated deeply — may Allah write what is best for both of us.", "accepted", 52);
  await mkInterest(A, Z, "Wa Alaikum Assalam. Jazak Allah khair for your kind words. I would be happy for our families to connect.", "accepted", 40);
  await mkInterest(IM, A, "Assalamu Alaikum. I admire your balance of deen and career. I'd be honoured to connect respectfully.", "pending", 30);
  await mkInterest(AR, A, "Salam! Your volunteering at the masjid caught my eye — I teach first-aid camps myself. Perhaps we match?", "pending", 22);
  await mkInterest(YU, A, "Hi Ayesha, your profile made me smile. Open to a respectful family-first conversation?", "pending", 9);
  await mkInterest(BI, A, "Assalamu Alaikum. A Hafiz's dua for a Tajweed reciter — our families are from the same City, perhaps it's a sign.", "pending", 5);
  await mkInterest(A, OM, "Assalamu Alaikum Omar. Your work sounds fascinating and your intentions purer. Would love our families to connect.", "pending", 14);

  // Among others (for realism)
  await mkInterest(created["Zoya Khan"], created["Hamza Ali"], null, "pending", 20);
  await mkInterest(created["Khadija Farooqui"], created["Omar Faruqi"], "Salam Omar — two nerds, one planet. Worth a chat?", "accepted", 60);
  await mkInterest(OM, created["Khadija Farooqui"], "Wa alaikum assalam — indeed. Jazak Allah khair for reaching out.", "accepted", 58);
  await mkInterest(created["Maryam Ansari"], created["Nabeel Aslam"], null, "pending", 44);
  await mkInterest(created["Rumana Haque"], created["Bilal Mirza"], "Assalamu Alaikum. Your trust work with orphans moved me. Barakallahu feek.", "accepted", 72);
  await mkInterest(BI, created["Rumana Haque"], "Wa alaikum assalam. Yours is a profile of substance. I have requested my family to connect with yours.", "accepted", 70);
  await mkInterest(created["Hafsa Sheikh"], created["Tariq Mahmood"], null, "pending", 18);
  await mkInterest(created["Amira Rahman"], TA, "Salam Tariq — fellow Dubai soul with Hyderabad roots? The universe is funny.", "pending", 12);
  await mkInterest(created["Sana Malik"], created["Sameer Khan"], null, "pending", 26);
  await mkInterest(created["Sameer Khan"], created["Sana Malik"], "Salam Sana! My cousins swear by your boutique. Small world, big smiles.", "declined", 24);

  console.log("💬 Creating chat messages (Ayesha ↔ Zaid, mutual match)...");
  const threadKey = [A.id, Z.id].sort().join(":");
  const mkMsg = async (from: any, to: any, body: string, hoursAgo: number, readByTo: boolean) =>
    prisma.message.create({
      data: {
        threadKey,
        fromId: from.id,
        toId: to.id,
        body,
        readAt: readByTo ? ago(hoursAgo * HOUR - 20 * 60_000) : null,
        createdAt: ago(hoursAgo * HOUR),
      },
    });

  await mkMsg(Z, A, "Assalamu Alaikum Ayesha. Alhamdulillah our families have agreed to connect — I wanted to greet you respectfully first.", 26, true);
  await mkMsg(A, Z, "Wa Alaikum Assalam wa Rahmatullah, Zaid. Jazak Allah khair — that's a thoughtful way to begin. How was your Friday halaqah?", 25, true);
  await mkMsg(Z, A, "Alhamdulillah, we studied Surah Kahf — the lesson was about barakah in time, very fitting for this week. And yours? The volunteer work at the masjid?", 24, true);
  await mkMsg(A, Z, "We packed ramzan ration kits for the Old Age Home in Bandra. 200 families, MashaAllah. My favourite Sunday of the month.", 23, true);
  await mkMsg(Z, A, "MashaAllah, that's beautiful. My mother asked me to pass her salaam — she says a girl who bakes red velvet 'must be kept'. 😄 Forgive the humour, but she meant it warmly.", 8, true);
  await mkMsg(A, Z, "Haha, please tell Aunty I accept the challenge — I'll bake for the family once we meet properly, insha'Allah.", 7, true);
  await mkMsg(Z, A, "Insha'Allah. My parents would like to arrange a call with your father after Maghrib this weekend, if convenient?", 4, false);
  await mkMsg(A, Z, "That works well, Alhamdulillah. My father is usually free after Asr. I'll inform him today.", 2, false);

  console.log("👀 Creating profile views...");
  const mkView = async (viewer: any, target: any, hoursAgo: number) =>
    prisma.profileView.create({
      data: { viewerId: viewer.id, profileId: target.id, createdAt: ago(hoursAgo * HOUR) },
    });
  await mkView(Z, A, 50);
  await mkView(IM, A, 29);
  await mkView(AR, A, 21);
  await mkView(YU, A, 8);
  await mkView(TA, A, 3);
  await mkView(A, Z, 49);
  await mkView(A, OM, 13);
  await mkView(A, IM, 28);
  await mkView(created["Khadija Farooqui"], OM, 61);
  await mkView(OM, created["Khadija Farooqui"], 59);

  console.log("💾 Creating saved profiles (Ayesha's bookmarks)...");
  await prisma.savedProfile.create({ data: { fromId: A.id, toId: OM.id, createdAt: ago(13 * HOUR) } });
  await prisma.savedProfile.create({ data: { fromId: A.id, toId: AR.id, createdAt: ago(20 * HOUR) } });

  console.log("🔔 Creating notifications for Ayesha...");
  const mkNotif = async (profileId: string, type: string, title: string, body: string | null, hoursAgo: number, read: boolean) =>
    prisma.notification.create({
      data: { profileId, type, title, body, read, createdAt: ago(hoursAgo * HOUR) },
    });
  await mkNotif(A.id, "proposal", "New proposal from Imran S.", "A chartered accountant from New Delhi expressed interest in your profile.", 30, false);
  await mkNotif(A.id, "match", "It's a match with Zaid A.", "You both accepted each other's proposals. A respectful conversation has been unlocked.", 40, true);
  await mkNotif(A.id, "view", "Your profile was viewed 5 times this week", "Includes views from Dubai and New Delhi.", 6, false);
  await mkNotif(A.id, "message", "Zaid A. sent you a message", "My parents would like to arrange a call with your father after Maghrib…", 4, false);
  await mkNotif(A.id, "system", "Assalamu Alaikum, Ayesha", "Your Gold verification is complete. Trust score: 96. Your profile is featured this week.", 100, true);

  console.log("🪪 Creating verification requests (admin queue)...");
  await prisma.verificationRequest.createMany({
    data: [
      { profileId: created["Sana Malik"].id, docType: "Aadhaar Card", docRef: "XXXX XXXX 4821", status: "pending", createdAt: ago(26 * HOUR) },
      { profileId: created["Hamza Ali"].id, docType: "Passport", docRef: "Z•••• 7789", status: "pending", createdAt: ago(15 * HOUR) },
      { profileId: TA.id, docType: "Aadhaar Card", docRef: "XXXX XXXX 9930", status: "pending", createdAt: ago(9 * HOUR) },
      { profileId: created["Nabeel Aslam"].id, docType: "Driving Licence", docRef: "ON ••• ••881", status: "pending", createdAt: ago(3 * HOUR) },
      { profileId: A.id, docType: "Aadhaar Card", docRef: "XXXX XXXX 1122", status: "approved", createdAt: ago(80 * DAY), reviewedAt: ago(79 * DAY) },
      { profileId: Z.id, docType: "Passport", docRef: "Z•••• 4410", status: "approved", createdAt: ago(70 * DAY), reviewedAt: ago(69 * DAY) },
    ],
  });

  console.log("🚩 Creating reports (moderation queue)...");
  await prisma.report.createMany({
    data: [
      { reporterName: "Rumana H.", profileId: TA.id, reason: "Inappropriate request", details: "Requested photos outside the platform guidelines in his first message.", status: "open", action: "none", createdAt: ago(11 * HOUR) },
      { reporterName: "Zoya K.", profileId: created["Sameer Khan"].id, reason: "Suspected inaccuracy", details: "Claimed ₹50L+ income which contradicts his listed ₹10–15 LPA.", status: "open", action: "none", createdAt: ago(30 * HOUR) },
      { reporterName: "Hafsa S.", profileId: AR.id, reason: "Spam messages", details: "Copy-pasted the same message to her cousin's profile.", status: "resolved", action: "warned", createdAt: ago(5 * DAY), resolvedAt: ago(4 * DAY) },
    ],
  });

  console.log("💍 Creating success stories...");
  await prisma.successStory.createMany({ data: stories });

  console.log("🔐 Creating auth users (bcrypt-hashed passwords, never plain text)...");
  for (const row of Object.values(created) as any[]) {
    await prisma.user.create({
      data: {
        profileId: row.id,
        email: row.email ?? null,
        phone: row.phone ?? null,
        role: row.role === "admin" ? "admin" : "user",
        passwordHash: await bcrypt.hash(
          row.role === "admin" ? "admin123" : DEMO_MEMBER_PASSWORD,
          BCRYPT_ROUNDS
        ),
      },
    });
  }

  console.log("🗺️ Seeding all Indian states and cities for the dropdowns...");
  for (const { state, cities } of INDIA_STATES) {
    const st = await prisma.state.create({ data: { name: state } });
    await prisma.city.createMany({
      // popular=true marks the curated hubs the State dropdown shows
      // (GET /api/locations filters on it). The complete town-level dataset
      // is imported separately: bun scripts/seed-cities.ts
      data: cities.map((c: string) => ({ name: c, stateId: st.id, popular: true })),
    });
  }

  console.log("💳 Seeding the pricing plans...");
  for (const plan of ALL_PLANS) {
    await prisma.plan.create({
      data: {
        id: plan.id,
        tier: plan.tier,
        name: plan.name,
        duration: plan.duration,
        durationMonths: plan.durationMonths,
        price: plan.price,
        // Single source of truth for the unlock budget (Platinum 30/60,
        // Diamond 50/120, Assisted 100/180, Premium 200).
        contactUnlocks: plan.contactUnlocks,
        features: JSON.stringify(plan.features),
        popular: Boolean(plan.popular),
      },
    });
  }

  console.log("🧾 Creating subscriptions + payments for paid demo members...");
  const TIER_TO_PLAN: Record<string, string> = {
    Silver: "silver-3m",
    Gold: "gold-3m",
    Assisted: "assisted-3m",
    Unlimited: "unlimited",
  };
  // Benefits the demo members purchased under the previous catalogue.
  const LEGACY_BUDGETS: Record<string, number> = {
    Silver: 15,
    Gold: 40,
    Assisted: 60,
    Unlimited: -1,
  };
  for (const row of Object.values(created) as any[]) {
    if (!row.tier || row.tier === "Free") continue;
    const planId = TIER_TO_PLAN[row.tier];
    if (!planId) continue;
    const plan = await prisma.plan.findUnique({ where: { id: planId } });
    if (!plan) continue;
    const startedAt = ago(30 * DAY);
    const subscription = await prisma.subscription.create({
      data: {
        profileId: row.id,
        planId,
        status: "active",
        startedAt,
        expiresAt: plan.durationMonths
          ? new Date(startedAt.getTime() + plan.durationMonths * 30 * 24 * 3600 * 1000)
          : null,
        // Demo members bought their plans under the PREVIOUS catalogue —
        // freeze those benefits so the new limits never reduce them.
        contactUnlocksSnapshot: LEGACY_BUDGETS[row.tier] ?? plan.contactUnlocks,
      },
    });
    await prisma.payment.create({
      data: {
        profileId: row.id,
        subscriptionId: subscription.id,
        amount: plan.price,
        currency: "INR",
        status: "captured",
        gateway: "demo",
        gatewayRef: `demo_${subscription.id}`,
      },
    });
  }

  console.log("🖼️ Registering profile photos (URLs only — binaries live in object storage)...");
  for (const row of Object.values(created) as any[]) {
    let urls: string[] = [];
    try {
      const parsed = JSON.parse(row.photos);
      if (Array.isArray(parsed)) urls = parsed.filter((u) => typeof u === "string");
    } catch {
      /* photos column stays a JSON string */
    }
    if (!urls.length && row.image) urls = [row.image];
    let position = 0;
    for (const url of [...new Set(urls)]) {
      await prisma.photo.create({
        data: { profileId: row.id, url, isPrimary: position === 0, position: position++ },
      });
    }
  }

  console.log("💬 Registering the Ayesha ↔ Zaid conversation...");
  await prisma.conversation.create({
    data: {
      threadKey,
      participantAId: [A.id, Z.id].sort()[0],
      participantBId: [A.id, Z.id].sort()[1],
      lastMessageAt: ago(2 * HOUR),
    },
  });

  console.log("🔓 Recording a contact unlock (Ayesha → Tariq, within her Gold budget)...");
  await prisma.contactUnlock.create({
    data: { requesterId: A.id, targetId: TA.id, createdAt: ago(3 * HOUR) },
  });

  console.log("✅ Seed complete!");
  const counts = {
    profiles: await prisma.profile.count(),
    users: await prisma.user.count(),
    interests: await prisma.interest.count(),
    messages: await prisma.message.count(),
    conversations: await prisma.conversation.count(),
    stories: await prisma.successStory.count(),
    views: await prisma.profileView.count(),
    notifications: await prisma.notification.count(),
    verifications: await prisma.verificationRequest.count(),
    reports: await prisma.report.count(),
    states: await prisma.state.count(),
    cities: await prisma.city.count(),
    plans: await prisma.plan.count(),
    subscriptions: await prisma.subscription.count(),
    payments: await prisma.payment.count(),
    photos: await prisma.photo.count(),
    contactUnlocks: await prisma.contactUnlock.count(),
  };
  console.log(counts);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
