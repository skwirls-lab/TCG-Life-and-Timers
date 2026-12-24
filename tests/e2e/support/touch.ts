import type { Page } from "@playwright/test";

/**
 * Several fingers at once. Chromium gets real touch input over CDP. Other engines have no CDP
 * session and Playwright's own `touchscreen` only taps with one finger, so there the same pointer
 * events a touch screen produces are dispatched on the element under each finger (every event of a
 * finger goes to the element it went down on, as with a real touch). The browser's own part
 * (scrolling, the click after a tap) is only covered on Chromium.
 */
export interface Finger {
  id: number;
  x: number;
  y: number;
}

export interface Touch {
  down(fingers: Finger[]): Promise<void>;
  move(fingers: Finger[]): Promise<void>;
  up(): Promise<void>;
}

declare global {
  interface Window {
    __fingers?: Map<number, { target: Element; x: number; y: number }>;
  }
}

function send(page: Page, type: "pointerdown" | "pointermove" | "pointerup", fingers: Finger[]) {
  return page.evaluate(
    ({ type, fingers }) => {
      const active = (window.__fingers ??= new Map());
      const fire = (id: number, target: Element, x: number, y: number) =>
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 100 + id,
            pointerType: "touch",
            isPrimary: id === 1,
            clientX: x,
            clientY: y,
            width: 8,
            height: 8,
            pressure: type === "pointerup" ? 0 : 0.5,
            button: type === "pointermove" ? -1 : 0,
            buttons: type === "pointerup" ? 0 : 1,
          }),
        );
      if (type === "pointerup") {
        for (const [id, f] of active) fire(id, f.target, f.x, f.y);
        active.clear();
        return;
      }
      for (const { id, x, y } of fingers) {
        const target =
          type === "pointerdown" ? document.elementFromPoint(x, y) : active.get(id)?.target;
        if (!target) throw new Error(`finger ${id} is not on an element`);
        active.set(id, { target, x, y });
        fire(id, target, x, y);
      }
    },
    { type, fingers },
  );
}

export async function touchInput(page: Page): Promise<Touch> {
  if (page.context().browser()?.browserType().name() !== "chromium") {
    return {
      down: (fingers) => send(page, "pointerdown", fingers),
      move: (fingers) => send(page, "pointermove", fingers),
      up: () => send(page, "pointerup", []),
    };
  }
  const cdp = await page.context().newCDPSession(page);
  const dispatch = async (type: "touchStart" | "touchMove" | "touchEnd", fingers: Finger[]) => {
    await cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: fingers.map((f) => ({ ...f, radiusX: 4, radiusY: 4, force: 1 })),
    });
  };
  return {
    down: (fingers) => dispatch("touchStart", fingers),
    move: (fingers) => dispatch("touchMove", fingers),
    up: () => dispatch("touchEnd", []),
  };
}
