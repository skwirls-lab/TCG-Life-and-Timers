/**
 * Pricing config (T7.4, PAY-002, Q4). Stripe price ids and display prices come from the
 * deployment's env (.env.production). PLACEHOLDER_PRICES only show in builds without them.
 */

export type PlanId = "monthly" | "yearly" | "lifetime";
export type CheckoutMode = "subscription" | "payment";

export interface Plan {
  id: PlanId;
  /** Stripe price id (`price_…`), or null when not configured. */
  priceId: string | null;
  /** Display price, e.g. "$1.99" (NEXT_PUBLIC_PRICE_DISPLAY_*). */
  display: string;
  mode: CheckoutMode;
}

/** Placeholder display prices (PRD §17 PAY-002). The owner sets the final values. */
export const PLACEHOLDER_PRICES: Record<PlanId, string> = {
  monthly: "$1.99",
  yearly: "$14.99",
  lifetime: "$29.99",
};

export const PLAN_IDS: readonly PlanId[] = ["monthly", "yearly", "lifetime"];

const PRICE_ID_RE = /^price_[A-Za-z0-9]+$/;

/**
 * Client env with literal `process.env.NEXT_PUBLIC_*` reads (Next inlines only those, D-050).
 */
export function pricingEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {
    NEXT_PUBLIC_STRIPE_PRICE_MONTHLY: process.env.NEXT_PUBLIC_STRIPE_PRICE_MONTHLY,
    NEXT_PUBLIC_STRIPE_PRICE_YEARLY: process.env.NEXT_PUBLIC_STRIPE_PRICE_YEARLY,
    NEXT_PUBLIC_STRIPE_PRICE_LIFETIME: process.env.NEXT_PUBLIC_STRIPE_PRICE_LIFETIME,
    NEXT_PUBLIC_PRICE_DISPLAY_MONTHLY: process.env.NEXT_PUBLIC_PRICE_DISPLAY_MONTHLY,
    NEXT_PUBLIC_PRICE_DISPLAY_YEARLY: process.env.NEXT_PUBLIC_PRICE_DISPLAY_YEARLY,
    NEXT_PUBLIC_PRICE_DISPLAY_LIFETIME: process.env.NEXT_PUBLIC_PRICE_DISPLAY_LIFETIME,
  };
  const emulatorTest =
    process.env.NEXT_PUBLIC_TEST_HOOKS === "1" && process.env.NEXT_PUBLIC_USE_EMULATORS === "1";
  return emulatorTest ? withEmulatorTestPrices(env) : env;
}

/** Fake price ids for the emulator e2e build (checkout is simulated there; never in prod). */
export const EMULATOR_TEST_PRICES: Record<PlanId, string> = {
  monthly: "price_e2eMonthly",
  yearly: "price_e2eYearly",
  lifetime: "price_e2eLifetime",
};

export function withEmulatorTestPrices(
  env: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const out = { ...env };
  for (const id of PLAN_IDS) {
    const key = `NEXT_PUBLIC_STRIPE_PRICE_${id.toUpperCase()}`;
    out[key] ||= EMULATOR_TEST_PRICES[id];
  }
  return out;
}

/** A valid Stripe price id, or null for missing / placeholder / malformed values. */
export function parsePriceId(raw: string | undefined): string | null {
  const v = raw?.trim() ?? "";
  return PRICE_ID_RE.test(v) ? v : null;
}

export function readPlans(env: Record<string, string | undefined> = pricingEnv()): Plan[] {
  return PLAN_IDS.map((id) => {
    const key = id.toUpperCase();
    const display = env[`NEXT_PUBLIC_PRICE_DISPLAY_${key}`]?.trim();
    return {
      id,
      priceId: parsePriceId(env[`NEXT_PUBLIC_STRIPE_PRICE_${key}`]),
      display: display || PLACEHOLDER_PRICES[id],
      mode: id === "lifetime" ? "payment" : "subscription",
    };
  });
}

/** Plans that can actually be bought (have a price id). */
export function purchasablePlans(plans: readonly Plan[] = readPlans()): Plan[] {
  return plans.filter((p) => p.priceId !== null);
}

/**
 * Plans to show on the purchase panel: only the ones that can be bought once any price id is
 * configured (e.g. monthly + yearly without a lifetime price), else all as a disabled preview.
 */
export function plansToShow(plans: readonly Plan[] = readPlans()): Plan[] {
  const buyable = purchasablePlans(plans);
  return buyable.length > 0 ? buyable : [...plans];
}

export type SalesStatus = "ready" | "pricesMissing" | "cloudMissing";

/** Can this deployment sell Pro? (cloud config first: checkout needs an account). */
export function salesStatus(
  cloudConfigured: boolean,
  plans: readonly Plan[] = readPlans(),
): SalesStatus {
  if (!cloudConfigured) return "cloudMissing";
  if (purchasablePlans(plans).length === 0) return "pricesMissing";
  return "ready";
}

/** A display price taken apart: "$1.99" → { prefix: "$", value: 1.99, decimals: 2, … }. */
interface Money {
  prefix: string;
  value: number;
  suffix: string;
  decimals: number;
  comma: boolean;
}

function parseMoney(display: string): Money | null {
  const m = /^([^\d]*)(\d+)(?:([.,])(\d{1,2}))?([^\d]*)$/.exec(display.trim());
  if (!m) return null;
  const [, prefix = "", whole = "0", sep, cents = "", suffix = ""] = m;
  const value = Number(`${whole}.${cents || "0"}`);
  return value > 0 ? { prefix, value, suffix, decimals: cents.length, comma: sep === "," } : null;
}

export interface YearlySaving {
  /** Whole percent off twelve monthly payments, rounded down. */
  percent: number;
  /** The yearly price per month, written like the other prices ("$1.67"). */
  perMonth: string;
}

/**
 * What Yearly saves compared to twelve months of Monthly, from the prices on the cards. Null when
 * that can't be said: a plan is missing, the prices aren't comparable, or there is no saving.
 */
export function yearlySaving(plans: readonly Plan[]): YearlySaving | null {
  const money = (id: PlanId) => {
    const plan = plans.find((p) => p.id === id);
    return plan ? parseMoney(plan.display) : null;
  };
  const month = money("monthly");
  const year = money("yearly");
  if (!month || !year || month.prefix !== year.prefix || month.suffix !== year.suffix) return null;
  const percent = Math.floor((1 - year.value / (month.value * 12)) * 100);
  if (percent < 1) return null;
  const amount = (year.value / 12).toFixed(Math.max(year.decimals, month.decimals));
  return {
    percent,
    perMonth: `${year.prefix}${year.comma || month.comma ? amount.replace(".", ",") : amount}${year.suffix}`,
  };
}
