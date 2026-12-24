"use client";
/**
 * Account → Your data → "Restore from a backup": pick a file, see what is in it and what would
 * change, then merge it into this device (src/lib/account/restore.ts, loaded when a file is
 * picked). Works signed out, too.
 */
import { Check, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Button, ListRow, Sheet } from "@/components/ui";
import type { Backup, RestorePlan, RestoreTable } from "@/lib/account/restore";
import { useAuth } from "@/lib/auth/store";
import { FREE_LIMITS } from "@/lib/entitlements/features";
import { useLimit } from "@/lib/entitlements/store";
import { t } from "@/lib/i18n";
import { tData } from "@/lib/i18n/accountData";
import { useSettingsStore } from "@/state/settingsStore";

type State =
  | { kind: "idle"; message?: string; alert?: boolean }
  | { kind: "reading" }
  | { kind: "ready"; backup: Backup; plan: RestorePlan }
  | { kind: "working"; backup: Backup; plan: RestorePlan };

const ORDER: readonly RestoreTable[] = ["records", "profiles", "decks", "setups", "presets"];

const dateText = (at: number) =>
  new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

function change({ added, updated }: { added: number; updated: number }): string {
  const parts = [
    ...(added ? [tData("accountData.restore.new", { count: added })] : []),
    ...(updated ? [tData("accountData.restore.updated", { count: updated })] : []),
  ];
  return parts.join(" · ") || tData("accountData.restore.here");
}

function Summary({ backup, plan }: { backup: Backup; plan: RestorePlan }) {
  const profileLimit = useLimit("profiles");
  const overFree =
    profileLimit === FREE_LIMITS.profiles &&
    (plan.counts.profiles.total > FREE_LIMITS.profiles ||
      plan.counts.setups.total > FREE_LIMITS.savedSetups ||
      plan.counts.presets.total > FREE_LIMITS.customPresets);
  const rows = ORDER.filter((table) => plan.counts[table].total > 0);
  return (
    <>
      {backup.exportedAt !== null && (
        <p className="text-fg-muted">
          {tData("accountData.restore.from", { date: dateText(backup.exportedAt) })}
        </p>
      )}
      <ul className="mt-3 overflow-hidden rounded-2xl bg-surface-2" data-testid="restore-summary">
        {rows.map((table) => {
          const { total, ...counts } = plan.counts[table];
          return (
            <li
              key={table}
              className="flex min-h-12 items-center justify-between gap-3 border-t border-border px-4 first:border-t-0"
              data-testid={`restore-${table}`}
            >
              <span>
                {tData(`accountData.rows.${table}.${total === 1 ? "one" : "other"}`, {
                  count: total,
                })}
              </span>
              <span className={counts.added + counts.updated ? "font-semibold" : "text-fg-muted"}>
                {change(counts)}
              </span>
            </li>
          );
        })}
        {backup.settings.length > 0 && (
          <li
            className="flex min-h-12 items-center justify-between gap-3 border-t border-border px-4 first:border-t-0"
            data-testid="restore-settings"
          >
            <span>{tData("accountData.restore.settings")}</span>
            <span className={plan.settings ? "font-semibold" : "text-fg-muted"}>
              {tData(
                plan.settings ? "accountData.restore.settings.apply" : "accountData.restore.here",
              )}
            </span>
          </li>
        )}
      </ul>
      <div className="mt-3 flex flex-col gap-2 text-sm text-fg-muted">
        <p data-testid="restore-note">
          {tData(plan.changes ? "accountData.restore.rules" : "accountData.restore.nothing")}
        </p>
        {plan.changes && overFree && <p>{tData("accountData.restore.overFree")}</p>}
        {plan.changes && backup.images > 0 && <p>{tData("accountData.restore.images")}</p>}
        {backup.invalid > 0 && (
          <p data-testid="restore-invalid">
            {tData(
              backup.invalid === 1
                ? "accountData.restore.invalid.one"
                : "accountData.restore.invalid.other",
              { count: backup.invalid },
            )}
          </p>
        )}
      </div>
    </>
  );
}

export function RestoreBackup() {
  const file = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<State>({ kind: "idle" });
  const uid = useAuth((s) => (s.user && !s.user.isAnonymous ? s.user.uid : null));

  const read = async (f: File) => {
    setState({ kind: "reading" });
    try {
      const { parseBackup, planRestore } = await import("@/lib/account/restore");
      const parsed = parseBackup(await f.text());
      if (!parsed.ok) {
        const message = tData(`accountData.restore.error.${parsed.error}`);
        return setState({ kind: "idle", message, alert: true });
      }
      const plan = await planRestore(parsed.backup, { uid });
      setState({ kind: "ready", backup: parsed.backup, plan });
    } catch (e) {
      console.warn("[account] backup could not be read", e);
      setState({ kind: "idle", message: tData("accountData.restore.failed"), alert: true });
    }
  };

  const restore = async (backup: Backup, plan: RestorePlan) => {
    setState({ kind: "working", backup, plan });
    try {
      const { restoreBackup } = await import("@/lib/account/restore");
      const done = await restoreBackup(backup, { uid });
      if (done.settings) await useSettingsStore.getState().load();
      setState({ kind: "idle", message: tData("accountData.restore.done") });
    } catch (e) {
      console.warn("[account] restore failed", e);
      setState({ kind: "idle", message: tData("accountData.restore.failed"), alert: true });
    }
  };

  const open = state.kind === "ready" || state.kind === "working";
  const close = () => state.kind === "ready" && setState({ kind: "idle" });
  const message = state.kind === "idle" ? state.message : undefined;

  return (
    <>
      <ListRow
        icon={
          message && !(state.kind === "idle" && state.alert) ? (
            <Check aria-hidden size={22} />
          ) : (
            <Upload aria-hidden size={22} />
          )
        }
        title={tData("accountData.restore")}
        subtitle={
          state.kind === "reading"
            ? tData("accountData.restore.reading")
            : (message ?? tData("accountData.restore.hint"))
        }
        testId="account-restore"
        onClick={() => file.current?.click()}
      />
      <p role="status" className="sr-only" data-testid="account-restore-status">
        {message ?? ""}
      </p>
      <input
        ref={file}
        type="file"
        accept="application/json,.json"
        className="hidden"
        aria-label={tData("accountData.restore")}
        data-testid="account-restore-file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = ""; // the same file can be picked again
          if (f) void read(f);
        }}
      />
      <Sheet
        open={open}
        onClose={close}
        title={tData("accountData.restore")}
        testId="restore-sheet"
      >
        {open && (
          <>
            <Summary backup={state.backup} plan={state.plan} />
            <div className="mt-4 flex gap-3">
              {state.plan.changes && (
                <Button block onClick={close} disabled={state.kind === "working"}>
                  {t("common.cancel")}
                </Button>
              )}
              <Button
                block
                variant="primary"
                disabled={state.kind === "working"}
                onClick={() =>
                  state.plan.changes ? void restore(state.backup, state.plan) : close()
                }
                data-testid="restore-confirm"
              >
                {state.kind === "working"
                  ? tData("accountData.restore.working")
                  : state.plan.changes
                    ? tData("accountData.restore.confirm")
                    : t("common.close")}
              </Button>
            </div>
          </>
        )}
      </Sheet>
    </>
  );
}
