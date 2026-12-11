import { PrismaClient as SQLiteClient } from "@prisma/client";
import { PrismaClient as PostgresClient } from "../src/generated/prisma-pg";
import { readFileSync } from "node:fs";
import path from "node:path";
import { INDIA_STATES } from "../src/lib/qabiltoo/india-locations";

/**
 * One-time import of the COMPLETE India states/UTs + cities dataset into the
 * State/City tables (36 states/UTs, ~4,300 cities/towns). Complements the
 * curated dropdown seed in scripts/seed.ts, which keeps only the major hubs.
 *
 *   bun scripts/seed-cities.ts                        # bundled dataset (default)
 *   bun scripts/seed-cities.ts --source=countriesnow  # live fetch fallback
 *
 * Source (default): scripts/data/india-states-cities.json — India extract of
 * github.com/dr5hn/countries-states-cities-database (ODbL), fetched once and
 * bundled so the app never depends on an external API at runtime.
 * Fallback (--source=countriesnow): POSTs every state to
 * https://countriesnow.space/api/v0.1/countries/state/cities (no API key).
 *
 * Guarantees:
 *   • Idempotent — upserts only, never deletes; safe to re-run.
 *   • The curated hubs that the legacy State dropdown shows keep
 *     popular=true; every other town is imported with popular=false.
 *     GET /api/locations filters on popular, so the dropdown payload is
 *     unchanged by this import.
 *   • Cleaning: trim + collapse spaces, case-insensitive dedupe per state,
 *     legacy names renamed to current official ones (Allahabad → Prayagraj…).
 *   • Logs the city count per state.
 */

const url = process.env.DATABASE_URL?.trim() ?? "";
const isPostgres = /^postgres(ql)?:\/\//i.test(url);
const prisma: any = isPostgres
  ? new PostgresClient({ datasourceUrl: url })
  : new SQLiteClient({ datasourceUrl: url || undefined });

const BUNDLE = path.join(process.cwd(), "scripts", "data", "india-states-cities.json");

/** Legacy → current official city names (keep in sync with the extractor). */
const CITY_RENAMES: Record<string, string> = {
  bangalore: "Bengaluru",
  calcutta: "Kolkata",
  madras: "Chennai",
  bombay: "Mumbai",
  pondicherry: "Puducherry",
  gurgaon: "Gurugram",
  allahabad: "Prayagraj",
  trivandrum: "Thiruvananthapuram",
  mysore: "Mysuru",
  mangalore: "Mangaluru",
  baroda: "Vadodara",
  poona: "Pune",
  benares: "Varanasi",
  banaras: "Varanasi",
  vizag: "Visakhapatnam",
  belgaum: "Belagavi",
  hubli: "Hubballi",
  gulbarga: "Kalaburagi",
  bijapur: "Vijayapura",
  shimoga: "Shivamogga",
  tumkur: "Tumakuru",
  bellary: "Ballari",
};

/** Legacy/alternate state names → the canonical names used in the app DB. */
const STATE_ALIASES: Record<string, string> = {
  delhi: "Delhi (NCT)",
  nctofdelhi: "Delhi (NCT)",
  jammuandkashmir: "Jammu & Kashmir",
  orissa: "Odisha",
  pondicherry: "Puducherry",
  uttaranchal: "Uttarakhand",
  dadraandnagarhaveli: "Dadra and Nagar Haveli and Daman and Diu",
  damananddiu: "Dadra and Nagar Haveli and Daman and Diu",
};

const cleanCity = (s: string) => {
  let name = String(s).replace(/\s+/g, " ").trim();
  const renamed = CITY_RENAMES[name.toLowerCase()];
  if (renamed) name = renamed;
  // Drop a parenthetical only when it is the city's own legacy name
  // ("Prayagraj (Allahabad)" → "Prayagraj"); district disambiguators stay.
  const paren = name.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (paren && CITY_RENAMES[paren[2].toLowerCase()]) name = paren[1].trim();
  return name;
};

const norm = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");

interface StateBundle {
  name: string;
  code: string | null;
  cities: string[];
}

async function loadBundled(): Promise<StateBundle[]> {
  const raw = JSON.parse(readFileSync(BUNDLE, "utf8"));
  return raw.states as StateBundle[];
}

/** Live fallback — fetches each state's cities from CountriesNow. */
async function loadCountriesNow(): Promise<StateBundle[]> {
  const endpoint = "https://countriesnow.space/api/v0.1/countries/state/cities";
  const canonical = JSON.parse(readFileSync(BUNDLE, "utf8")).states as StateBundle[];
  const out: StateBundle[] = [];
  for (const st of canonical) {
    // CountriesNow knows the standard official spelling (no NCT suffix, "&").
    const apiName = st.name === "Delhi (NCT)" ? "Delhi" : st.name.replace(" & ", " and ");
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ country: "India", state: apiName }),
      signal: AbortSignal.timeout(30_000),
    });
    const json: any = await res.json();
    if (!res.ok || json.error) {
      throw new Error(`CountriesNow failed for ${apiName}: ${JSON.stringify(json.msg ?? json).slice(0, 200)}`);
    }
    out.push({ name: st.name, code: st.code, cities: json.data });
    console.log(`   ↳ fetched ${apiName}: ${json.data.length} cities`);
  }
  return out;
}

async function main() {
  const source = process.argv.includes("--source=countriesnow") ? "countriesnow" : "bundled";
  console.log(`[seed-cities] database → ${isPostgres ? "postgresql" : url || "sqlite (default)"}`);
  console.log(`[seed-cities] source → ${source}`);

  const bundle = source === "countriesnow" ? await loadCountriesNow() : await loadBundled();
  console.log(`[seed-cities] dataset: ${bundle.length} states, ${bundle.reduce((a, s) => a + s.cities.length, 0)} raw city rows\n`);

  // Curated hubs per state name (normalized) — the legacy dropdown set.
  const hubNorms = new Map<string, Set<string>>();
  for (const { state, cities } of INDIA_STATES) {
    hubNorms.set(norm(state), new Set(cities.map(norm)));
  }

  let totalAdded = 0;
  let totalPopular = 0;
  const perStateCounts: { state: string; count: number }[] = [];

  for (const st of bundle) {
    // ── resolve / create the state row ─────────────────────────────────────
    const canonical = STATE_ALIASES[norm(st.name)] ?? st.name.trim();
    let stateRow = await prisma.state.findUnique({ where: { name: canonical } });
    if (!stateRow) {
      const allStates = await prisma.state.findMany();
      stateRow = allStates.find((s: any) => norm(s.name) === norm(canonical));
    }
    if (!stateRow) stateRow = await prisma.state.create({ data: { name: canonical } });
    if (st.code && stateRow.code !== st.code) {
      stateRow = await prisma.state.update({ where: { id: stateRow.id }, data: { code: st.code } });
    }

    // ── clean + dedupe the dataset cities for this state ──────────────────
    const seen = new Set<string>();
    const dataset: string[] = [];
    for (const raw of st.cities) {
      const name = cleanCity(raw);
      if (!name) continue;
      const key = norm(name);
      if (seen.has(key)) continue;
      seen.add(key);
      dataset.push(name);
    }

    // ── popular = curated hubs (INDIA_STATES) ∪ rows already flagged ───────
    // Never clears or invents flags: re-runs keep the exact legacy dropdown
    // set, and a fresh database gets its major hubs marked too.
    const existing = await prisma.city.findMany({ where: { stateId: stateRow.id } });
    const existingByNorm = new Map<string, string>(existing.map((c: any) => [norm(c.name), c.name]));
    const hubSet = hubNorms.get(norm(canonical));
    const popularNames = new Set<string>();
    for (const c of existing) {
      if (c.popular || (hubSet && hubSet.has(norm(c.name)))) popularNames.add(c.name);
    }
    if (existing.length === 0 && hubSet) {
      for (const name of dataset) if (hubSet.has(norm(name))) popularNames.add(name);
    }

    const toInsert = dataset
      .filter((name) => !existingByNorm.has(norm(name)))
      .map((name) => ({ name, stateId: stateRow.id, popular: popularNames.has(name) }));
    if (toInsert.length) await prisma.city.createMany({ data: toInsert });

    const popularList = [...popularNames].filter((name) => seen.has(norm(name)) || existingByNorm.has(norm(name)));
    if (popularList.length) {
      await prisma.city.updateMany({
        where: { stateId: stateRow.id, name: { in: popularList } },
        data: { popular: true },
      });
    }

    const total = dataset.length + existing.filter((c: any) => !seen.has(norm(c.name))).length;
    totalAdded += toInsert.length;
    totalPopular += popularList.length;
    perStateCounts.push({ state: `${canonical} [${st.code ?? "—"}]`, count: total });
    console.log(
      `   ${canonical} [${st.code ?? "—"}]: ${total} cities (+${toInsert.length} new, ${popularList.length} popular)`,
    );
  }

  console.log("\n=== per-state city counts (alphabetical) ===");
  for (const { state, count } of [...perStateCounts].sort((a, b) => a.state.localeCompare(b.state))) {
    console.log(`${state}: ${count}`);
  }

  const [states, cities, popular] = await Promise.all([
    prisma.state.count(),
    prisma.city.count(),
    prisma.city.count({ where: { popular: true } }),
  ]);
  console.log("\n=== summary ===");
  console.log(`states: ${states} | cities: ${cities} | popular (dropdown hubs): ${popular}`);
  console.log(`rows added this run: ${totalAdded}`);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error("[seed-cities] failed:", err);
    await prisma.$disconnect();
    process.exit(1);
  });
