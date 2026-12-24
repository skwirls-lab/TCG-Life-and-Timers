/**
 * Structured log markers. Every log line that should reach the owner carries a stable `alert`
 * field (Cloud Logging: `jsonPayload.alert`); the email alert of DEPLOY.md Part 7 step 10 matches
 * these exact values, so never rename one without changing that step.
 */
export const ALERT = {
  /** A Stripe webhook could not be processed (answered 500; Stripe retries). */
  webhookFailed: "webhook_failed",
  /** Stripe took a payment for Pro, but the account isn't Pro afterwards. */
  paidNotPro: "paid_not_pro",
  /** One customer has two or more live TCGTempo subscriptions (Pro stays on, nothing refunded). */
  doubleSubscription: "double_subscription",
  /** A subscription should be canceled, and the code couldn't do it or isn't sure which one. */
  cancelByHand: "cancel_by_hand",
  /** Someone sent feedback (info; Firestore `feedback/{id}`). */
  feedbackReceived: "feedback_received",
} as const;
export type AlertMarker = (typeof ALERT)[keyof typeof ALERT];

type LogFn = (message: string, data?: Record<string, unknown>) => void;
/** The slice of the firebase-functions logger the logic modules use. */
export interface LogLike {
  info: LogFn;
  warn: LogFn;
  error: LogFn;
}

const nothing: LogFn = () => undefined;
export const silentLog: LogLike = { info: nothing, warn: nothing, error: nothing };
