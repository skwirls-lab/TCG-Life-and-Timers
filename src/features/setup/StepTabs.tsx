"use client";
/** Where you are in Setup, and one tap to any other step (the clock is never three taps away). */
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/setup";
import { cn } from "@/lib/ui/cn";
import { SETUP_STEPS } from "./setupModel";

export function StepTabs({ step, onStep }: { step: number; onStep: (step: number) => void }) {
  return (
    <nav aria-label={t("shell.setup.progress")} className="mt-1.5">
      <ol className="flex gap-1.5">
        {SETUP_STEPS.map((s, i) => (
          <li key={s} className="flex-1">
            <button
              type="button"
              aria-current={i === step ? "step" : undefined}
              data-testid={`setup-tab-${s}`}
              onClick={() => onStep(i)}
              className={cn(
                "flex min-h-11 w-full flex-col justify-center gap-1 rounded-lg text-sm transition focus-visible:outline-2 focus-visible:outline-accent",
                i === step ? "font-semibold text-fg" : "text-fg-muted hover:text-fg",
              )}
            >
              <span
                aria-hidden
                className={cn("h-1 w-full rounded-full", i <= step ? "bg-accent" : "bg-surface-3")}
              />
              {t(`shell.setup.tab.${s}`)}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
