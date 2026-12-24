"use client";
/**
 * AUTH-003 guest → account merge choice, and the choice for data another account left on this
 * device. Shown wherever a Google sign-in can start (the Account page and the launcher), so a
 * first sign-in never waits on a prompt the user can't see. Nothing is uploaded or removed until
 * it is answered; replacing data no account has asks once more.
 */
import { useId, useState } from "react";
import { Button } from "@/components/ui";
import { resolveMerge, useCloud } from "@/lib/account/cloud";
import { countRows } from "@/lib/account/localOnly";
import type { MergePlan } from "@/lib/account/merge";
import { signOut } from "@/lib/auth/store";
import { describeRows, tData } from "@/lib/i18n/accountData";
import { ExportFirst } from "./RemoveData";

export function MergePrompt() {
  const plan = useCloud((s) => s.mergePrompt);
  return plan ? <Choice plan={plan} /> : null;
}

function Choice({ plan }: { plan: MergePlan }) {
  const titleId = useId();
  const [confirming, setConfirming] = useState(false);
  const other = plan.otherAccount;
  const chooseCloud = () =>
    countRows(plan.unsaved) > 0 ? setConfirming(true) : resolveMerge("cloudOnly");

  const add = (
    <>
      <Button
        variant={other ? "outline" : "primary"}
        size={other ? "md" : "lg"}
        onClick={() => resolveMerge("merge")}
        data-testid="account-merge-merge"
      >
        {other ? tData("accountData.merge.other.add") : tData("accountData.merge.merge")}
      </Button>
      <p className="text-sm text-fg-muted">
        {other ? tData("accountData.merge.other.addHint") : tData("accountData.merge.mergeHint")}
      </p>
    </>
  );
  const cloud = (
    <>
      <Button
        variant={other ? "primary" : "outline"}
        size={other ? "lg" : "md"}
        onClick={chooseCloud}
        data-testid="account-merge-cloud"
      >
        {other ? tData("accountData.merge.other.mine") : tData("accountData.merge.cloudOnly")}
      </Button>
      <p className="text-sm text-fg-muted">
        {other
          ? tData("accountData.merge.other.mineHint")
          : tData("accountData.merge.cloudOnlyHint")}
      </p>
    </>
  );

  return (
    <section
      aria-labelledby={titleId}
      className="mt-4 flex flex-col gap-3 rounded-xl border border-accent/50 bg-surface p-4"
      data-testid="account-merge"
    >
      {confirming ? (
        <>
          <h2 id={titleId} className="text-xl">
            {tData("accountData.merge.lose.title")}
          </h2>
          <p data-testid="account-merge-lose">
            {tData("accountData.merge.lose.body", { list: describeRows(plan.unsaved) })}
          </p>
          <ExportFirst />
          <div className="flex gap-2">
            <Button variant="ghost" block onClick={() => setConfirming(false)}>
              {tData("accountData.merge.lose.back")}
            </Button>
            <Button
              variant="danger"
              block
              onClick={() => resolveMerge("cloudOnly")}
              data-testid="account-merge-lose-confirm"
            >
              {tData("accountData.merge.lose.confirm")}
            </Button>
          </div>
        </>
      ) : (
        <>
          <h2 id={titleId} className="text-xl">
            {other ? tData("accountData.merge.other.title") : tData("accountData.merge.title")}
          </h2>
          <p className="text-fg-muted">
            {other
              ? tData("accountData.merge.other.body", { list: describeRows(plan.here) })
              : tData("accountData.merge.body", {
                  local: plan.counts.local,
                  remote: plan.counts.remote,
                })}
          </p>
          {other ? (
            <>
              {cloud}
              {add}
              <Button
                variant="ghost"
                onClick={() => void signOut()}
                data-testid="account-merge-cancel"
              >
                {tData("accountData.merge.cancel")}
              </Button>
            </>
          ) : (
            <>
              {add}
              {cloud}
            </>
          )}
        </>
      )}
    </section>
  );
}
