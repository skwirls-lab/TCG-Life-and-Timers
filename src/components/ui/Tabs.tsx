"use client";
import { cn } from "@/lib/ui/cn";
import { TapButton } from "./TapButton";

interface Props<T extends string> {
  tabs: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  testId?: string;
  /** For a panel's header row: smaller text, less space. */
  compact?: boolean;
}

/** Underlined text tabs (e.g. Games · Players · Decks · Insights). */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  testId,
  compact = false,
}: Props<T>) {
  return (
    <div
      role="tablist"
      aria-label={label}
      data-testid={testId}
      className={cn("flex overflow-x-auto", compact ? "gap-0.5" : "gap-5")}
    >
      {tabs.map((tab) => (
        <TapButton
          key={tab.value}
          role="tab"
          aria-selected={tab.value === value}
          data-testid={testId ? `${testId}-${tab.value}` : undefined}
          onTap={() => onChange(tab.value)}
          className={cn(
            "min-h-12 shrink-0 border-b-2 transition",
            compact ? "min-w-11 px-2 text-[0.95rem] font-medium" : "text-lg",
            tab.value === value
              ? "border-fg text-fg"
              : "border-transparent text-fg-subtle hover:text-fg-muted",
          )}
        >
          {tab.label}
        </TapButton>
      ))}
    </div>
  );
}
