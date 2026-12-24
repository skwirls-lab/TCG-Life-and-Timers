"use client";
/** Starting <primary> chips + Custom keypad (GAME-013, §13.1-A "Starting life"). */
import { useState } from "react";
import { Button, ChipRow, Keypad, Sheet } from "@/components/ui";
import { afterOverlayClose } from "@/features/settings/afterOverlayClose";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/setup";

interface Props {
  /** A heading above the chips, with Custom beside it; without one Custom follows the chips. */
  title?: string;
  label: string;
  values: number[];
  value: number;
  onChange: (v: number) => void;
  testId: string;
}

export function StartValuePicker({ title, label, values, value, onChange, testId }: Props) {
  const [custom, setCustom] = useState(false);
  const chips = values.includes(value) ? values : [...values, value];
  const other = (
    <Button
      variant="ghost"
      className={title ? "-my-1 -mr-2 px-3 text-accent" : undefined}
      onClick={() => setCustom(true)}
      data-testid={`${testId}-custom`}
    >
      {t("shell.start.custom")}
    </Button>
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      {title && (
        <div className="flex w-full items-center justify-between">
          <h3 className="text-lg">{title}</h3>
          {other}
        </div>
      )}
      <ChipRow
        label={label}
        options={chips.map((v) => ({ value: v, label: String(v) }))}
        value={value}
        onChange={onChange}
        testId={testId}
      />
      {!title && other}
      <Sheet
        open={custom}
        onClose={() => setCustom(false)}
        title={label}
        testId={`${testId}-sheet`}
      >
        <Keypad
          mode="set"
          initial={String(value)}
          testId={`${testId}-keypad`}
          submitLabel={t("common.confirm")}
          onSubmit={(r) => {
            setCustom(false);
            if (r.op === "set" && r.value > 0) afterOverlayClose(() => onChange(r.value));
          }}
        />
      </Sheet>
    </div>
  );
}
