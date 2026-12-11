"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  GraduationCap,
  ImagePlus,
  Info,
  Loader2,
  Lock,
  MapPin,
  MoonStar,
  Phone,
  Save,
  ShieldCheck,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/hooks/use-toast";
import { Field } from "../register/kit";
import { HEIGHTS } from "../register/onboarding";
import { INDIA_STATES, citiesForState } from "@/lib/qabiltoo/india-locations";
import { useAuthStore } from "@/lib/qabiltoo/store";
import {
  CONTACT_VISIBILITY_OPTIONS,
  MARITAL_STATUSES,
  MASLAK_OPTIONS,
  RELIGIOUS_LEVELS,
  SECTS,
  EDUCATION_LEVELS,
  INCOME_BRACKETS,
  contactVisibilityOf,
  type ContactVisibility,
  type Profile,
  type View,
} from "@/lib/qabiltoo/types";

/* ── Edit Profile ─────────────────────────────────────────────────────
 *
 * Opened from the My Profile page ("Edit Profile" button), the user menu,
 * or the Admin Panel → Members tab.
 *
 * Access (client gates mirror the backend exactly):
 *   • Signed-in member → own profile only (qabiltoo-app renders a 403 gate).
 *   • Admin            → any member's profile.
 *   • Logged-out       → sign-in gate (qabiltoo-app).
 *
 * Gender is intentionally NOT editable — it is fixed after registration
 * so gender-based discovery and groom↔bride chat stay consistent. The
 * backend schema also refuses gender changes.
 *
 * Removed fields (Beard, Avatar) are not offered here.
 * ------------------------------------------------------------------ */

interface EditProfileViewProps {
  id: string;
  navigate: (view: View) => void;
}

interface EditFormState {
  fullName: string;
  age: string;
  height: string;
  maritalStatus: string;
  state: string;
  city: string;
  sect: string;
  religiousLevel: string;
  maslak: string;
  maslakOther: string;
  education: string;
  profession: string;
  income: string;
  about: string;
  familyInfo: string;
  phone: string;
  email: string;
  contactVisibility: ContactVisibility;
}

type PhotoState =
  | { kind: "current" }
  | { kind: "new"; dataUrl: string }
  | { kind: "removed" };

const PLACEHOLDER_IMAGE = "/images/avatar-placeholder.svg";

const EMPTY_FORM: EditFormState = {
  fullName: "",
  age: "",
  height: "",
  maritalStatus: "Never Married",
  state: "",
  city: "",
  sect: "",
  religiousLevel: "",
  maslak: "",
  maslakOther: "",
  education: "",
  profession: "",
  income: "",
  about: "",
  familyInfo: "",
  phone: "",
  email: "",
  contactVisibility: "after_accept",
};

/* ── Helpers ────────────────────────────────────────────────────────── */

/** Downscale a chosen photo to a modest JPEG data URL (max 640px, q0.82). */
function fileToDownscaledDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.onload = () => {
      const dataUrl = String(reader.result);
      try {
        const img = new window.Image();
        img.onerror = () => resolve(dataUrl); // fall back to the original
        img.onload = () => {
          try {
            const scale = Math.min(1, 640 / Math.max(img.width, img.height));
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            if (!ctx) return resolve(dataUrl);
            ctx.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL("image/jpeg", 0.82));
          } catch {
            resolve(dataUrl);
          }
        };
        img.src = dataUrl;
      } catch {
        resolve(dataUrl);
      }
    };
    reader.readAsDataURL(file);
  });
}

function dataUrlToFile(dataUrl: string, name: string): File {
  const [meta, b64] = dataUrl.split(",");
  const mime = meta?.match(/data:(.*?);/)?.[1] ?? "image/jpeg";
  const bin = atob(b64 ?? "");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type: mime });
}

/** Keep legacy/custom values selectable even when absent from the dataset. */
function withCurrent(options: string[], current: string): string[] {
  if (current && !options.includes(current)) return [...options, current];
  return options;
}

/* ── Section shell ──────────────────────────────────────────────────── */

function SectionCard({
  title,
  icon,
  description,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="rounded-3xl border border-border bg-card p-5 shadow-sm shadow-primary/5 sm:p-6"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-700/10 dark:bg-emerald-400/10">
          {icon}
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-lg font-bold leading-tight">{title}</h2>
          {description && (
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p>
          )}
        </div>
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

/* ── Main component ─────────────────────────────────────────────────── */

export function EditProfileView({ id, navigate }: EditProfileViewProps) {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const queryClient = useQueryClient();

  const [form, setForm] = useState<EditFormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [photo, setPhoto] = useState<PhotoState>({ kind: "current" });
  const [saving, setSaving] = useState(false);
  const initializedRef = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const isSelf = user?.id === id;
  const isAdminEditing = Boolean(user && user.role === "admin" && !isSelf);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["profile", id],
    queryFn: async (): Promise<{ profile: Profile }> => {
      const res = await fetch(`/api/profiles/${id}`);
      if (!res.ok) throw new Error("Failed to fetch profile");
      return res.json();
    },
  });
  const profile = data?.profile;

  /* Pre-fill the form once per loaded profile */
  useEffect(() => {
    if (!profile) return;
    if (initializedRef.current === profile.id) return;
    initializedRef.current = profile.id;
    setForm({
      fullName: profile.fullName ?? "",
      age: profile.age != null ? String(profile.age) : "",
      height: profile.height ?? "",
      maritalStatus: profile.maritalStatus || "Never Married",
      state: profile.state ?? "",
      city: profile.city ?? "",
      sect: profile.sect ?? "",
      religiousLevel: profile.religiousLevel ?? "",
      maslak: profile.maslak ?? "",
      maslakOther: profile.maslakOther ?? "",
      education: profile.education ?? "",
      profession: profile.profession ?? "",
      income: profile.income ?? "",
      about: profile.about ?? "",
      familyInfo: profile.familyInfo ?? "",
      phone: profile.phone ?? "",
      email: profile.email ?? "",
      contactVisibility: contactVisibilityOf(profile.contactVisibility),
    });
    setPhoto({ kind: "current" });
    setErrors({});
  }, [profile]);

  const update = (patch: Partial<EditFormState>) => setForm((f) => ({ ...f, ...patch }));

  /* Dropdown datasets — current values always stay selectable */
  const stateOptions = useMemo(
    () => withCurrent(INDIA_STATES.map((s) => s.state), form.state),
    [form.state]
  );
  const cityOptions = useMemo(() => {
    const base = form.state ? citiesForState(form.state) : [];
    return withCurrent(base, form.city);
  }, [form.state, form.city]);
  const heightOptions = useMemo(() => withCurrent(HEIGHTS, form.height), [form.height]);
  const maritalOptions = useMemo(
    () => withCurrent([...MARITAL_STATUSES], form.maritalStatus),
    [form.maritalStatus]
  );
  const educationOptions = useMemo(
    () => withCurrent([...EDUCATION_LEVELS], form.education),
    [form.education]
  );
  const incomeOptions = useMemo(
    () => withCurrent([...INCOME_BRACKETS], form.income),
    [form.income]
  );
  const sectOptions = useMemo(
    () => withCurrent([...SECTS], form.sect),
    [form.sect]
  );
  const religiousLevelOptions = useMemo(
    () => withCurrent([...RELIGIOUS_LEVELS], form.religiousLevel),
    [form.religiousLevel]
  );
  const maslakOptions = useMemo(
    () => withCurrent([...MASLAK_OPTIONS], form.maslak),
    [form.maslak]
  );

  function handleStateChange(nextState: string) {
    const cityStillInState = citiesForState(nextState).includes(form.city);
    update({
      state: nextState,
      city: cityStillInState ? form.city : "",
    });
  }

  async function loadPhoto(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast({
        title: "That file is not an image",
        description: "Please choose a JPG, PNG or WebP photograph.",
        variant: "destructive",
      });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast({
        title: "Photo too large",
        description: "Please choose a photo of 5 MB or smaller.",
        variant: "destructive",
      });
      return;
    }
    try {
      const dataUrl = await fileToDownscaledDataUrl(file);
      setPhoto({ kind: "new", dataUrl });
    } catch {
      toast({
        title: "Could not read that photo",
        description: "Please try a different image.",
        variant: "destructive",
      });
    }
  }

  function validate(): boolean {
    const e: Record<string, string> = {};
    if (form.fullName.trim().length < 2) e.fullName = "Please enter the full name.";
    const age = Number(form.age);
    if (!form.age || Number.isNaN(age) || age < 18 || age > 80) {
      e.age = "Age should be between 18 and 80.";
    }
    if (!form.height) e.height = "Please select a height.";
    if (!form.state) e.state = "Please choose a state.";
    if (!form.city) e.city = "Please choose a city.";
    if (!form.education) e.education = "Please select the highest education.";
    if (form.profession.trim().length < 2) e.profession = "Please add a profession or occupation.";
    if (form.about.trim().length < 10) {
      e.about = "Please write at least 10 characters about yourself.";
    }
    const email = form.email.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      e.email = "Please enter a valid email address.";
    }
    if (form.maslak === "Other" && !form.maslakOther.trim()) {
      e.maslakOther = "Please type your maslak, or choose a listed option.";
    }
    if (!email && !form.phone.trim()) {
      e.contact = "Please provide at least one contact detail — a phone number or an email.";
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function save() {
    if (!user) return;
    if (!validate()) {
      toast({
        title: "A few details need attention",
        description: "Please review the highlighted fields.",
        variant: "destructive",
      });
      return;
    }
    setSaving(true);
    try {
      /* 1) Photo — upload the new image first (URL-based storage) */
      let image: string | undefined;
      if (photo.kind === "new") {
        const file = dataUrlToFile(photo.dataUrl, "profile-photo.jpg");
        const fd = new FormData();
        fd.append("file", file);
        fd.append("profileId", id);
        fd.append("requesterId", user.id);
        const upRes = await fetch("/api/photos/upload", { method: "POST", body: fd });
        const upJson = (await upRes.json().catch(() => ({}))) as { url?: string; error?: string };
        if (!upRes.ok || !upJson.url) {
          throw new Error(upJson.error ?? "Photo upload failed. Please try again.");
        }
        image = upJson.url;
      } else if (photo.kind === "removed") {
        image = "";
      }

      /* 2) Save the fields */
      const res = await fetch(`/api/profiles/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requesterId: user.id,
          fullName: form.fullName.trim(),
          age: Number(form.age),
          height: form.height,
          maritalStatus: form.maritalStatus,
          state: form.state,
          city: form.city,
          education: form.education,
          profession: form.profession.trim(),
          income: form.income || null,
          about: form.about.trim(),
          familyInfo: form.familyInfo.trim() || null,
          sect: form.sect.trim() || null,
          religiousLevel: form.religiousLevel.trim() || null,
          maslak: form.maslak.trim() || null,
          maslakOther: form.maslak === "Other" ? form.maslakOther.trim() || null : null,
          phone: form.phone.trim() || null,
          email: form.email.trim() || null,
          contactVisibility: form.contactVisibility,
          ...(image !== undefined ? { image } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { profile?: Profile; error?: string };
      if (!res.ok || !json.profile) {
        throw new Error(json.error ?? "Failed to save your profile. Please try again.");
      }
      const updated = json.profile;

      /* 3) Refresh the app state and return to the profile page */
      if (isSelf) setUser(updated);
      queryClient.setQueryData(["profile", id], { profile: updated });
      queryClient.invalidateQueries({ queryKey: ["profiles"] });
      toast({
        title: isAdminEditing ? "Member profile updated" : "Profile updated",
        description: isAdminEditing
          ? `${updated.fullName.split(" ")[0]}'s profile has been saved.`
          : "Your changes are saved — jazak Allahu khayran.",
      });
      navigate({ name: "profile", id });
    } catch (err) {
      toast({
        title: "Could not save changes",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  }

  /* ── Render states ────────────────────────────────────────────────── */

  if (isLoading) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
        <div className="flex items-center gap-3">
          <Skeleton className="h-9 w-9 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-7 w-44" />
            <Skeleton className="h-4 w-72" />
          </div>
        </div>
        <div className="mt-8 space-y-5">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-44 w-full rounded-3xl" />
          ))}
        </div>
      </div>
    );
  }

  if (isError || !profile) {
    return (
      <section
        aria-label="Profile unavailable"
        className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center"
      >
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-muted">
          <Info className="h-7 w-7 text-muted-foreground" aria-hidden />
        </span>
        <h1 className="font-display text-xl font-bold">Profile unavailable</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          This profile could not be loaded. It may have been removed.
        </p>
        <Button className="rounded-full" onClick={() => refetch()}>
          Try again
        </Button>
      </section>
    );
  }

  const photoSrc =
    photo.kind === "new"
      ? photo.dataUrl
      : photo.kind === "removed"
        ? PLACEHOLDER_IMAGE
        : profile.image && !profile.image.startsWith("/api/avatar/")
          ? profile.image
          : PLACEHOLDER_IMAGE;
  const hasRealPhoto = Boolean(
    profile.image && !profile.image.startsWith("/api/avatar/") && profile.image !== PLACEHOLDER_IMAGE
  );

  const selectedPrivacy =
    CONTACT_VISIBILITY_OPTIONS.find((o) => o.value === form.contactVisibility) ??
    CONTACT_VISIBILITY_OPTIONS[0];

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <header>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => navigate({ name: "profile", id })}
          className="-ml-2 rounded-full"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back to profile
        </Button>
        <h1 className="mt-3 font-display text-3xl font-bold sm:text-4xl">Edit Profile</h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
          Update your details, photograph and contact preferences. Changes are saved only when
          you press Save Changes below.
        </p>

        {isAdminEditing && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-gold-500/40 bg-gold-50 px-4 py-3 text-sm text-gold-800 dark:bg-gold-500/10 dark:text-gold-300">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              You are editing <span className="font-semibold">{profile.fullName}</span>&apos;s
              profile as a platform administrator. The member is not notified of this change.
            </span>
          </div>
        )}

        {/* Gender — fixed after registration (kept for matching integrity) */}
        <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          <Lock className="h-4 w-4 shrink-0 text-gold-600 dark:text-gold-400" aria-hidden />
          <span>
            Registered as{" "}
            <span className="font-semibold text-foreground">
              {profile.gender === "female" ? "Bride" : "Groom"}
            </span>
            <span aria-hidden> · </span>
            Gender is fixed after registration to keep matching accurate.
          </span>
        </div>
      </header>

      <div className="mt-6 space-y-5">
        {/* ── Photograph ─────────────────────────────────────────────── */}
        <SectionCard
          title="Profile photograph"
          icon={<ImagePlus className="h-5 w-5 text-emerald-700 dark:text-emerald-400" aria-hidden />}
          description="A clear, modest photograph helps serious families connect. JPG, PNG or WebP."
        >
          <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
            <span className="relative block h-28 w-28 shrink-0 overflow-hidden rounded-2xl border-2 border-gold-500/50 shadow-md shadow-gold-500/10">
              <Image
                src={photoSrc}
                alt="Profile photograph preview"
                fill
                sizes="112px"
                className="object-cover"
              />
            </span>
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                variant="outline"
                className="rounded-full border-gold-500/50 text-gold-700 hover:bg-gold-500/10 dark:text-gold-400"
                onClick={() => fileRef.current?.click()}
              >
                <ImagePlus className="h-4 w-4" aria-hidden />
                {hasRealPhoto || photo.kind === "new" ? "Replace photo" : "Upload photo"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="rounded-full text-muted-foreground hover:text-destructive"
                onClick={() => {
                  setPhoto({ kind: "removed" });
                  if (fileRef.current) fileRef.current.value = "";
                }}
                disabled={!hasRealPhoto && photo.kind !== "new"}
              >
                <X className="h-4 w-4" aria-hidden /> Remove
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => loadPhoto(e.target.files?.[0])}
              />
            </div>
          </div>
          {photo.kind === "new" && (
            <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
              <Check className="h-3.5 w-3.5" aria-hidden /> New photo selected — it will be
              saved when you press Save Changes.
            </p>
          )}
          {photo.kind === "removed" && (
            <p className="mt-3 text-xs text-muted-foreground">
              Photo will be replaced by the default placeholder when you save.
            </p>
          )}
        </SectionCard>

        {/* ── Basic details ──────────────────────────────────────────── */}
        <SectionCard
          title="Basic details"
          icon={<UserRound className="h-5 w-5 text-emerald-700 dark:text-emerald-400" aria-hidden />}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" htmlFor="ep-fullName" error={errors.fullName} className="sm:col-span-2">
              <Input
                id="ep-fullName"
                autoComplete="name"
                value={form.fullName}
                onChange={(e) => update({ fullName: e.target.value })}
              />
            </Field>
            <Field label="Age" htmlFor="ep-age" error={errors.age} hint="Between 18 and 80">
              <Input
                id="ep-age"
                inputMode="numeric"
                value={form.age}
                onChange={(e) => update({ age: e.target.value.replace(/\D/g, "").slice(0, 2) })}
              />
            </Field>
            <Field label="Height" error={errors.height}>
              <Select value={form.height || ""} onValueChange={(v) => update({ height: v })}>
                <SelectTrigger aria-label="Select height">
                  <SelectValue placeholder="Select height" />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  {heightOptions.map((h) => (
                    <SelectItem key={h} value={h}>
                      {h}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Marital status" className="sm:col-span-2">
              <Select
                value={form.maritalStatus || ""}
                onValueChange={(v) => update({ maritalStatus: v })}
              >
                <SelectTrigger aria-label="Select marital status">
                  <SelectValue placeholder="Select marital status" />
                </SelectTrigger>
                <SelectContent>
                  {maritalOptions.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        </SectionCard>

        {/* ── Location ───────────────────────────────────────────────── */}
        <SectionCard
          title="Location"
          icon={<MapPin className="h-5 w-5 text-emerald-700 dark:text-emerald-400" aria-hidden />}
          description="City members nearby see you in their local matches."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="State" error={errors.state}>
              <Select value={form.state || ""} onValueChange={handleStateChange}>
                <SelectTrigger aria-label="Select state">
                  <SelectValue placeholder="Select state" />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  {stateOptions.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field
              label="City"
              error={errors.city}
              hint={form.state ? undefined : "Choose a state first"}
            >
              <Select
                value={form.city || ""}
                onValueChange={(v) => update({ city: v })}
                disabled={!form.state}
              >
                <SelectTrigger aria-label="Select city">
                  <SelectValue placeholder={form.state ? "Select city" : "Select a state first"} />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  {cityOptions.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        </SectionCard>

        {/* ── Faith & practice ───────────────────────────────────────── */}
        <SectionCard
          title="Faith & practice"
          icon={<MoonStar className="h-5 w-5 text-emerald-700 dark:text-emerald-400" aria-hidden />}
          description="Sect, religious level and maslak — shared so families can find a compatible match."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Sect">
              <Select value={form.sect || ""} onValueChange={(v) => update({ sect: v })}>
                <SelectTrigger aria-label="Select sect">
                  <SelectValue placeholder="Select sect" />
                </SelectTrigger>
                <SelectContent>
                  {sectOptions.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Religious level">
              <Select
                value={form.religiousLevel || ""}
                onValueChange={(v) => update({ religiousLevel: v })}
              >
                <SelectTrigger aria-label="Select religious level">
                  <SelectValue placeholder="Select level" />
                </SelectTrigger>
                <SelectContent>
                  {religiousLevelOptions.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Maslak">
              <Select
                value={form.maslak || ""}
                onValueChange={(v) => update({ maslak: v, ...(v !== "Other" ? { maslakOther: "" } : {}) })}
              >
                <SelectTrigger aria-label="Select maslak">
                  <SelectValue placeholder="Select maslak" />
                </SelectTrigger>
                <SelectContent>
                  {maslakOptions.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {form.maslak === "Other" && (
              <Field
                label="Your maslak"
                htmlFor="ep-maslak-other"
                error={errors.maslakOther}
              >
                <Input
                  id="ep-maslak-other"
                  type="text"
                  maxLength={40}
                  value={form.maslakOther}
                  onChange={(e) => update({ maslakOther: e.target.value.slice(0, 40) })}
                  placeholder="Type your maslak"
                />
              </Field>
            )}
          </div>
        </SectionCard>

        {/* ── Education & career ─────────────────────────────────────── */}
        <SectionCard
          title="Education & career"
          icon={<GraduationCap className="h-5 w-5 text-emerald-700 dark:text-emerald-400" aria-hidden />}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Highest education" error={errors.education}>
              <Select value={form.education || ""} onValueChange={(v) => update({ education: v })}>
                <SelectTrigger aria-label="Select highest education">
                  <SelectValue placeholder="Select education" />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  {educationOptions.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Profession / occupation" htmlFor="ep-profession" error={errors.profession}>
              <Input
                id="ep-profession"
                placeholder="e.g. Software Engineer, Teacher…"
                value={form.profession}
                onChange={(e) => update({ profession: e.target.value })}
              />
            </Field>
            <Field
              label="Annual income"
              hint="Shared only with members you accept. Optional."
              className="sm:col-span-2"
            >
              <Select
                value={form.income || "prefer-not"}
                onValueChange={(v) => update({ income: v === "prefer-not" ? "" : v })}
              >
                <SelectTrigger aria-label="Select annual income bracket">
                  <SelectValue placeholder="Prefer not to say" />
                </SelectTrigger>
                <SelectContent>
                  {incomeOptions.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                  <SelectItem value="prefer-not">Prefer not to say</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
        </SectionCard>

        {/* ── About ──────────────────────────────────────────────────── */}
        <SectionCard
          title="About & family"
          icon={<Users className="h-5 w-5 text-emerald-700 dark:text-emerald-400" aria-hidden />}
        >
          <div className="grid gap-4">
            <Field
              label="About you"
              htmlFor="ep-about"
              error={errors.about}
              hint={`${form.about.trim().length} characters — a few honest lines help families know the real you`}
            >
              <Textarea
                id="ep-about"
                rows={5}
                value={form.about}
                onChange={(e) => update({ about: e.target.value.slice(0, 2000) })}
              />
            </Field>
            <Field
              label="About your family"
              htmlFor="ep-family"
              hint="A warm line or two — values, city, and who is at home."
            >
              <Textarea
                id="ep-family"
                rows={3}
                value={form.familyInfo}
                onChange={(e) => update({ familyInfo: e.target.value.slice(0, 2000) })}
              />
            </Field>
          </div>
        </SectionCard>

        {/* ── Contact & privacy ──────────────────────────────────────── */}
        <SectionCard
          title="Contact details & privacy"
          icon={<Phone className="h-5 w-5 text-emerald-700 dark:text-emerald-400" aria-hidden />}
          description="How families reach you, and who may see these details."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Phone" htmlFor="ep-phone" error={errors.contact}>
              <Input
                id="ep-phone"
                type="tel"
                autoComplete="tel"
                inputMode="tel"
                placeholder="+91 98200 12345"
                value={form.phone}
                onChange={(e) => update({ phone: e.target.value.slice(0, 20) })}
              />
            </Field>
            <Field label="Email" htmlFor="ep-email" error={errors.email}>
              <Input
                id="ep-email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={form.email}
                onChange={(e) => update({ email: e.target.value.slice(0, 120) })}
              />
            </Field>
            <Field
              label="Contact privacy"
              className="sm:col-span-2"
              hint={selectedPrivacy.description}
            >
              <Select
                value={form.contactVisibility}
                onValueChange={(v) => update({ contactVisibility: v as ContactVisibility })}
              >
                <SelectTrigger aria-label="Select contact privacy setting">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CONTACT_VISIBILITY_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <p className="mt-4 flex items-start gap-2 rounded-2xl border border-gold-500/20 bg-gold-500/5 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold-600 dark:text-gold-300" aria-hidden />
            Contact details are never displayed publicly. With the recommended setting they are
            shared only after you kindly accept a proposal.
          </p>
        </SectionCard>
      </div>

      {/* ── Sticky save bar ──────────────────────────────────────────── */}
      <div className="sticky bottom-4 z-20 mt-7">
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card/95 p-3 shadow-lg backdrop-blur sm:flex-row sm:items-center sm:justify-between">
          <p className="px-2 text-xs text-muted-foreground">
            Your details stay private until you choose to share them.
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="ghost"
              className="rounded-full"
              onClick={() => navigate({ name: "profile", id })}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={save}
              disabled={saving}
              className="btn-gold-shimmer rounded-full px-7"
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving…
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" aria-hidden /> Save Changes
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
