// @req PWA-003
import { describe, expect, it } from "vitest";
import { installPlatform, isIosDevice } from "./platform";
import { isIosSafari } from "./policy";

const IOS_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const IOS_CHROME =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1";
const IPAD_DESKTOP =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

describe("install guide platform", () => {
  it("picks the steps for each device and browser", () => {
    expect(installPlatform(IOS_SAFARI)).toBe("iosSafari");
    expect(installPlatform(IOS_CHROME)).toBe("iosOther");
    expect(installPlatform(IPAD_DESKTOP, 5)).toBe("iosSafari");
    expect(installPlatform(IPAD_DESKTOP, 0)).toBe("desktop");
    expect(installPlatform(ANDROID, 5)).toBe("android");
    expect(installPlatform(WINDOWS)).toBe("desktop");
  });

  it("agrees with the install offer's iOS Safari check", () => {
    for (const [ua, touch] of [
      [IOS_SAFARI, 5],
      [IOS_CHROME, 5],
      [IPAD_DESKTOP, 5],
      [IPAD_DESKTOP, 0],
      [ANDROID, 5],
    ] as const) {
      expect(installPlatform(ua, touch) === "iosSafari").toBe(isIosSafari(ua, touch));
    }
  });

  it("treats a touch Mac user agent as an iPad", () => {
    expect(isIosDevice(IPAD_DESKTOP, 5)).toBe(true);
    expect(isIosDevice(ANDROID, 5)).toBe(false);
  });
});
