"use client";
/**
 * What /pro and the paywall sheet show (PAY-002, PAY-004): the plans first, then what Pro adds,
 * the full comparison behind a button, and "Restore purchase(s)". A Pro account gets "You're Pro"
 * instead (./ProState: plan, renewal, Manage subscription) and never a buy button, so nothing is
 * offered until it's known which one it is. After a failed payment ended Pro, a note above the
 * plans says how to get it back. Buy buttons are disabled, with the reason shown, when this
 * deployment can't sell (no cloud config / no Stripe price ids) or the device is offline. Guests
 * restore by signing in; signed-in users get Restore purchases (a server re-check against Stripe).
 */
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui";
import { signInWithGoogle, useAuth } from "@/lib/auth/store";
import type { ProFeature } from "@/lib/entitlements/features";
import { rememberCheckoutPlan } from "@/lib/entitlements/purchaseTracking";
import {
  plansToShow,
  readPlans,
  salesStatus,
  yearlySaving,
  type Plan,
  type SalesStatus,
} from "@/lib/entitlements/pricing";
import { isCloudConfigured } from "@/lib/firebase/config";
import { t, type MessageKey } from "@/lib/i18n";
import "@/lib/i18n/scoped/pay";
import { cn } from "@/lib/ui/cn";
import { Benefits, Compare } from "./Offer";
import { PaymentFailed, ProState } from "./ProState";
import { RestorePurchases } from "./RestorePurchases";
import { useOnline } from "./useOnline";
import { useProStatus } from "./useProStatus";

const STATUS_TEXT: Record<Exclude<SalesStatus, "ready">, MessageKey> = {
  cloudMissing: "pay.plans.cloudMissing",
  pricesMissing: "pay.plans.notConfigured",
};

type Busy = { kind: "idle" } | { kind: "working"; text: string } | { kind: "error"; text: string };

/** The offer, or "You're Pro" (no purchase buttons) when the account is Pro. */
export function PurchasePanel({
  testId = "paywall",
  feature = null,
}: {
  testId?: string;
  /** The locked feature that opened the paywall. */
  feature?: ProFeature | null;
}) {
  const { pro, known, paymentFailed } = useProStatus();
  if (pro) return <ProState testId={testId} />;
  return (
    <>
      {paymentFailed && <PaymentFailed testId={testId} />}
      {known ? (
        <Plans testId={testId} />
      ) : (
        <p role="status" className="min-h-40 text-fg-muted" data-testid={`${testId}-checking`}>
          {t("pay.plans.checking")}
        </p>
      )}
      <Benefits feature={feature} />
      <Compare feature={feature} />
      <Restore testId={testId} />
    </>
  );
}

/** Already paid? Guests sign in; signed-in accounts ask the server to look again. */
function Restore({ testId }: { testId: string }) {
  const online = useOnline();
  const cloud = isCloudConfigured();
  const signedIn = useAuth((s) => !!s.user && !s.user.isAnonymous);
  if (signedIn)
    return <RestorePurchases testId={`${testId}-restore-purchases`} disabled={!online || !cloud} />;
  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="outline"
        disabled={!cloud || !online}
        onClick={() => void signInWithGoogle()}
        data-testid={`${testId}-restore`}
      >
        {t("pay.restore")}
      </Button>
      <p className="text-xs text-fg-muted">{t("pay.restore.help")}</p>
    </div>
  );
}

function Plans({ testId }: { testId: string }) {
  const online = useOnline();
  const cloud = isCloudConfigured();
  const plans = plansToShow(readPlans());
  const status = salesStatus(cloud, plans);
  const saving = yearlySaving(plans);
  const [busy, setBusy] = useState<Busy>({ kind: "idle" });

  const buy = async (plan: Plan) => {
    if (!plan.priceId) return;
    setBusy({ kind: "working", text: t("pay.checkout.redirecting") });
    rememberCheckoutPlan(plan.id); // §19.5 purchase attribution on the success return
    const { startCheckout } = await import("@/lib/entitlements/checkout");
    const res = await startCheckout(plan.priceId);
    if (res.status === "redirected") return;
    if (res.status === "alreadyPro") {
      if (res.portal.status === "redirected") return;
      setBusy({ kind: "error", text: t("pay.checkout.alreadyPro") });
    } else if (res.status === "needsSignIn")
      setBusy({ kind: "error", text: t("pay.checkout.signInFirst") });
    else setBusy({ kind: "error", text: t("pay.checkout.error", { error: res.error }) });
  };

  const blockedText =
    status !== "ready" ? t(STATUS_TEXT[status]) : !online ? t("pay.plans.offline") : null;

  return (
    <section className="flex flex-col gap-3" aria-label={t("pay.plans.title")}>
      {blockedText && (
        <p
          className="rounded-2xl bg-surface-2 p-3 text-sm text-fg-muted"
          data-testid={`${testId}-not-configured`}
          data-reason={status !== "ready" ? status : "offline"}
        >
          {blockedText}
        </p>
      )}
      <div
        className={cn(
          "grid gap-2",
          plans.length >= 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2",
        )}
      >
        {plans.map((plan) => {
          const name = t(`pay.plan.${plan.id}`);
          const best = plan.id === "yearly" && saving !== null;
          return (
            <div
              key={plan.id}
              className={cn(
                "relative flex flex-col rounded-2xl bg-surface-2 p-3 pt-4",
                best && "ring-2 ring-accent",
              )}
              data-testid={`${testId}-plan-${plan.id}`}
            >
              {best && (
                <span
                  className="absolute -top-2.5 right-3 rounded-full bg-accent px-2 py-0.5 text-xs font-bold text-accent-fg"
                  data-testid={`${testId}-saving`}
                >
                  {t("pay.plan.save", { percent: saving.percent })}
                </span>
              )}
              <span className="font-semibold">{name}</span>
              <span className="text-2xl font-semibold leading-tight tabular">{plan.display}</span>
              <span className="mb-3 text-sm leading-snug text-fg-muted">
                {t(`pay.plan.${plan.id}.per`)}
                {best && (
                  <span className="block">
                    {t("pay.plan.perMonth", { price: saving.perMonth })}
                  </span>
                )}
              </span>
              <Button
                className="mt-auto"
                variant="primary"
                disabled={!plan.priceId || status !== "ready" || !online || busy.kind === "working"}
                onClick={() => void buy(plan)}
                aria-label={t("pay.plan.chooseLabel", { plan: name, price: plan.display })}
                data-testid={`${testId}-buy-${plan.id}`}
              >
                {t("pay.plan.choose")}
              </Button>
            </div>
          );
        })}
      </div>
      {plans.some((p) => !p.priceId) && (
        <p className="text-xs text-fg-muted">{t("pay.plans.placeholder")}</p>
      )}
      {busy.kind !== "idle" && (
        <p
          role={busy.kind === "error" ? "alert" : "status"}
          className={busy.kind === "error" ? "text-sm text-danger" : "text-sm text-fg-muted"}
          data-testid={`${testId}-status-text`}
        >
          {busy.text}
        </p>
      )}
      {/* The same words as the Terms ("Pro purchases"): src/features/legal/content/en.json. */}
      <p className="text-sm text-fg-muted" data-testid={`${testId}-terms`}>
        {t("pay.plans.terms")}{" "}
        <Link href="/terms" className="text-accent underline underline-offset-2">
          {t("legal.termsLink")}
        </Link>
      </p>
    </section>
  );
}
