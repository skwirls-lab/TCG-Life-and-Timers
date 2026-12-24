"use client";
/**
 * The Pro status every entry point shows: is this user actually subscribed (`pro`, the server
 * entitlement, not `can(...)`), the policy (ALL_FREE while the paywall is off, so the copy says
 * "Support TCGTempo" and never claims a feature is locked), and the plan details.
 */
import { useState } from "react";
import { useAuth } from "@/lib/auth/store";
import { useProDetails, type ProDetails } from "@/lib/entitlements/details";
import { RENEWAL_GRACE_MS } from "@/lib/entitlements/expiry";
import type { Policy } from "@/lib/entitlements/policy";
import { useEntitlements } from "@/lib/entitlements/store";
import { isCloudConfigured } from "@/lib/firebase/config";
import { tPro, proDate } from "@/lib/i18n/pro";

export interface ProStatus {
  pro: boolean;
  policy: Policy;
  details: ProDetails | null;
  /** false while start-up sync hasn't decided yet (don't offer "Go Pro" to a Pro user) */
  known: boolean;
  /** the last payment failed: Pro ends soon (`pro`), or has ended; a new card fixes it */
  paymentFailed: boolean;
}

export function useProStatus(): ProStatus {
  const pro = useEntitlements((s) => s.pro);
  const policy = useEntitlements((s) => s.policy);
  const details = useProDetails((s) => s.details);
  const synced = useProDetails((s) => s.known);
  const paymentFailed = useProDetails((s) => s.paymentFailed);
  return { pro, policy, details, known: pro || synced || !isCloudConfigured(), paymentFailed };
}

/** "Monthly" / "Yearly" / "Lifetime" / "Gift", or "Pro" for an older doc without a plan. */
export function planName(details: ProDetails | null): string {
  return details?.plan ? tPro(`pro.plan.${details.plan}`) : tPro("pro.plan.unknown");
}

/** The day Pro ends when a failed payment isn't fixed (null: not that situation, or no date). */
export function paymentDeadline(details: ProDetails | null): string | null {
  if (details?.status !== "past_due" || details.currentPeriodEnd === null) return null;
  return proDate(details.currentPeriodEnd + RENEWAL_GRACE_MS);
}

/**
 * "Renews on …" / "Cancels on …" / "Payment failed. Pro ends on …" / "Never expires" / null (no
 * date known).
 */
export function renewalLine(details: ProDetails | null): string | null {
  if (!details) return null;
  if (details.plan === "lifetime") return tPro("pro.state.lifetime");
  if (details.plan === "manual") return tPro("pro.state.manual");
  if (details.currentPeriodEnd === null) return null;
  const deadline = paymentDeadline(details);
  if (deadline) return tPro("pro.payment.line", { date: deadline });
  const date = proDate(details.currentPeriodEnd);
  return details.cancelAtPeriodEnd
    ? tPro("pro.state.cancels", { date })
    : tPro("pro.state.renews", { date });
}

export type ManageState =
  { kind: "idle" } | { kind: "working" } | { kind: "error"; reason: "noCustomer" | "unavailable" };

/** "Manage subscription": the Stripe Billing Portal (lazy-loads the checkout module). */
export function useManageSubscription(): {
  state: ManageState;
  open: () => Promise<void>;
  /** true until a (non-anonymous) account is signed in, and while the portal opens */
  disabled: boolean;
} {
  const [state, setState] = useState<ManageState>({ kind: "idle" });
  const signedIn = useAuth((s) => !!s.user && !s.user.isAnonymous);
  const open = async () => {
    setState({ kind: "working" });
    const { openPortal } = await import("@/lib/entitlements/checkout");
    const res = await openPortal();
    if (res.status === "noCustomer" || res.status === "unavailable")
      setState({ kind: "error", reason: res.status });
  };
  return { state, open, disabled: !signedIn || state.kind === "working" };
}
