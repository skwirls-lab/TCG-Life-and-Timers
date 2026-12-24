"use client";
/**
 * /account (PRD §13.1-G): sign in with Google (optional), sync status, sign out with "Remove my
 * data from this device", export, delete account, feedback link, and the Pro status (plan,
 * renewal, Manage subscription / Upgrade). Works without cloud config.
 */
import {
  ChevronRight,
  CloudOff,
  Download,
  LogIn,
  LogOut,
  MessageSquare,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { Button, ListRow, PageShell, SectionHeader } from "@/components/ui";
import { startCloud, deleteMyAccount } from "@/lib/account/cloud";
import { downloadExport } from "@/lib/account/export";
import { useEntitlements } from "@/lib/entitlements/store";
import { signInWithGoogle, signOut, useAuth } from "@/lib/auth/store";
import { isCloudConfigured } from "@/lib/firebase/config";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/account";
import { tData } from "@/lib/i18n/accountData";
import { describeSyncStatus, useSyncStatus } from "@/lib/sync/status";
import { AccountProSection } from "@/features/paywall/AccountProSection";
import { RestorePurchases } from "@/features/paywall/RestorePurchases";
import { MergePrompt } from "./MergePrompt";
import { CheckRow, RemovalNotes, RemoveData, useUnsavedData } from "./RemoveData";
import { RestoreBackup } from "./RestoreBackup";

/** Settings links straight to an action: /account#remove-data, /account#delete-account. */
type Target = "remove-data" | "delete-account" | null;
function useTarget(): Target {
  const [target, setTarget] = useState<Target>(null);
  useEffect(() => {
    // After mount: the static page is rendered without a hash.
    const id = requestAnimationFrame(() => {
      const hash = window.location.hash.slice(1);
      if (hash === "remove-data" || hash === "delete-account") setTarget(hash);
    });
    return () => cancelAnimationFrame(id);
  }, []);
  return target;
}

export function AccountScreen() {
  const configured = isCloudConfigured();
  const { status, user, error, initialized } = useAuth();
  const target = useTarget();
  useEffect(() => {
    void startCloud();
  }, []);
  const google = user && !user.isAnonymous ? user : null;

  return (
    <PageShell title={t("account.title")} testId="account-page" backHref="/">
      <SectionHeader title={t("account.section.account")} />
      {!configured ? (
        <p
          className="flex items-start gap-3 rounded-xl bg-surface p-4 text-fg-muted"
          data-testid="account-unconfigured"
        >
          <CloudOff aria-hidden className="mt-0.5 shrink-0" size={22} />
          <span>{t("account.unconfigured")}</span>
        </p>
      ) : google ? (
        <SignedIn
          key={target}
          email={google.email}
          displayName={google.displayName}
          deleting={target === "delete-account"}
        />
      ) : (
        <SignedOut busy={status === "signingIn" || !initialized} anonymous={!!user} />
      )}
      {error && configured && (
        <p role="alert" className="mt-2 text-danger" data-testid="account-error">
          {t("account.error", { code: error })}
        </p>
      )}
      <MergePrompt />
      <AccountProSection />
      <DataSection guest={!google} target={target} />
      <SectionHeader title={t("account.section.support")} />
      <Link
        href="/feedback"
        className="flex min-h-16 items-center gap-3 rounded-xl py-2 hover:bg-surface/60"
        data-testid="account-feedback-link"
      >
        <span className="flex size-8 items-center justify-center text-fg-muted">
          <MessageSquare aria-hidden size={22} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-lg leading-tight">{t("account.feedbackLink")}</span>
          <span className="text-sm text-fg-muted">{t("account.feedbackLinkHint")}</span>
        </span>
        <ChevronRight aria-hidden className="text-fg-muted" />
      </Link>
    </PageShell>
  );
}

function SignedOut({ busy, anonymous }: { busy: boolean; anonymous: boolean }) {
  return (
    <div className="flex flex-col gap-3 py-2" data-testid="account-signed-out">
      <p className="text-fg-muted">{t("account.signInExplain")}</p>
      {anonymous && <p className="text-fg-muted">{t("account.guestNote")}</p>}
      <Button
        variant="primary"
        size="lg"
        icon={<LogIn aria-hidden size={22} />}
        disabled={busy}
        onClick={() => void signInWithGoogle()}
        data-testid="account-signin"
      >
        {busy ? t("account.signingIn") : t("account.signIn")}
      </Button>
    </div>
  );
}

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(h);
  }, [intervalMs]);
  return now;
}

function SyncLine() {
  const s = useSyncStatus();
  const now = useNow(30_000);
  const line = describeSyncStatus(s, now);
  const text =
    line.key === "account.sync.synced"
      ? t(line.key, { minutes: line.minutes })
      : line.key === "account.sync.error"
        ? t(line.key, { error: line.error })
        : t(line.key);
  return (
    <ListRow
      title={t("account.sync.title")}
      subtitle={text}
      testId="account-sync-status"
      className={s.state === "error" ? "text-danger" : undefined}
    />
  );
}

function SignedIn({
  email,
  displayName,
  deleting,
}: {
  email: string | null;
  displayName: string | null;
  deleting: boolean;
}) {
  const initial = (displayName || email || "?").trim().charAt(0).toUpperCase();
  const [confirming, setConfirming] = useState(false);
  const [removeData, setRemoveData] = useState(false);
  const [busy, setBusy] = useState(false);
  const [keep, setKeep] = useState(true);
  const unsaved = useUnsavedData(confirming && removeData);
  return (
    <div className="flex flex-col gap-1" data-testid="account-signed-in">
      <div className="flex min-h-16 items-center gap-3 py-2">
        <span
          aria-hidden
          className="flex size-12 shrink-0 items-center justify-center rounded-full bg-accent text-xl font-semibold text-accent-fg"
        >
          {initial}
        </span>
        <span className="flex min-w-0 flex-col">
          {displayName && <span className="truncate text-lg">{displayName}</span>}
          <span className="truncate text-fg-muted" data-testid="account-email">
            {email ? t("account.signedInAs", { email }) : t("account.noEmail")}
          </span>
        </span>
      </div>
      <SyncLine />
      <RestorePurchases testId="account-restore-purchases" />
      {!confirming ? (
        <Button
          variant="outline"
          icon={<LogOut aria-hidden size={20} />}
          onClick={() => setConfirming(true)}
          data-testid="account-signout"
        >
          {tData("accountData.signOut")}
        </Button>
      ) : (
        <div
          className="flex flex-col gap-3 rounded-xl bg-surface p-4"
          data-testid="account-signout-panel"
        >
          <CheckRow
            checked={removeData}
            onChange={setRemoveData}
            label={tData("accountData.signOut.removeData")}
            testId="account-signout-remove"
          />
          {removeData && <RemovalNotes signedIn unsaved={unsaved} keep={keep} onKeep={setKeep} />}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setConfirming(false)} block>
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              block
              disabled={busy || (removeData && unsaved === null)}
              onClick={() => {
                setBusy(true);
                signOut({ removeLocalData: removeData, keep: keep ? "unsaved" : "nothing" })
                  .catch((err: unknown) => console.warn("[account] sign-out failed", err))
                  .finally(() => {
                    setBusy(false);
                    setConfirming(false);
                    setRemoveData(false);
                  });
              }}
              data-testid="account-signout-confirm"
            >
              {tData("accountData.signOut.confirm")}
            </Button>
          </div>
        </div>
      )}
      <DeleteAccount startOpen={deleting} />
    </div>
  );
}

/** B-3: a Pro user is told deletion cancels the subscription, with a link to the portal. */
export function SubscriptionWarning() {
  const pro = useEntitlements((s) => s.pro);
  if (!pro) return null;
  return (
    <div
      role="note"
      className="flex flex-col gap-2 rounded-xl border border-warning/50 p-3"
      data-testid="account-delete-subscription"
    >
      <p className="text-sm">{tData("accountData.delete.subscription")}</p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          void import("@/lib/entitlements/checkout").then((m) => m.openPortal());
        }}
        data-testid="account-delete-manage"
      >
        {tData("accountData.delete.manage")}
      </Button>
    </div>
  );
}

function DeleteAccount({ startOpen }: { startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [keepHistory, setKeepHistory] = useState(true);
  const [typed, setTyped] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null,
  });
  const inputId = useId();
  const word = tData("accountData.delete.word");
  return (
    <div className="mt-4">
      {!open ? (
        <Button
          variant="danger"
          icon={<Trash2 aria-hidden size={20} />}
          onClick={() => setOpen(true)}
          data-testid="account-delete"
          block
        >
          {tData("accountData.delete")}
        </Button>
      ) : (
        <div
          className="flex flex-col gap-3 rounded-xl border border-danger/40 p-4"
          data-testid="account-delete-panel"
        >
          <p className="text-fg">
            {tData("accountData.delete.hint")} {tData("accountData.delete.device")}
          </p>
          <CheckRow
            checked={keepHistory}
            onChange={setKeepHistory}
            label={tData("accountData.delete.keepHistory")}
            testId="account-delete-keep-history"
          />
          <SubscriptionWarning />
          <label htmlFor={inputId} className="text-sm text-fg-muted">
            {tData("accountData.delete.typeToConfirm")}
          </label>
          <input
            id={inputId}
            value={typed}
            autoComplete="off"
            autoCapitalize="characters"
            onChange={(e) => setTyped(e.target.value)}
            className="min-h-12 rounded-xl border border-border bg-bg px-3 text-lg outline-none focus:border-danger"
            data-testid="account-delete-input"
          />
          {state.error && (
            <p role="alert" className="text-danger">
              {tData("accountData.delete.failed", { error: state.error })}
            </p>
          )}
          <div className="flex gap-2">
            <Button variant="ghost" block onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="danger"
              block
              disabled={typed.trim() !== word || state.busy}
              onClick={() => {
                setState({ busy: true, error: null });
                deleteMyAccount({ keepHistory }).then(
                  () => setState({ busy: false, error: null }),
                  (err: unknown) =>
                    setState({
                      busy: false,
                      error: err instanceof Error ? err.message : String(err),
                    }),
                );
              }}
              data-testid="account-delete-confirm"
            >
              {state.busy
                ? tData("accountData.delete.working")
                : tData("accountData.delete.confirm")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function DataSection({ guest, target }: { guest: boolean; target: Target }) {
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      {/* /account#backup: Settings → Backup */}
      <div id="backup" className="scroll-mt-14">
        <SectionHeader title={t("account.section.data")} />
      </div>
      <ListRow
        icon={<Download aria-hidden size={22} />}
        title={t("account.export")}
        subtitle={msg ?? t("account.export.hint")}
        testId="account-export"
        onClick={() => {
          downloadExport().then(
            (file) => setMsg(t("account.export.done", { file })),
            () => setMsg(t("account.export.failed")),
          );
        }}
      />
      <RestoreBackup />
      <RemoveData key={target} startOpen={target === "remove-data"} />
      {guest && (
        <ListRow
          icon={<Trash2 aria-hidden size={22} />}
          title={tData("accountData.delete")}
          subtitle={tData("accountData.delete.guest")}
          testId="account-delete-guest"
        />
      )}
    </>
  );
}
