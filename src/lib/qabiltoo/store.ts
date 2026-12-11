"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Profile } from "./types";

interface AuthState {
  user: Profile | null;
  setUser: (user: Profile | null) => void;
  logout: () => void;
  /** users.sessionEpoch at login — a mismatch means this session was logged out. */
  sessionEpoch: number | null;
  setSessionEpoch: (epoch: number | null) => void;
  /** Ids of profiles this user has sent a proposal to (optimistic) */
  proposedIds: string[];
  markProposed: (id: string) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      setUser: (user) => set({ user }),
      logout: () => set({ user: null, sessionEpoch: null }),
      sessionEpoch: null,
      setSessionEpoch: (epoch) => set({ sessionEpoch: epoch }),
      proposedIds: [],
      markProposed: (id) =>
        set((s) => ({
          proposedIds: s.proposedIds.includes(id) ? s.proposedIds : [...s.proposedIds, id],
        })),
    }),
    { name: "qabiltoo-auth" }
  )
);
