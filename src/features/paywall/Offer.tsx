"use client";
/** What Pro adds: the five main benefits, and the full Free vs Pro table behind one button. */
import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import type { ProFeature } from "@/lib/entitlements/features";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/pay";
import { cn } from "@/lib/ui/cn";
import { BENEFITS } from "./benefits";
import { ComparisonTable } from "./ComparisonTable";

export function Benefits({ feature = null }: { feature?: ProFeature | null }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className="mb-2 text-lg font-semibold">
        {t("pay.benefits.title")}
      </h3>
      <ul className="flex flex-col gap-1" data-testid="pro-benefits">
        {BENEFITS.map(({ id, icon: Icon, title, body, vars, features }) => {
          const on = feature !== null && features.includes(feature);
          return (
            <li
              key={id}
              data-testid={`pro-benefit-${id}`}
              data-highlight={on ? "1" : undefined}
              aria-current={on ? "true" : undefined}
              className={cn("flex gap-3 rounded-xl py-1.5", on && "-mx-2 bg-accent/15 px-2")}
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent">
                <Icon aria-hidden size={19} />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="font-semibold leading-snug">{t(title)}</span>
                <span className="text-sm leading-snug text-fg-muted">{t(body, vars)}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-sm text-fg-muted">{t("pay.benefits.free")}</p>
    </section>
  );
}

export function Compare({ feature = null }: { feature?: ProFeature | null }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="-ml-1 flex min-h-11 items-center gap-1 rounded-xl pr-3 text-accent focus-visible:outline-2 focus-visible:outline-accent"
        data-testid="pro-compare"
      >
        <ChevronDown
          aria-hidden
          size={20}
          className={cn("transition-transform", !open && "-rotate-90")}
        />
        {t("pay.compare")}
      </button>
      <div id={id} hidden={!open}>
        {open && <ComparisonTable feature={feature} />}
      </div>
    </div>
  );
}
