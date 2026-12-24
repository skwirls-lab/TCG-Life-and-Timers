"use client";
/**
 * "You're Pro" (PAY-002, PAY-004): shown by /pro and the paywall sheet instead of the plans when
 * the account is Pro. Plan, renewal / end date (or "Cancels on …"), what's included, Manage
 * subscription (the Stripe Billing Portal) and Restore purchases. No purchase buttons.
 * An older entitlement doc without the plan fields shows "Pro" without dates. A failed payment
 * shows what to do about it first (PaymentFailed).
 */
import { BadgeCheck, Check } from "lucide-react";
import { Button } from "@/components/ui";
import { PRO_FEATURES } from "@/lib/entitlements/features";
import { isCloudConfigured } from "@/lib/firebase/config";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/pay";
import { tPro } from "@/lib/i18n/pro";
import { useOnline } from "./useOnline";
import { RestorePurchases } from "./RestorePurchases";
import {
  paymentDeadline,
  planName,
  renewalLine,
  useManageSubscription,
  useProStatus,
} from "./useProStatus";

/**
 * "Your last payment failed": inside "You're Pro" while Pro still runs (`until`: when it ends),
 * and above the plans once it has ended, with its own Manage subscription button.
 */
export function PaymentFailed({ testId, until = null }: { testId: string; until?: string | null }) {
  const manage = useManageSubscription();
  const online = useOnline();
  return (
    <div
      className="flex flex-col gap-2 rounded-2xl border border-warning/40 bg-warning/10 p-3"
      data-testid={`${testId}-payment-failed`}
    >
      <p className="font-semibold">{tPro("pro.payment.failed")}</p>
      <p>{until ? tPro("pro.payment.keep", { date: until }) : tPro("pro.payment.restore")}</p>
      <Button
        variant="primary"
        disabled={!online || manage.disabled}
        onClick={() => void manage.open()}
        data-testid={`${testId}-payment-manage`}
      >
        {manage.state.kind === "working" ? t("pay.manage.opening") : t("pay.manage")}
      </Button>
      {manage.state.kind === "error" && (
        <p role="alert" className="text-sm text-danger">
          {manage.state.reason === "noCustomer"
            ? t("pay.manage.noCustomer")
            : t("pay.manage.unavailable")}
        </p>
      )}
    </div>
  );
}

/** The Pro features to list (the store-facing ones; history sub-features are grouped). */
const INCLUDED = PRO_FEATURES.filter(
  (f) => f !== "historyFiltersAll" && f !== "historyDecks" && f !== "historyPlayerDetail",
);

export function ProState({ testId }: { testId: string }) {
  const { policy, details } = useProStatus();
  const online = useOnline();
  const cloud = isCloudConfigured();
  const manage = useManageSubscription();
  const deadline = paymentDeadline(details); // the last payment failed
  const renewal = deadline ? null : renewalLine(details);
  const subscription = details?.plan !== "lifetime" && details?.plan !== "manual";

  return (
    <section
      className="flex flex-col gap-4"
      aria-labelledby={`${testId}-pro-title`}
      data-testid={`${testId}-pro-state`}
      data-plan={details?.plan ?? ""}
    >
      {deadline && <PaymentFailed testId={testId} until={deadline} />}
      <div className="flex flex-col gap-3 rounded-3xl bg-accent/10 p-4 ring-1 ring-accent/40">
        <div className="flex items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg">
            <BadgeCheck aria-hidden size={24} />
          </span>
          <div className="flex min-w-0 flex-col">
            <h3 id={`${testId}-pro-title`} className="text-xl font-semibold">
              {tPro("pro.state.title")}
            </h3>
            <p className="text-sm text-fg-muted">{tPro("pro.state.thanks")}</p>
          </div>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-fg-muted">{tPro("pro.state.plan")}</dt>
          <dd className="font-semibold" data-testid={`${testId}-pro-plan`}>
            {planName(details)}
          </dd>
        </dl>
        {renewal && (
          <p
            className={details?.cancelAtPeriodEnd ? "font-medium text-warning" : "text-fg"}
            data-testid={`${testId}-pro-renewal`}
            data-cancels={details?.cancelAtPeriodEnd ? "1" : "0"}
          >
            {renewal}
          </p>
        )}
        {details?.cancelAtPeriodEnd && (
          <p className="text-sm text-fg-muted">{tPro("pro.state.cancelsHint")}</p>
        )}
        {policy === "ALL_FREE" && (
          <p className="text-sm text-fg-muted">{tPro("pro.state.allFree")}</p>
        )}
      </div>

      <div className="flex flex-col gap-2">
        {subscription && !deadline && (
          <Button
            variant="primary"
            disabled={!cloud || !online || manage.disabled}
            onClick={() => void manage.open()}
            data-testid={`${testId}-manage`}
          >
            {manage.state.kind === "working" ? t("pay.manage.opening") : t("pay.manage")}
          </Button>
        )}
        {manage.state.kind === "error" && (
          <p role="alert" className="text-sm text-danger" data-testid={`${testId}-manage-error`}>
            {manage.state.reason === "noCustomer"
              ? t("pay.manage.noCustomer")
              : t("pay.manage.unavailable")}
          </p>
        )}
        <RestorePurchases testId={`${testId}-restore-purchases`} disabled={!online || !cloud} />
      </div>

      <div className="flex flex-col gap-2">
        <h4 className="text-lg font-semibold">{tPro("pro.state.included")}</h4>
        <ul className="flex flex-col gap-1.5" data-testid={`${testId}-pro-included`}>
          {INCLUDED.map((f) => (
            <li key={f} className="flex items-start gap-2">
              <Check aria-hidden size={18} className="mt-0.5 shrink-0 text-success" />
              <span>{t(`pay.feature.${f}`)}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
