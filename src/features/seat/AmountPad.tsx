"use client";
/**
 * "Add number": type an amount, then add it, take it off, or make it the exact value. Fits a panel
 * turned to the side (keys beside the buttons) and an upright one (keys above them).
 */
import { ArrowLeft, Delete } from "lucide-react";
import { useState } from "react";
import { Button, IconButton } from "@/components/ui";
import { TapButton } from "@/components/ui/TapButton";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/seat";
import { cn } from "@/lib/ui/cn";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"] as const;
const MAX_DIGITS = 4;

interface Props {
  title: string;
  /** The value now. */
  value: number;
  onAdd: (delta: number) => void;
  onSet: (value: number) => void;
  onBack: () => void;
  testId: string;
}

export function AmountPad({ title, value, onAdd, onSet, onBack, testId }: Props) {
  const [digits, setDigits] = useState("");
  const n = Number(digits || "0");
  const press = (k: (typeof KEYS)[number]) =>
    setDigits((d) =>
      k === "clear"
        ? ""
        : k === "back"
          ? d.slice(0, -1)
          : `${d}${k}`.replace(/^0+/, "").slice(0, MAX_DIGITS),
    );
  const done = (run: () => void) => () => {
    run();
    onBack();
  };
  return (
    <div className="@container" data-testid={testId}>
      <div className="flex items-center gap-1">
        <IconButton label={t("common.back")} onTap={onBack} data-testid={`${testId}-back`}>
          <ArrowLeft size={24} />
        </IconButton>
        <h3 className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h3>
        <span className="shrink-0 pr-1 text-sm text-fg-muted">
          {t("seat.amount.now")}{" "}
          <output className="text-lg font-bold tabular text-fg" data-testid={`${testId}-value`}>
            {value}
          </output>
        </span>
      </div>
      <div className="mt-1 grid gap-3 @md:grid-cols-[1.2fr_1fr]">
        <div className="grid grid-cols-3 gap-1.5">
          {KEYS.map((k) => (
            <TapButton
              key={k}
              onTap={() => press(k)}
              data-testid={`${testId}-key-${k}`}
              aria-label={
                k === "back"
                  ? t("seat.amount.backspace")
                  : k === "clear"
                    ? t("seat.amount.clear")
                    : k
              }
              className="flex min-h-12 items-center justify-center rounded-xl bg-surface-2 text-2xl font-semibold tabular active:bg-surface-3 focus-visible:outline-2 focus-visible:outline-accent"
            >
              {k === "back" ? <Delete aria-hidden size={22} /> : k === "clear" ? "C" : k}
            </TapButton>
          ))}
        </div>
        <div className="flex flex-col gap-1.5">
          <output
            aria-live="polite"
            data-testid={`${testId}-display`}
            className={cn(
              "flex min-h-14 flex-1 items-center justify-center rounded-xl bg-bg text-4xl font-bold tabular",
              n === 0 && "text-fg-subtle",
            )}
          >
            {n}
          </output>
          <Button
            variant="primary"
            size="lg"
            disabled={n === 0}
            onTap={done(() => onAdd(n))}
            data-testid={`${testId}-add`}
          >
            {t("seat.amount.add", { n })}
          </Button>
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              disabled={n === 0 || value === 0}
              onTap={done(() => onAdd(-Math.min(n, value)))}
              data-testid={`${testId}-sub`}
              className="px-2"
            >
              {t("seat.amount.sub", { n })}
            </Button>
            <Button
              disabled={n === value}
              onTap={done(() => onSet(n))}
              data-testid={`${testId}-set`}
              className="px-2"
            >
              {t("seat.amount.set", { n })}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
