// Pro entry points: copy by policy, the "You're Pro" state, and the launcher card snooze.
// @req PAY-002 @req PAY-004
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuth } from "@/lib/auth/store";
import { useProDetails, type ProDetails } from "@/lib/entitlements/details";
import { useEntitlements } from "@/lib/entitlements/store";
import { AccountProSection } from "./AccountProSection";
import {
  LauncherProBadge,
  LauncherProCard,
  PRO_CARD_DISMISS_KEY,
  PRO_CARD_SNOOZE_MS,
  cardSnoozed,
} from "./LauncherPro";
import { ProState } from "./ProState";
import { PurchasePanel } from "./PurchasePanel";
import { SettingsProCard } from "./SettingsProCard";
import { planName, renewalLine } from "./useProStatus";

const openPortal = vi.fn(async () => ({ status: "noCustomer" as const }));
vi.mock("@/lib/entitlements/checkout", () => ({ openPortal: () => openPortal() }));

const monthly: ProDetails = {
  plan: "monthly",
  currentPeriodEnd: Date.UTC(2027, 0, 15, 12),
  cancelAtPeriodEnd: false,
  source: "subscription",
};

function setPro(pro: boolean, details: ProDetails | null = null, policy = "ALL_FREE" as const) {
  act(() => {
    useEntitlements.setState({ pro, policy });
    useProDetails.setState({ details, known: true, paymentFailed: details?.status === "past_due" });
  });
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useEntitlements.setState({ pro: false, policy: "ALL_FREE" });
  useProDetails.setState({ details: null, known: false, paymentFailed: false });
  useAuth.setState({ user: null });
});

describe("plan and renewal text", () => {
  it("names the plan; an older doc reads as Pro", () => {
    expect(planName(monthly)).toBe("Monthly");
    expect(planName({ ...monthly, plan: "manual" })).toBe("Gift");
    expect(planName(null)).toBe("Pro");
  });
  it("renews, cancels, never expires, or nothing when no date is known", () => {
    expect(renewalLine(monthly)).toMatch(/^Renews on Jan 15, 2027$/);
    expect(renewalLine({ ...monthly, cancelAtPeriodEnd: true })).toMatch(/^Cancels on /);
    expect(renewalLine({ ...monthly, plan: "lifetime", currentPeriodEnd: null })).toBe(
      "Never expires",
    );
    expect(renewalLine({ ...monthly, plan: "manual" })).toMatch(/Nothing is billed/);
    expect(renewalLine({ ...monthly, currentPeriodEnd: null })).toBeNull();
    expect(renewalLine(null)).toBeNull();
    // A failed payment: Pro lasts 3 more days than the time that was paid for.
    expect(renewalLine({ ...monthly, status: "past_due" })).toBe(
      "Payment failed. Pro ends on Jan 18, 2027",
    );
    expect(renewalLine({ ...monthly, status: "active" })).toMatch(/^Renews on /);
  });
});

describe("launcher card", () => {
  it("snoozes for 14 days only", () => {
    const now = 10 * PRO_CARD_SNOOZE_MS;
    expect(cardSnoozed(null, now)).toBe(false);
    expect(cardSnoozed("junk", now)).toBe(false);
    expect(cardSnoozed(String(now - 1000), now)).toBe(true);
    expect(cardSnoozed(String(now - PRO_CARD_SNOOZE_MS), now)).toBe(false);
    expect(cardSnoozed(String(now + 5000), now)).toBe(false); // clock went backwards
  });

  it("support copy while everything is free; Upgrade to Pro when the paywall is on; dismiss persists", () => {
    setPro(false);
    render(<LauncherProCard />);
    act(() => vi.advanceTimersToNextFrame());
    const card = screen.getByTestId("launcher-pro-card");
    expect(card.textContent).toContain("Support TCGTempo");
    expect(card.textContent).not.toMatch(/unlock|locked/i);
    act(() => useEntitlements.setState({ policy: "TIERED" }));
    expect(card.textContent).toContain("Upgrade to Pro");
    fireEvent.click(screen.getByTestId("launcher-pro-dismiss"));
    expect(screen.queryByTestId("launcher-pro-card")).toBeNull();
    expect(Number(localStorage.getItem(PRO_CARD_DISMISS_KEY))).toBeGreaterThan(0);
  });

  it("waits for sync, and Pro users get the badge instead", () => {
    act(() => useProDetails.setState({ known: false }));
    render(
      <>
        <LauncherProCard />
        <LauncherProBadge />
      </>,
    );
    act(() => vi.advanceTimersToNextFrame());
    // isCloudConfigured() is false in unit tests, so the card doesn't wait here
    expect(screen.queryByTestId("launcher-pro-card")).not.toBeNull();
    setPro(true, monthly);
    expect(screen.queryByTestId("launcher-pro-card")).toBeNull();
    expect(screen.getByTestId("launcher-pro-badge").getAttribute("href")).toBe("/pro");
  });
});

describe("Settings card, Account section and You're Pro", () => {
  it("Settings: support, then Upgrade for free users, plan + Manage for Pro", async () => {
    setPro(false);
    render(<SettingsProCard />);
    expect(screen.getByTestId("settings-pro-card").textContent).toContain("Pro supports the app");
    act(() => useEntitlements.setState({ policy: "TIERED" }));
    expect(screen.getByTestId("settings-pro-card").textContent).toContain("Upgrade");
    setPro(true, monthly);
    expect(screen.getByTestId("settings-pro-status").textContent).toBe("Pro · Monthly");
    // Manage waits for the signed-in account
    expect(screen.getByTestId("settings-pro-manage").hasAttribute("disabled")).toBe(true);
    act(() =>
      useAuth.setState({
        user: { uid: "g", email: "g@x", displayName: null, photoURL: null, isAnonymous: false },
      }),
    );
    expect(screen.getByTestId("settings-pro-renewal").textContent).toContain("Renews on");
    await act(async () => fireEvent.click(screen.getByTestId("settings-pro-manage")));
    expect(openPortal).toHaveBeenCalled();
    expect(screen.getByTestId("settings-pro-manage-error").textContent).toContain(
      "no subscription",
    );
    setPro(true, null);
    expect(screen.getByTestId("settings-pro-status").textContent).toBe("Pro · Manage subscription");
  });

  it("Account: plan and renewal, or Support / Upgrade", () => {
    setPro(false);
    render(<AccountProSection />);
    expect(screen.getByTestId("account-pro-upgrade").textContent).toContain("Support TCGTempo");
    act(() => useEntitlements.setState({ policy: "TIERED" }));
    expect(screen.getByTestId("account-pro-upgrade").textContent).toContain("Upgrade to Pro");
    setPro(true, { ...monthly, plan: "yearly", cancelAtPeriodEnd: true });
    expect(screen.getByTestId("account-pro-plan").textContent).toBe("Pro · Yearly");
    expect(screen.getByTestId("account-pro-renewal").textContent).toMatch(/^Cancels on /);
    expect(screen.getByTestId("account-pro-manage")).toBeTruthy();
    setPro(true, { ...monthly, plan: "lifetime", currentPeriodEnd: null, source: "lifetime" });
    expect(screen.queryByTestId("account-pro-manage")).toBeNull();
  });

  // @req PAY-003
  it("a failed payment: what to do, by when, and one Manage subscription button", async () => {
    useAuth.setState({ user: { uid: "u", isAnonymous: false } as never });
    setPro(true, { ...monthly, status: "past_due" });
    const { unmount } = render(<PurchasePanel testId="pro" />);
    const box = screen.getByTestId("pro-payment-failed");
    expect(box.textContent).toContain("Your last payment failed");
    expect(box.textContent).toContain("Update your card to keep Pro after Jan 18, 2027.");
    expect(screen.queryByTestId("pro-pro-renewal")).toBeNull(); // no "Renews on" a past date
    expect(screen.queryByTestId("pro-manage")).toBeNull();
    fireEvent.click(screen.getByTestId("pro-payment-manage"));
    await vi.waitFor(() => expect(openPortal).toHaveBeenCalled()); // loaded on demand
    unmount();

    // The grace is over: the note stays, above the plans.
    setPro(false);
    act(() => useProDetails.setState({ paymentFailed: true }));
    render(<PurchasePanel testId="pro" />);
    expect(screen.getByTestId("pro-payment-failed").textContent).toContain("get Pro back");
    expect(screen.getByTestId("pro-plan-monthly")).toBeTruthy();
    render(<SettingsProCard />);
    expect(screen.getByTestId("settings-pro-status").textContent).toContain("payment failed");
    render(<AccountProSection />);
    expect(screen.getByTestId("account-pro-plan").textContent).toContain("payment failed");
  });

  it("You're Pro: plan, renewal, the included list; Manage only for subscriptions", () => {
    setPro(true, { ...monthly, cancelAtPeriodEnd: true });
    render(<ProState testId="pro" />);
    expect(screen.getByTestId("pro-pro-state").textContent).toContain("You're Pro");
    expect(screen.getByTestId("pro-pro-plan").textContent).toBe("Monthly");
    expect(screen.getByTestId("pro-pro-renewal").getAttribute("data-cancels")).toBe("1");
    expect(screen.getByTestId("pro-manage")).toBeTruthy();
    expect(screen.getByTestId("pro-pro-included").querySelectorAll("li").length).toBeGreaterThan(5);
    setPro(true, { ...monthly, plan: "manual", currentPeriodEnd: null, source: "manual" });
    expect(screen.queryByTestId("pro-manage")).toBeNull();
    expect(screen.getByTestId("pro-pro-plan").textContent).toBe("Gift");
  });

  // Owner review 4.10
  it("the offer: prices first, then five benefits; the comparison opens on demand", () => {
    setPro(false);
    const { container } = render(<PurchasePanel testId="pro" feature="historyFull" />);
    const at = (id: string) => [...container.querySelectorAll("*")].indexOf(screen.getByTestId(id));
    expect(at("pro-plan-monthly")).toBeLessThan(at("pro-benefits"));
    expect(screen.getByTestId("pro-benefits").querySelectorAll("li")).toHaveLength(5);
    expect(screen.getByTestId("pro-benefit-history").getAttribute("data-highlight")).toBe("1");
    // Computed from the two prices ($1.99 and $14.99 without deployment config).
    expect(screen.getByTestId("pro-saving").textContent).toBe("Save 37%");
    expect(screen.getByTestId("pro-plan-yearly").textContent).toContain("about $1.25 a month");
    expect(screen.queryByTestId("paywall-table")).toBeNull();
    fireEvent.click(screen.getByTestId("pro-compare"));
    expect(screen.getByTestId("paywall-table")).toBeTruthy();
    expect(screen.getByTestId("pro-compare").getAttribute("aria-expanded")).toBe("true");
  });

  it("no buy button for a Pro account, nor before it's known whether it is one", () => {
    vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "1"); // a deployment with accounts
    try {
      act(() => useProDetails.setState({ known: false }));
      render(<PurchasePanel testId="pro" />);
      expect(screen.getByTestId("pro-checking")).toBeTruthy();
      expect(screen.queryByTestId("pro-buy-monthly")).toBeNull();
      setPro(true, monthly);
      expect(screen.getByTestId("pro-pro-state")).toBeTruthy();
      expect(screen.queryByTestId("pro-buy-monthly")).toBeNull();
      setPro(false);
      expect(screen.getByTestId("pro-buy-monthly")).toBeTruthy();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
