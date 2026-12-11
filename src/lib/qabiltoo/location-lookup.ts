import { db } from "@/lib/db";

/**
 * Shared state resolution for the /api/locations/* endpoints. Accepts:
 *   • a numeric state id            → "25"
 *   • an ISO 3166-2 state code      → "MH", "DL", "KA" (case-insensitive)
 *   • the state name, any spelling  → "Maharashtra", "jammu & kashmir",
 *     "Jammu and Kashmir", "Orissa", "delhi" …
 */

export interface ResolvedState {
  id: number;
  name: string;
  code: string | null;
}

/** Legacy / alternate / looser spellings → the canonical name in the DB. */
const STATE_ALIASES: Record<string, string> = {
  delhi: "Delhi (NCT)",
  nctofdelhi: "Delhi (NCT)",
  jammuandkashmir: "Jammu & Kashmir",
  orissa: "Odisha",
  od: "Odisha",
  pondicherry: "Puducherry",
  uttaranchal: "Uttarakhand",
  dadraandnagarhaveli: "Dadra and Nagar Haveli and Daman and Diu",
  damananddiu: "Dadra and Nagar Haveli and Daman and Diu",
};

const norm = (s: string) => s.trim().toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");

export async function resolveStateParam(raw: string | null): Promise<ResolvedState | null> {
  const param = raw?.trim();
  if (!param) return null;

  // 1. Numeric state id.
  if (/^\d{1,4}$/.test(param)) {
    const byId = await db.state.findUnique({ where: { id: Number(param) } });
    if (byId) return { id: byId.id, name: byId.name, code: byId.code };
  }

  // 2. ISO 3166-2 code (stored without the "IN-" prefix).
  if (/^[a-z]{2}$/i.test(param)) {
    const byCode = await db.state.findUnique({ where: { code: param.toUpperCase() } });
    if (byCode) return { id: byCode.id, name: byCode.name, code: byCode.code };
  }

  // 3. Name — exact, then alias table, then punctuation-insensitive match.
  //    36 rows total, so loading all is cheaper than several round-trips.
  const all = await db.state.findMany();
  const exact = all.find((s) => s.name.toLowerCase() === param.toLowerCase());
  if (exact) return { id: exact.id, name: exact.name, code: exact.code };

  const alias = STATE_ALIASES[norm(param)];
  if (alias) {
    const byAlias = all.find((s) => s.name === alias);
    if (byAlias) return { id: byAlias.id, name: byAlias.name, code: byAlias.code };
  }

  const fuzzy = all.find((s) => norm(s.name) === norm(param));
  if (fuzzy) return { id: fuzzy.id, name: fuzzy.name, code: fuzzy.code };

  return null;
}
