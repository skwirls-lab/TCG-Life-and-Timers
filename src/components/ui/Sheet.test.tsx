// @req A11Y-002
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Sheet } from "./Sheet";

describe("Sheet", () => {
  it("takes the focus once: typing goes on when the page behind it renders again", () => {
    const sheet = (onClose: () => void) => (
      <Sheet open onClose={onClose} title="Names" testId="names">
        <input aria-label="Name" />
      </Sheet>
    );
    const { rerender } = render(sheet(() => {}));
    expect(screen.getByRole("dialog")).toHaveFocus();
    const input = screen.getByLabelText("Name");
    input.focus();
    const latest = vi.fn();
    rerender(sheet(latest)); // a new onClose, as every caller passes
    expect(input).toHaveFocus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(latest).toHaveBeenCalledTimes(1);
  });
});
