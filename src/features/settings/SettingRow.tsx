"use client";
/**
 * One registry row (SET-015): title and subtitle on the left, its value on the right. Every row is
 * the same height; choices that need more room (pictures, a keypad) open a sheet.
 */
import { ChevronRight, CircleHelp } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Button, IconButton, Keypad, LockBadge, Sheet, Toggle } from "@/components/ui";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/settings";
import { cn } from "@/lib/ui/cn";
// PAY lane (T7.1): a tap on a Pro-locked option opens the paywall instead of applying it.
import { openPaywall } from "@/lib/entitlements/paywall";
import { afterOverlayClose } from "./afterOverlayClose";
import { Select } from "./Select";
import { CardLayoutPreview, ThumbnailPicker, layoutThumbOptions } from "./Thumbnails";
import {
  settingSubtitle,
  settingTitle,
  type ActionId,
  type ChoiceOption,
  type SettingChange,
  type SettingDef,
  type SettingsContext,
  type SettingValue,
  type SubPageId,
} from "./registry";

export interface RowHandlers {
  apply: (change: SettingChange) => void;
  openPresetPicker: () => void;
  openSubPage: (page: SubPageId) => void;
  runAction: (action: ActionId) => void;
}

interface RowProps {
  def: SettingDef;
  ctx: SettingsContext;
  handlers: RowHandlers;
}

const CUSTOM = "custom";

export function SettingRow({ def, ctx, handlers }: RowProps) {
  const [sheet, setSheet] = useState<"help" | "choose" | null>(null);
  const close = () => setSheet(null);
  const title = settingTitle(def, ctx);
  const disabledKey = def.disabledIf?.(ctx) ?? null;
  const disabled = disabledKey !== null;
  const value = def.get?.(ctx);
  const set = (v: SettingValue) => {
    if (disabled || !def.set) return;
    handlers.apply(def.set(ctx, v));
  };
  const c = def.control;
  const testId = `setting-${def.id}`;
  const controlId = `${testId}-control`;
  /** PAY (T7.1): locked options stay tappable and open the paywall instead of applying. */
  const choose = (opts: ChoiceOption[], v: SettingValue) => {
    const opt = opts.find((o) => String(o.value) === String(v));
    if (!opt) return;
    if (opt.locked) openPaywall(opt.lockFeature ?? null);
    else set(opt.value);
  };
  const select = (opts: ChoiceOption[], onChange: (v: string) => void) => (
    <Select
      label={title}
      value={String(value ?? "")}
      options={opts.map((o) => ({
        value: String(o.value),
        label: o.label,
        disabled: o.disabled && !o.locked,
      }))}
      onChange={onChange}
      disabled={disabled}
      testId={controlId}
    />
  );
  const opens = (text?: string) => (
    <span className="flex shrink-0 items-center gap-1 text-fg-muted">
      {text && <span className="max-w-36 truncate">{text}</span>}
      <ChevronRight aria-hidden size={20} />
    </span>
  );

  let control: ReactNode = null;
  /** The whole row is one button / one link. */
  let onTap: (() => void) | null = null;
  let href: string | null = null;
  let locked = false;
  let chooser: ReactNode = null;

  switch (c.kind) {
    case "toggle":
      control = (
        <Toggle
          label={title}
          checked={Boolean(value)}
          onChange={set}
          disabled={disabled}
          testId={controlId}
        />
      );
      break;
    case "select": {
      const opts = c.options(ctx);
      locked = opts.some((o) => o.locked);
      control = select(opts, (v) => choose(opts, v));
      break;
    }
    case "startValue": {
      const values = [...new Set([...(ctx.preset.quickStartValues ?? []), Number(value)])].sort(
        (a, b) => a - b,
      );
      const opts: ChoiceOption[] = [
        ...values.map((v) => ({ value: v, label: String(v) })),
        { value: CUSTOM, label: t("shell.settings.custom") },
      ];
      control = select(opts, (v) => (v === CUSTOM ? setSheet("choose") : set(Number(v))));
      chooser = (
        <Keypad
          mode="set"
          initial={String(value)}
          testId={`${controlId}-keypad`}
          submitLabel={t("common.confirm")}
          onSubmit={(r) => {
            close();
            // A structural change asks to confirm in a sheet of its own.
            if (r.op === "set" && r.value > 0) afterOverlayClose(() => set(r.value));
          }}
        />
      );
      break;
    }
    case "thumbnails": {
      const options = c.options(ctx).map((o) => {
        const spec = o.preview;
        const preview =
          spec.type === "card" ? (
            <CardLayoutPreview kind={spec.kind} />
          ) : (
            (layoutThumbOptions(spec.players).find((x) => x.value === spec.id)?.preview ?? null)
          );
        return { value: String(o.value), label: o.label, preview };
      });
      control = opens(options.find((o) => o.value === String(value))?.label);
      onTap = () => setSheet("choose");
      chooser = (
        <ThumbnailPicker
          label={title}
          value={String(value ?? "")}
          options={options}
          onChange={(v) => {
            set(v);
            close();
          }}
          testId={controlId}
        />
      );
      break;
    }
    case "preset":
      control = opens(ctx.preset.name);
      onTap = handlers.openPresetPicker;
      break;
    case "subpage":
      control = opens();
      onTap = () => handlers.openSubPage(c.page);
      break;
    case "link":
      control = disabled ? null : opens();
      href = disabled ? null : c.href;
      break;
    case "action":
      control = disabled ? null : (
        <Button
          size="sm"
          className="min-h-11"
          onClick={() => handlers.runAction(c.action)}
          data-testid={controlId}
        >
          {t(`shell.settings.action.${c.action}`)}
        </Button>
      );
      break;
  }
  if (disabled) onTap = null;

  const text = (
    <span className="flex min-w-0 flex-1 flex-col text-left">
      <span
        className={cn(
          "flex items-center gap-2 leading-tight",
          disabled ? "text-fg-muted" : "text-fg",
        )}
      >
        {title}
        {locked && <LockBadge />}
        {def.helpKey && !onTap && !href && (
          <IconButton
            label={t("shell.settings.help", { title })}
            onClick={() => setSheet("help")}
            data-testid={`${testId}-help`}
            className="-my-3 -ml-3 shrink-0"
          >
            <CircleHelp aria-hidden size={18} className="text-fg-muted" />
          </IconButton>
        )}
      </span>
      <span className="mt-0.5 text-[0.8125rem] leading-snug text-fg-muted">
        {disabledKey ? t(disabledKey) : settingSubtitle(def, ctx)}
      </span>
    </span>
  );
  const row = "flex min-h-14 min-w-0 flex-1 items-center gap-3 py-1";
  const tappable = cn(row, "rounded-xl hover:bg-surface/60");

  return (
    <div
      data-testid={testId}
      data-disabled={disabled ? "1" : "0"}
      className="flex items-center border-b border-border/50"
    >
      {onTap ? (
        <button
          type="button"
          onClick={onTap}
          className={tappable}
          data-testid={chooser ? `${controlId}-open` : controlId}
        >
          {text}
          {control}
        </button>
      ) : href ? (
        <Link href={href} className={tappable} data-testid={controlId}>
          {text}
          {control}
        </Link>
      ) : (
        <div className={row}>
          {text}
          {control}
        </div>
      )}
      {def.helpKey && (
        <Sheet open={sheet === "help"} onClose={close} title={title} testId="setting-help">
          <p className="text-base leading-relaxed">{t(def.helpKey)}</p>
        </Sheet>
      )}
      {chooser && (
        <Sheet
          open={sheet === "choose"}
          onClose={close}
          title={title}
          testId={`${controlId}-sheet`}
        >
          {chooser}
        </Sheet>
      )}
    </div>
  );
}
