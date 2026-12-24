/**
 * App Check (T4.6, SEC-007).
 * - `NEXT_PUBLIC_APPCHECK_SITE_KEY` set: reCAPTCHA Enterprise provider. `getFirebaseApp`
 *   (./client.ts) activates it before any Firebase service exists, so every request carries a
 *   token, whichever page made the first one.
 * - Emulators: the debug token is enabled (the emulators don't enforce App Check); the provider
 *   is only initialised when a site key is also set, so e2e never loads reCAPTCHA.
 * - Otherwise: no-op. This is the case today: `.env.production` has no site key yet.
 * The app works either way. Enforcement is separate and off: the owner turns it on in the Firebase
 * console, and for the functions with ENFORCE_APP_CHECK in functions/.env (DEPLOY.md Part 2).
 */
import type { FirebaseApp } from "firebase/app";
import { emulatorsEnabled } from "./config";
import { getFirebaseApp } from "./client";

export type AppCheckMode = "recaptcha" | "debug" | "none";

export interface AppCheckEnv {
  siteKey?: string;
  debugToken?: string;
  emulators: boolean;
}

export function readAppCheckEnv(): AppCheckEnv {
  return {
    siteKey: process.env.NEXT_PUBLIC_APPCHECK_SITE_KEY || undefined,
    debugToken: process.env.NEXT_PUBLIC_APPCHECK_DEBUG_TOKEN || undefined,
    emulators: emulatorsEnabled(),
  };
}

export function appCheckMode(env: AppCheckEnv): AppCheckMode {
  if (env.emulators) return "debug";
  return env.siteKey && env.siteKey !== "REPLACE_ME" ? "recaptcha" : "none";
}

export interface AppCheckFactories {
  getApp: () => Promise<FirebaseApp | null>;
  load: () => Promise<
    Pick<typeof import("firebase/app-check"), "initializeAppCheck" | "ReCaptchaEnterpriseProvider">
  >;
  /** Where the SDK looks for `FIREBASE_APPCHECK_DEBUG_TOKEN`. */
  global: { FIREBASE_APPCHECK_DEBUG_TOKEN?: string | boolean };
}

const defaultFactories = (): AppCheckFactories => ({
  getApp: getFirebaseApp,
  load: () => import("firebase/app-check"),
  global: globalThis as AppCheckFactories["global"],
});

let activation: Promise<AppCheckMode> | null = null;

/** Activate App Check on `app`, once. Resolves with the mode that was applied. */
export function activateAppCheck(
  app: FirebaseApp,
  env: AppCheckEnv = readAppCheckEnv(),
  factories: Pick<AppCheckFactories, "load" | "global"> = defaultFactories(),
): Promise<AppCheckMode> {
  activation ??= (async () => {
    const mode = appCheckMode(env);
    if (mode === "none") return mode;
    if (mode === "debug") factories.global.FIREBASE_APPCHECK_DEBUG_TOKEN = env.debugToken ?? true;
    if (!env.siteKey) return mode;
    const { initializeAppCheck, ReCaptchaEnterpriseProvider } = await factories.load();
    initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(env.siteKey),
      isTokenAutoRefreshEnabled: true,
    });
    return mode;
  })().catch((err: unknown) => {
    activation = null;
    throw err;
  });
  return activation;
}

/** Cloud start-up (src/lib/account/cloud.ts): make sure App Check is on, or retry it. */
export async function initAppCheck(
  env: AppCheckEnv = readAppCheckEnv(),
  factories: AppCheckFactories = defaultFactories(),
): Promise<AppCheckMode> {
  if (appCheckMode(env) === "none") return "none";
  const app = await factories.getApp();
  return app ? activateAppCheck(app, env, factories) : "none";
}

/** Test hook. */
export function resetAppCheckForTests(): void {
  activation = null;
}
