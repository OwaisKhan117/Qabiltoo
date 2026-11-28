"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, Info, PencilLine, Search, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { ProfilesResponse, View } from "@/lib/qabiltoo/types";
import { cn } from "@/lib/utils";
import { AdminAvatar, EmptyState, TierBadge } from "./kit";

/* ── Members tab — edit any member's profile (admin only) ──────────
 *
 * Lists member profiles with a search box. "Edit" opens the same
 * Edit Profile form used by members, pre-filled with that member's
 * data. The backend still enforces every rule — this tab simply gives
 * the admin a convenient entry point.
 * ------------------------------------------------------------------ */

export function MembersTab({ navigate }: { navigate: (v: View) => void }) {
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");

  /* Debounce the search box so typing stays light on the API */
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin", "members", debouncedQ],
    queryFn: async (): Promise<ProfilesResponse> => {
      const params = new URLSearchParams({ limit: "24", sort: "recent" });
      if (debouncedQ) params.set("q", debouncedQ);
      const res = await fetch(`/api/profiles?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to fetch members");
      return res.json();
    },
  });

  const members = useMemo(() => data?.profiles ?? [], [data]);

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2.5 rounded-2xl border border-gold-500/30 bg-gold-50/70 px-4 py-3 text-sm text-gold-800 dark:bg-gold-500/10 dark:text-gold-300">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <p className="leading-relaxed">
          Pick a member and press <span className="font-semibold">Edit</span> to update their
          profile details, photograph and contact preferences. Gender stays fixed after
          registration for every account, including admin edits.
        </p>
      </div>

      {/* Search */}
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search members by name, city, profession…"
          aria-label="Search members"
          className="rounded-full pl-10"
        />
      </div>

      {/* List */}
      {isLoading ? (
        <div className="space-y-3" aria-label="Loading members">
          {[0, 1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="flex items-center gap-3 rounded-2xl border border-border bg-card p-4"
            >
              <Skeleton className="h-11 w-11 rounded-full" />
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-56" />
              </div>
              <Skeleton className="h-9 w-20 rounded-full" />
            </div>
          ))}
        </div>
      ) : isError ? (
        <EmptyState
          icon={UsersRound}
          title="Could not load members"
          hint="Please try again in a moment."
        />
      ) : members.length === 0 ? (
        <EmptyState
          icon={UsersRound}
          title="No members found"
          hint={debouncedQ ? `Nothing matches “${debouncedQ}”.` : "No member profiles yet."}
        />
      ) : (
        <ul className="space-y-3" aria-label="Member profiles">
          {members.map((m) => (
            <li
              key={m.id}
              className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 transition-colors hover:border-gold-500/40 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <AdminAvatar src={m.image} name={m.fullName} className="h-11 w-11" />
                <div className="min-w-0">
                  <p className="truncate font-semibold leading-snug">
                    {m.fullName}
                    <span className="ml-2 text-xs font-medium text-muted-foreground">
                      {m.gender === "female" ? "Bride" : "Groom"} · {m.age}
                    </span>
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[m.city, m.state].filter(Boolean).join(", ")} · {m.profession} ·{" "}
                    {m.tier} member
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="hidden md:inline-flex">
                  <TierBadge tier={m.verificationTier} />
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="rounded-full"
                  onClick={() => navigate({ name: "profile", id: m.id })}
                >
                  <Eye className="h-4 w-4" aria-hidden /> View
                </Button>
                <Button
                  size="sm"
                  className={cn(
                    "rounded-full bg-emerald-700 text-white hover:bg-emerald-800"
                  )}
                  onClick={() => navigate({ name: "edit-profile", id: m.id })}
                >
                  <PencilLine className="h-4 w-4" aria-hidden /> Edit
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className="text-center text-xs text-muted-foreground">
        Showing up to 24 members — refine your search to find others.
      </p>
    </div>
  );
}
