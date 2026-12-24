/**
 * WebKit (Safari and every iPhone browser) freezes a page that is left through a full page load in
 * its back/forward cache, even while an IndexedDB transaction is running. That transaction can then
 * never finish, and its lock keeps every later page from writing the same tables: autosave stops
 * and "Start game" waits forever, until the app is closed. Screens change without a page load, so
 * this needs an offline fallback navigation, a link tapped while the page still starts, or a trip
 * to another site, at the moment something is being read or saved.
 *
 * So: give up what is still running when the page is frozen, and load the page afresh if the user
 * comes back to it (its reads were cut short).
 */
import type Dexie from "dexie";

type PageEvents = Pick<Window, "addEventListener"> & { location: Pick<Location, "reload"> };

export function releaseWhenFrozen(db: Dexie, win: PageEvents): void {
  const running = new Set<{ abort(): void }>();
  db.use({
    stack: "dbcore",
    name: "releaseWhenFrozen",
    create: (core) => ({
      ...core,
      transaction(stores, mode, options) {
        const tx = core.transaction(stores, mode, options);
        const events = tx as Partial<Pick<IDBTransaction, "addEventListener">>;
        if (events.addEventListener) {
          running.add(tx);
          for (const end of ["complete", "abort"] as const)
            events.addEventListener(end, () => running.delete(tx));
        }
        return tx;
      },
    }),
  });

  let cutShort = false;
  win.addEventListener(
    "pagehide",
    (e) => {
      if (!e.persisted) return;
      for (const tx of running) {
        cutShort = true;
        try {
          tx.abort();
        } catch {
          // finished in the meantime
        }
      }
      running.clear();
    },
    // First in line: what other listeners save on the way out (autosave) is left alone.
    { capture: true },
  );
  win.addEventListener("pageshow", (e) => {
    if (e.persisted && cutShort) win.location.reload();
  });
}
