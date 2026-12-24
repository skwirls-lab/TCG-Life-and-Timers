"use client";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";

/** An installed app can stay open for days: look for a new version when it comes back to the front. */
export const UPDATE_CHECK_MS = 60 * 60 * 1000;

/**
 * PWA-004: when a new service worker is waiting, offer a reload, but never over the
 * board (an unfinished game is saved and resumes after it). We never reload automatically.
 */
export function UpdatePrompt() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const onBoard = usePathname() === "/play";
  const userRequested = useRef(false);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    let cancelled = false;
    let registration: ServiceWorkerRegistration | null = null;
    let checkedAt = Date.now(); // the browser itself checks on page load
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !registration) return;
      if (Date.now() - checkedAt < UPDATE_CHECK_MS) return;
      checkedAt = Date.now();
      void registration.update().catch(() => undefined); // offline: the next return tries again
    };
    document.addEventListener("visibilitychange", onVisible);
    void navigator.serviceWorker.getRegistration().then((reg) => {
      if (!reg || cancelled) return;
      registration = reg;
      // A first install is also `installed` / `waiting` for a moment before it activates (Safari
      // shows that state to the page). It is only an update when an older worker is active.
      const offer = (sw: ServiceWorker | null) => {
        if (!sw || !reg.active || cancelled) return;
        setWaiting(sw);
        // Activated (e.g. from another tab) or replaced by a newer one: nothing left to offer.
        sw.addEventListener("statechange", () => {
          if (sw.state !== "installed") setWaiting((cur) => (cur === sw ? null : cur));
        });
      };
      offer(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const sw = reg.installing;
        sw?.addEventListener("statechange", () => {
          if (sw.state === "installed") offer(sw);
        });
      });
    });
    // Only reload when the user asked for the update; first-install clientsClaim must not reload.
    const onCtrl = () => {
      if (userRequested.current) window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onCtrl);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      navigator.serviceWorker.removeEventListener("controllerchange", onCtrl);
    };
  }, []);

  if (!waiting || onBoard) return null;
  return (
    <div
      role="status"
      data-testid="update-prompt"
      className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-[70] flex items-center gap-3 rounded-2xl bg-surface-3 p-3 shadow-xl"
    >
      <span className="flex-1">{t("pwa.updateAvailable")}</span>
      <button
        type="button"
        className="min-h-12 rounded-xl bg-accent px-4 font-semibold text-accent-fg"
        onClick={() => {
          userRequested.current = true;
          waiting.postMessage({ type: "SKIP_WAITING" });
        }}
      >
        {t("pwa.reload")}
      </button>
    </div>
  );
}
