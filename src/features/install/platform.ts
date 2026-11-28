/**
 * Which install steps to show in the install guide (launcher entry, Settings → Install app).
 * Pure: the caller passes the user agent and `navigator.maxTouchPoints`.
 *
 * Same rules as `isIosSafari` in ./policy, kept separate on purpose: importing ./policy from the
 * guide would make the root install-offer chunk export it, which grows /play (PERF-003).
 */
export type InstallPlatform = "iosSafari" | "iosOther" | "android" | "desktop";

/** iPhone, iPod, or an iPad (iPadOS reports a Mac user agent, with touch points). */
export function isIosDevice(ua: string, maxTouchPoints = 0): boolean {
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
}

export function installPlatform(ua: string, maxTouchPoints = 0): InstallPlatform {
  if (isIosDevice(ua, maxTouchPoints)) {
    const otherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|DuckDuckGo/.test(ua);
    return /Safari\//.test(ua) && !otherBrowser ? "iosSafari" : "iosOther";
  }
  if (/Android/i.test(ua)) return "android";
  return "desktop";
}
