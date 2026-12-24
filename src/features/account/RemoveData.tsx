"use client";
/**
 * "Remove my data from this device" (AUTH-004), for guests and signed-in users: what goes, what
 * the account doesn't have yet (kept unless the user says otherwise), Export first, and progress.
 * The sign-out panel shares the same notes.
 */
import { Download, Eraser } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button, ListRow } from "@/components/ui";
import { removeMyData, unsavedData, useCloud } from "@/lib/account/cloud";
import { downloadExport } from "@/lib/account/export";
import { countRows, type RowIds } from "@/lib/account/localOnly";
import { useAuth } from "@/lib/auth/store";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/account";
import { describeRows, tData } from "@/lib/i18n/accountData";
import { useSyncStatus } from "@/lib/sync/status";

/** Rows only this device has; null while counting. Counted again whenever sync makes progress. */
export function useUnsavedData(active: boolean): RowIds | null {
  const [rows, setRows] = useState<RowIds | null>(null);
  const pending = useSyncStatus((s) => s.pending);
  const synced = useSyncStatus((s) => s.lastSyncedAt);
  const uid = useAuth((s) => s.user?.uid);
  useEffect(() => {
    if (!active) return;
    let current = true;
    unsavedData()
      .then((r) => current && setRows(r))
      .catch(() => current && setRows({}));
    return () => {
      current = false;
    };
  }, [active, pending, synced, uid]);
  return rows;
}

export function CheckRow(props: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  testId: string;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex min-h-12 items-center gap-3 text-lg">
      <input
        id={id}
        type="checkbox"
        className="size-6 shrink-0 accent-accent"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
        data-testid={props.testId}
      />
      {props.label}
    </label>
  );
}

export function ExportFirst() {
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="outline"
        icon={<Download aria-hidden size={20} />}
        onClick={() => {
          downloadExport().then(
            (file) => setMsg(t("account.export.done", { file })),
            () => setMsg(t("account.export.failed")),
          );
        }}
        data-testid="account-export-first"
      >
        {tData("accountData.exportFirst")}
      </Button>
      <p role="status" className="text-sm text-fg-muted">
        {msg ?? tData("accountData.exportFirst.note")}
      </p>
    </div>
  );
}

/** What is removed, and what would be lost for good. */
export function RemovalNotes(props: {
  signedIn: boolean;
  unsaved: RowIds | null;
  keep: boolean;
  onKeep: (keep: boolean) => void;
}) {
  const { signedIn, unsaved, keep } = props;
  const list = unsaved ? describeRows(unsaved) : "";
  return (
    <>
      <div className="text-sm text-fg-muted">
        <p>{tData("accountData.what.title")}</p>
        <ul className="ml-5 list-disc">
          <li>{tData("accountData.what.people")}</li>
          <li>{tData("accountData.what.types")}</li>
          <li>{tData("accountData.what.history")}</li>
          <li>{tData("accountData.what.settings")}</li>
        </ul>
        <p>{tData("accountData.what.game")}</p>
      </div>
      {signedIn ? (
        <>
          <p className="text-sm text-fg-muted">{tData("accountData.synced")}</p>
          {unsaved === null && (
            <p className="text-sm text-fg-muted">{tData("accountData.checking")}</p>
          )}
          {list && (
            <div
              className="flex flex-col gap-1 rounded-xl border border-warning/50 p-3"
              data-testid="account-unsaved"
            >
              <p>{tData("accountData.unsaved", { list })}</p>
              <CheckRow
                checked={keep}
                onChange={props.onKeep}
                label={tData("accountData.keep")}
                testId="account-unsaved-keep"
              />
              {!keep && <p className="text-sm text-warning">{tData("accountData.unsaved.lost")}</p>}
            </div>
          )}
        </>
      ) : (
        <div className="rounded-xl border border-warning/50 p-3" data-testid="account-remove-guest">
          {list && <p>{tData("accountData.remove.guestList", { list })}</p>}
          <p className="text-warning">{tData("accountData.remove.guest")}</p>
        </div>
      )}
    </>
  );
}

const PROGRESS = {
  working: "accountData.remove.working",
  done: "accountData.remove.done",
  failed: "accountData.remove.failed",
} as const;

/** The "Your data" row; `startOpen` for the link in Settings. */
export function RemoveData({ startOpen }: { startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [keep, setKeep] = useState(true);
  const removal = useCloud((s) => s.removal);
  const user = useAuth((s) => s.user);
  const signedIn = !!user && !user.isAnonymous;
  const unsaved = useUnsavedData(open && removal !== "working");
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) panel.current?.focus();
  }, [open]);
  // The result is shown once: leaving the page forgets it.
  useEffect(
    () => () => {
      if (useCloud.getState().removal === "done") useCloud.setState({ removal: "idle" });
    },
    [],
  );
  if (!open || removal === "working") {
    const progress = removal === "idle" ? null : tData(PROGRESS[removal]);
    return (
      <>
        <ListRow
          icon={<Eraser aria-hidden size={22} />}
          title={tData("accountData.remove.title")}
          subtitle={progress ?? tData("accountData.remove.hint")}
          testId="account-remove-data"
          onClick={removal === "working" ? undefined : () => setOpen(true)}
        />
        <p role="status" className="sr-only">
          {progress}
        </p>
      </>
    );
  }
  return (
    <div
      ref={panel}
      tabIndex={-1}
      role="group"
      aria-label={tData("accountData.remove.title")}
      className="my-2 flex flex-col gap-3 rounded-xl border border-danger/40 p-4 outline-none"
      data-testid="account-remove-panel"
    >
      <h3 className="text-lg">{tData("accountData.remove.title")}</h3>
      <RemovalNotes signedIn={signedIn} unsaved={unsaved} keep={keep} onKeep={setKeep} />
      {signedIn && <p className="text-sm text-fg-muted">{tData("accountData.remove.signsOut")}</p>}
      {(!signedIn || (unsaved !== null && countRows(unsaved) > 0)) && <ExportFirst />}
      <div className="flex gap-2">
        <Button variant="ghost" block onClick={() => setOpen(false)}>
          {t("common.cancel")}
        </Button>
        <Button
          variant="danger"
          block
          disabled={unsaved === null}
          onClick={() => {
            setOpen(false);
            // The result is shown from the store (`removal`).
            removeMyData(keep ? "unsaved" : "nothing").catch(() => {});
          }}
          data-testid="account-remove-confirm"
        >
          {tData("accountData.remove.confirm")}
        </Button>
      </div>
    </div>
  );
}
