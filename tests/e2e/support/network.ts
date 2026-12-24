/**
 * Network control that behaves the same on Chromium and on real WebKit (`webkit-iphone`, CI).
 *
 * Playwright's WebKit differs in two ways that have nothing to do with the app:
 * - requests that go through a service worker never reach `context.route`, so a mocked host would
 *   be the real one;
 * - `context.setOffline(true)` makes a navigation that the service worker answers fail with
 *   "WebKit encountered an internal error" (Safari itself opens such pages offline).
 */
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test as base, type BrowserContextOptions } from "@playwright/test";

type ServiceWorkers = NonNullable<BrowserContextOptions["serviceWorkers"]>;

/**
 * `test.provide(routedRequests)` in every spec that answers another host with `context.route`: on
 * WebKit the service worker is off, so the page's own requests reach the route.
 */
export const routedRequests = {
  serviceWorkers: async (
    { browserName }: { browserName: string },
    provide: (value: ServiceWorkers) => Promise<void>,
  ) => {
    await provide(browserName === "webkit" ? "block" : "allow");
  },
};

/** A pass-through to the test server on its own origin, which can really go down. */
export class Plug {
  private server: Server | null = null;
  private port = 0;
  constructor(private readonly target: URL) {}

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async connect(): Promise<void> {
    if (this.server) return;
    const server = createServer((req, res) => {
      const upstream = request(
        {
          host: this.target.hostname,
          port: this.target.port,
          path: req.url,
          method: req.method,
          headers: { ...req.headers, host: this.target.host },
        },
        (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        },
      );
      upstream.on("error", () => res.destroy());
      req.pipe(upstream);
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.port, "127.0.0.1", resolve);
    });
    this.port = (server.address() as AddressInfo).port;
    this.server = server;
  }

  /** Nothing listens any more: every request fails, as without a connection. */
  async disconnect(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
    await closed;
  }
}

export interface Network {
  goOffline(): Promise<void>;
  goOnline(): Promise<void>;
}

/**
 * `test` for specs that load pages while offline (service worker): use `network.goOffline()`
 * instead of `context.setOffline(true)`. Chromium emulates offline; on WebKit (or with E2E_PLUG=1,
 * to try that path on Chromium) the origin itself goes away, so `navigator.onLine` stays true.
 */
export const test = base.extend<{ plug: Plug | null; network: Network }>({
  plug: async ({ browserName }, provide, info) => {
    const url = info.project.use.baseURL;
    if (!url || (browserName !== "webkit" && process.env.E2E_PLUG !== "1")) return provide(null);
    const plug = new Plug(new URL(url));
    await plug.connect();
    await provide(plug);
    await plug.disconnect();
  },
  baseURL: async ({ baseURL, plug }, provide) => {
    await provide(plug?.origin ?? baseURL);
  },
  network: async ({ context, plug }, provide) => {
    await provide({
      goOffline: () => (plug ? plug.disconnect() : context.setOffline(true)),
      goOnline: () => (plug ? plug.connect() : context.setOffline(false)),
    });
  },
});
