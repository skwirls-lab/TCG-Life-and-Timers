// @req INP-001
import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TapButton } from "@/components/ui/TapButton";
import { useHold } from "./useHold";

/** A 100×50 box at the origin (jsdom has no layout). */
function box(el: HTMLElement) {
  el.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 100, bottom: 50, width: 100, height: 50, x: 0, y: 0 }) as DOMRect;
  return el;
}

const at = (pointerId: number, clientX = 50, clientY = 25) => ({
  pointerId,
  clientX,
  clientY,
  pointerType: "touch",
  button: 0,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useTap", () => {
  function setup() {
    const onTap = vi.fn();
    const outer = vi.fn();
    const r = render(
      <div onClick={outer} role="presentation">
        <TapButton data-testid="b" onTap={onTap}>
          Pass
        </TapButton>
      </div>,
    );
    return { onTap, outer, b: box(r.getByTestId("b")) };
  }

  it("fires when the finger lifts, and not again for the click that follows", () => {
    const { onTap, outer, b } = setup();
    fireEvent.pointerDown(b, at(1));
    fireEvent.pointerUp(b, at(1));
    expect(onTap).toHaveBeenCalledTimes(1);
    fireEvent.click(b, { detail: 1 });
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });

  it("needs no click at all (a second finger is on the screen)", () => {
    const { onTap, b } = setup();
    fireEvent.pointerDown(document.body, at(1, 300, 300));
    fireEvent.pointerDown(b, at(2));
    fireEvent.pointerUp(b, at(2));
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it("works from a keyboard or a screen reader (click with detail 0)", () => {
    const { onTap, b } = setup();
    fireEvent.click(b, { detail: 0 });
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it("ignores a click it did not see being pressed (it belongs to what was there before)", () => {
    const { onTap, b } = setup();
    fireEvent.click(b, { detail: 1 });
    expect(onTap).not.toHaveBeenCalled();
  });

  it("counts a finger that slid but lifted on the control, not one that left it", () => {
    const { onTap, b } = setup();
    fireEvent.pointerDown(b, at(1, 10, 10));
    fireEvent.pointerUp(b, at(1, 95, 45));
    expect(onTap).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(b, at(2, 10, 10));
    fireEvent.pointerUp(b, at(2, 140, 10));
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it("two fingers at once press it once", () => {
    const { onTap, b } = setup();
    fireEvent.pointerDown(b, at(1));
    fireEvent.pointerDown(b, at(2));
    fireEvent.pointerUp(b, at(2));
    fireEvent.pointerUp(b, at(1));
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it("lets the next real click through", () => {
    const { b, outer } = setup();
    fireEvent.pointerDown(b, at(1));
    fireEvent.pointerUp(b, at(1));
    fireEvent.pointerDown(document.body, at(2, 300, 300));
    fireEvent.click(b.parentElement!, { detail: 1 });
    expect(outer).toHaveBeenCalledTimes(1);
  });

  it("takes the focus off a text field first, so the field can save", () => {
    const { onTap, b } = setup();
    const input = document.body.appendChild(document.createElement("input"));
    const order: string[] = [];
    input.addEventListener("blur", () => order.push("blur"));
    onTap.mockImplementation(() => order.push("tap"));
    input.focus();
    fireEvent.pointerDown(b, at(1));
    fireEvent.pointerUp(b, at(1));
    expect(order).toEqual(["blur", "tap"]);
    input.remove();
  });
});

describe("useHold on a real box", () => {
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  function setup(opts: Partial<Parameters<typeof useHold>[0]> = {}) {
    const onTap = vi.fn();
    const onHold = vi.fn();
    function Probe() {
      const h = useHold({ delay: 500, repeat: 400, onTap, onHold, ...opts });
      return <div data-testid="h" {...h} />;
    }
    const r = render(<Probe />);
    return { onTap, onHold, el: box(r.getByTestId("h")) };
  }

  it("a finger that slides but lifts inside still taps (INP-001)", () => {
    const { onTap, el } = setup();
    fireEvent.pointerDown(el, at(1, 20, 20));
    fireEvent.pointerMove(el, at(1, 80, 30));
    fireEvent.pointerUp(el, at(1, 80, 30));
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it("a 14 px drift doesn't stop a hold; leaving the control does (INP-004)", () => {
    const { onTap, onHold, el } = setup();
    fireEvent.pointerDown(el, at(1, 50, 25));
    fireEvent.pointerMove(el, at(1, 64, 25));
    wait(900);
    expect(onHold).toHaveBeenCalledTimes(2);
    fireEvent.pointerMove(el, at(1, 180, 25));
    wait(2000);
    expect(onHold).toHaveBeenCalledTimes(2);
    fireEvent.pointerUp(el, at(1, 180, 25));
    expect(onTap).not.toHaveBeenCalled();
  });

  it("stops repeating when onHold says so, until the next press", () => {
    const onHold = vi.fn(() => false);
    const { el } = setup({ onHold });
    fireEvent.pointerDown(el, at(1));
    wait(5000);
    expect(onHold).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(el, at(1));
    fireEvent.pointerDown(el, at(2));
    wait(600);
    expect(onHold).toHaveBeenCalledTimes(2);
  });

  it("quick taps with two fingers on one control all count", () => {
    const { onTap, el } = setup();
    fireEvent.pointerDown(el, at(1));
    wait(60);
    fireEvent.pointerDown(el, at(2));
    fireEvent.pointerUp(el, at(1));
    wait(60);
    fireEvent.pointerUp(el, at(2));
    expect(onTap).toHaveBeenCalledTimes(2);
  });

  it("a movement claimed by a swipe drops the tap and the hold (INP-005)", () => {
    const { onTap, onHold, el } = setup({ cancelMove: (dx, dy) => Math.hypot(dx, dy) > 36 });
    fireEvent.pointerDown(el, at(1, 10, 25));
    fireEvent.pointerMove(el, at(1, 60, 25));
    wait(600);
    fireEvent.pointerUp(el, at(1, 60, 25));
    expect(onTap).not.toHaveBeenCalled();
    expect(onHold).not.toHaveBeenCalled();
  });
});
