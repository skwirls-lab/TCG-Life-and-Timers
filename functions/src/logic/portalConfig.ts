/**
 * The TCGTempo-only customer portal ("Manage subscription"). The Stripe account is shared with
 * the company's other products and its default portal settings apply to all of them, so the app
 * uses its own configuration: created through the API on first use, tagged `metadata.app =
 * tcgtempo`, found again by that tag, and remembered per function instance. Configurations
 * without our tag are never changed. When anything here fails (e.g. a missing permission), the
 * portal still opens with the account's default configuration.
 */
import { createHash } from "node:crypto";
import type { LogLike } from "./alerts";
import { APP_TAG, isStripeId, stripeErrorText, type StripePort } from "./stripe";

/** Raise when the features in stripe.ts portalConfigParams change: the live one is updated. */
const PORTAL_CONFIG_VERSION = 1;
const FOUND_TTL_MS = 60 * 60 * 1000;
/** After a failure, don't ask Stripe again on every click. */
const FAILED_TTL_MS = 10 * 60 * 1000;

const cache = new Map<string, { until: number; id: string | null }>();

/** For tests, and when Stripe refuses the remembered configuration. */
export function forgetPortalConfiguration(): void {
  cache.clear();
}

export interface PortalConfigDeps {
  stripe: StripePort;
  now: () => number;
  log: LogLike;
  config: { priceIds: ReadonlySet<string>; baseUrl: string };
}

/** The id to open the portal with, or null for the account's default. Never throws. */
export async function portalConfiguration(deps: PortalConfigDeps): Promise<string | null> {
  const prices = [...deps.config.priceIds].sort();
  const signature = createHash("sha256")
    .update(JSON.stringify([PORTAL_CONFIG_VERSION, prices, deps.config.baseUrl]))
    .digest("hex")
    .slice(0, 16);
  const hit = cache.get(signature);
  if (hit && deps.now() < hit.until) return hit.id;
  let id: string | null = null;
  try {
    id = await findOrCreate(deps, prices, signature);
  } catch (err) {
    deps.log.warn("TCGTempo portal configuration unavailable; using the account's default", {
      error: stripeErrorText(err),
    });
  }
  cache.set(signature, { until: deps.now() + (id ? FOUND_TTL_MS : FAILED_TTL_MS), id });
  return id;
}

async function findOrCreate(
  { stripe, config, log }: PortalConfigDeps,
  prices: string[],
  signature: string,
): Promise<string | null> {
  const ours = (await stripe.listPortalConfigurations()).filter(
    (c) => c.metadata.app === APP_TAG && isStripeId(c.id, "bpc"),
  );
  const current = ours.find((c) => c.metadata.signature === signature);
  if (current) return current.id;

  const byProduct = new Map<string, string[]>();
  for (const id of prices) {
    const p = await stripe.retrievePrice(id);
    if (!p?.active || !p.recurring || !p.product) continue;
    byProduct.set(p.product, [...(byProduct.get(p.product) ?? []), id]);
  }
  if (byProduct.size === 0) {
    log.warn("No active recurring price in STRIPE_PRICE_IDS; using the default portal");
    return null;
  }
  const base = new URL(config.baseUrl).origin;
  const spec = {
    products: [...byProduct].map(([product, ids]) => ({ product, prices: ids })),
    privacyUrl: `${base}/privacy`,
    termsUrl: `${base}/terms`,
    metadata: { app: APP_TAG, signature },
  };
  const old = ours[0];
  if (old) {
    try {
      await stripe.updatePortalConfiguration(old.id, spec);
      log.info("Updated the TCGTempo portal configuration", { configuration: old.id });
    } catch (err) {
      log.warn("Couldn't update the TCGTempo portal configuration; using it as it is", {
        configuration: old.id,
        error: stripeErrorText(err),
      });
    }
    return old.id;
  }
  // The key makes two instances that get here together share one configuration.
  const created = await stripe.createPortalConfiguration(spec, `tcgtempo-portal-${signature}`);
  log.info("Created the TCGTempo portal configuration", { configuration: created.id });
  return created.id;
}
