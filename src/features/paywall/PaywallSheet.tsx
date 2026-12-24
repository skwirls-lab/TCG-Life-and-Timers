"use client";
/**
 * The paywall sheet (T7.1, PAY-004): "This is a Pro feature", then the same offer as /pro (or
 * "You're Pro" for a Pro account).
 */
import { LockBadge, Sheet } from "@/components/ui";
import type { ProFeature } from "@/lib/entitlements/features";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/pay";
import { PurchasePanel } from "./PurchasePanel";

export interface PaywallSheetProps {
  open: boolean;
  feature: ProFeature | null;
  onClose: () => void;
}

export default function PaywallSheet({ open, feature, onClose }: PaywallSheetProps) {
  return (
    <Sheet open={open} onClose={onClose} title={t("pay.sheet.title")} testId="paywall">
      <div className="flex flex-col gap-4" data-feature={feature ?? ""}>
        {feature && (
          <div className="flex flex-col gap-1 rounded-2xl border border-warning/40 bg-warning/10 p-3">
            <p className="flex items-center gap-2 font-semibold" data-testid="paywall-locked">
              <LockBadge />
              {t("pay.sheet.locked")}
            </p>
            <p data-testid="paywall-feature">{t(`pay.feature.${feature}`)}</p>
          </div>
        )}
        <PurchasePanel testId="paywall" feature={feature} />
      </div>
    </Sheet>
  );
}
