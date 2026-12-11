"use client";

import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Eye, EyeOff, KeyRound, Loader2 } from "lucide-react";
import { LogoMark } from "./logo";
import { useAuthStore } from "@/lib/qabiltoo/store";
import { passwordIssue, type Profile } from "@/lib/qabiltoo/types";

interface AuthDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onGoRegister: () => void;
  /** Called after a successful sign-in (used to navigate + welcome the user). */
  onLoggedIn?: (profile: Profile) => void;
  /** "change" opens the Change-Password dialog directly (user menu). */
  initialMode?: "login" | "change";
}

const DEMO_EMAIL = "ayesha@demo.qabiltoo.in";
const ADMIN_EMAIL = "admin@demo.qabiltoo.in";
const ADMIN_PASSWORD = "admin123";

type Mode = "login" | "forgot-request" | "forgot-reset" | "change";

/* ── Password field with a show/hide eye ─────────────────────────────── */

function PasswordInput({
  id,
  label,
  value,
  onChange,
  placeholder,
  autoComplete = "current-password",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoComplete?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          id={id}
          type={show ? "text" : "password"}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          className="pr-10"
        />
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          aria-label={show ? "Hide password" : "Show password"}
          aria-pressed={show}
          className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
        >
          {show ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
        </button>
      </div>
    </div>
  );
}

export function AuthDialog({
  open,
  onOpenChange,
  onGoRegister,
  onLoggedIn,
  initialMode = "login",
}: AuthDialogProps) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [resetIdentifier, setResetIdentifier] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");
  const [resetDevCode, setResetDevCode] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNew, setConfirmNew] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [loadingAdmin, setLoadingAdmin] = useState(false);
  const [busyReset, setBusyReset] = useState(false);
  const [busyChange, setBusyChange] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingProfile, setPendingProfile] = useState<Profile | null>(null);
  const setUser = useAuthStore((s) => s.setUser);
  const setSessionEpoch = useAuthStore((s) => s.setSessionEpoch);

  function resetMode(next: Mode) {
    setMode(next);
    setError(null);
    setNotice(null);
  }

  /* Re-sync the mode each time the dialog opens (menu opens "change"). */
  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setError(null);
      setNotice(null);
    }
  }, [open, initialMode]);

  async function login(
    withEmail: string,
    opts: { isDemo?: boolean; isAdmin?: boolean; withPassword?: string } = {}
  ) {
    if (opts.isDemo) setLoadingDemo(true);
    if (opts.isAdmin) setLoadingAdmin(true);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: withEmail, password: opts.withPassword ?? password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Login failed");
        return;
      }
      const profile = data.profile as Profile;
      setUser(profile);
      setSessionEpoch(typeof data.sessionEpoch === "number" ? data.sessionEpoch : null);
      setEmail("");
      setPassword("");
      if (data.mustChangePassword) {
        // Credentials were set by the admin / auto-generated — force a change.
        setPendingProfile(profile);
        resetMode("change");
        setNotice(
          "For security, please set your own password before continuing. Your temporary password stops working right after."
        );
        return;
      }
      onOpenChange(false);
      onLoggedIn?.(profile);
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
      setLoadingDemo(false);
      setLoadingAdmin(false);
    }
  }

  /* ── Forgot password: step 1 — send the reset code ──────────────────── */

  async function sendResetCode() {
    setBusyReset(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: resetIdentifier }),
      });
      const json = await res.json();
      if (!res.ok || !json.sent) {
        setError(json.error ?? "We could not send the reset code. Please try again.");
        return;
      }
      setResetDevCode(json.devCode ?? null);
      resetMode("forgot-reset");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setBusyReset(false);
    }
  }

  /* ── Forgot password: step 2 — verify code + set the new password ───── */

  async function submitReset() {
    const issue = passwordIssue(resetPassword);
    if (issue) {
      setError(issue);
      return;
    }
    if (resetPassword !== resetConfirm) {
      setError("Passwords do not match. Please re-enter them.");
      return;
    }
    setBusyReset(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: resetIdentifier,
          code: resetCode,
          newPassword: resetPassword,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error ?? "We could not reset your password. Please try again.");
        return;
      }
      setResetIdentifier("");
      setResetCode("");
      setResetPassword("");
      setResetConfirm("");
      resetMode("login");
      setNotice("Password updated — please sign in with your new password.");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setBusyReset(false);
    }
  }

  /* ── Change password (voluntary from the menu, or forced at first login) */

  async function submitChange() {
    const issue = passwordIssue(newPassword);
    if (issue) {
      setError(issue);
      return;
    }
    if (newPassword !== confirmNew) {
      setError("New passwords do not match. Please re-enter them.");
      return;
    }
    if (newPassword === currentPassword) {
      setError("The new password must be different from the current one.");
      return;
    }
    setBusyChange(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profileId: pendingProfile?.id ?? useAuthStore.getState().user?.id,
          currentPassword,
          newPassword,
          confirmPassword: confirmNew,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error ?? "We could not change your password. Please try again.");
        return;
      }
      // This session adopts the new epoch; other sessions are now logged out.
      setSessionEpoch(typeof json.sessionEpoch === "number" ? json.sessionEpoch : null);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNew("");
      const profile = pendingProfile;
      setPendingProfile(null);
      resetMode("login");
      onOpenChange(false);
      if (profile) onLoggedIn?.(profile);
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setBusyChange(false);
    }
  }

  const changeTitle = pendingProfile == null ? "Change Password" : "Set your new password";

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        // A forced first-login change cannot be dismissed.
        if (!o && pendingProfile) return;
        onOpenChange(o);
        if (!o) resetMode(initialMode);
      }}
    >
      <DialogContent className="sm:max-w-md">
        {mode === "login" && (
          <>
            <DialogHeader>
              <div className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
                <LogoMark className="h-9 w-9" />
              </div>
              <DialogTitle className="text-center font-display text-2xl">
                Assalamu Alaikum
              </DialogTitle>
              <DialogDescription className="text-center">
                Sign in with your email or mobile number to send interests, receive proposals and
                manage your journey to nikah.
              </DialogDescription>
            </DialogHeader>

            {notice && (
              <p className="rounded-xl border border-emerald-600/30 bg-emerald-500/5 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">
                {notice}
              </p>
            )}

            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                login(email);
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="login-email">Email address or mobile number</Label>
                <Input
                  id="login-email"
                  type="text"
                  inputMode="email"
                  placeholder="you@example.com or 98765 43210 — or just type: ayesha"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
                <p className="text-xs text-muted-foreground">
                  Demo login: no password needed — type <span className="font-semibold text-foreground">ayesha</span> and press Sign In.
                </p>
              </div>
              <PasswordInput
                id="login-password"
                label="Password"
                value={password}
                onChange={setPassword}
                placeholder="Leave empty for member demo accounts"
              />
              {error && <p className="text-sm text-destructive">{error}</p>}
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setResetIdentifier(email);
                    resetMode("forgot-request");
                  }}
                  className="text-sm font-medium text-gold-700 underline-offset-4 hover:underline dark:text-gold-400"
                >
                  Forgot password?
                </button>
              </div>
              <Button type="submit" className="w-full" size="lg" disabled={loading}>
                {loading ? "Signing in…" : "Sign In"}
              </Button>
            </form>

            <div className="relative py-1">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t" />
              </div>
              <div className="relative flex justify-center">
                <span className="bg-popover px-3 text-xs uppercase tracking-wider text-muted-foreground">
                  or
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <Button
                variant="secondary"
                className="w-full"
                disabled={loading}
                onClick={() => login(DEMO_EMAIL, { isDemo: true })}
              >
                {loadingDemo ? "Signing in as Ayesha…" : "Try the demo account (Ayesha)"}
              </Button>
              <Button
                variant="outline"
                className="w-full border-gold-500/50 text-gold-700 hover:bg-gold-500/10 hover:text-gold-800 dark:text-gold-300 dark:hover:text-gold-200"
                disabled={loading}
                onClick={() => login(ADMIN_EMAIL, { isAdmin: true, withPassword: ADMIN_PASSWORD })}
              >
                {loadingAdmin ? "Signing in as Admin…" : "Sign in as Admin (demo)"}
              </Button>
              <Button
                variant="outline"
                className="w-full"
                onClick={() => {
                  onOpenChange(false);
                  onGoRegister();
                }}
              >
                Create a free profile
              </Button>
            </div>
          </>
        )}

        {mode === "forgot-request" && (
          <>
            <DialogHeader>
              <div className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
                <KeyRound className="h-7 w-7 text-gold-600 dark:text-gold-400" />
              </div>
              <DialogTitle className="text-center font-display text-2xl">Forgot password</DialogTitle>
              <DialogDescription className="text-center">
                Enter the email address or mobile number on your account — we will send a one-time
                code to reset your password.
              </DialogDescription>
            </DialogHeader>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                sendResetCode();
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="forgot-identifier">Email or mobile number</Label>
                <Input
                  id="forgot-identifier"
                  type="text"
                  inputMode="email"
                  placeholder="you@example.com or 98765 43210"
                  value={resetIdentifier}
                  onChange={(e) => setResetIdentifier(e.target.value)}
                  required
                />
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
              <Button type="submit" className="w-full" size="lg" disabled={busyReset}>
                {busyReset ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Sending code…
                  </>
                ) : (
                  "Send reset code"
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full"
                onClick={() => resetMode("login")}
              >
                Back to sign in
              </Button>
            </form>
          </>
        )}

        {mode === "forgot-reset" && (
          <>
            <DialogHeader>
              <DialogTitle className="text-center font-display text-2xl">Reset password</DialogTitle>
              <DialogDescription className="text-center">
                Enter the code we sent to{" "}
                <span className="font-semibold text-foreground">{resetIdentifier}</span> and choose
                a new password.
              </DialogDescription>
            </DialogHeader>
            {resetDevCode && (
              <p className="mx-auto flex w-fit items-center gap-2 rounded-full border border-gold-500/30 bg-gold-500/10 px-3 py-1.5 text-xs text-gold-700 dark:text-gold-300">
                Demo mode — your code is{" "}
                <strong className="font-semibold tracking-[0.25em]">{resetDevCode}</strong>
              </p>
            )}
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                submitReset();
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="reset-code">One-time code</Label>
                <Input
                  id="reset-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="1234"
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  required
                />
              </div>
              <PasswordInput
                id="reset-password"
                label="New password"
                value={resetPassword}
                onChange={setResetPassword}
                placeholder="At least 8 characters, letters and numbers"
                autoComplete="new-password"
              />
              <PasswordInput
                id="reset-password-confirm"
                label="Confirm new password"
                value={resetConfirm}
                onChange={setResetConfirm}
                placeholder="Re-enter your new password"
                autoComplete="new-password"
              />
              <p className="text-xs text-muted-foreground">
                Minimum 8 characters with at least one letter and one number. Changing your password
                signs out all other sessions.
              </p>
              {error && <p className="text-sm text-destructive">{error}</p>}
              <Button type="submit" className="w-full" size="lg" disabled={busyReset}>
                {busyReset ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Updating…
                  </>
                ) : (
                  "Set new password"
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full"
                onClick={() => resetMode("forgot-request")}
              >
                Send the code again
              </Button>
            </form>
          </>
        )}

        {mode === "change" && (
          <>
            <DialogHeader>
              <DialogTitle className="text-center font-display text-2xl">{changeTitle}</DialogTitle>
              <DialogDescription className="text-center">
                {pendingProfile
                  ? "Your temporary password must be changed before you can use your account."
                  : "Choose a strong password — at least 8 characters with letters and numbers."}
              </DialogDescription>
            </DialogHeader>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                submitChange();
              }}
            >
              <PasswordInput
                id="change-current"
                label="Current password"
                value={currentPassword}
                onChange={setCurrentPassword}
              />
              <PasswordInput
                id="change-new"
                label="New password"
                value={newPassword}
                onChange={setNewPassword}
                placeholder="At least 8 characters, letters and numbers"
                autoComplete="new-password"
              />
              <PasswordInput
                id="change-confirm"
                label="Confirm new password"
                value={confirmNew}
                onChange={setConfirmNew}
                placeholder="Re-enter your new password"
                autoComplete="new-password"
              />
              {error && <p className="text-sm text-destructive">{error}</p>}
              <Button type="submit" className="w-full" size="lg" disabled={busyChange}>
                {busyChange ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Updating…
                  </>
                ) : (
                  "Update password"
                )}
              </Button>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
