// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { fireEvent, render } from "@testing-library/react";
import BackToLive from "~/components/BackToLive";

describe("BackToLive", () => {
  it("says which view opened and takes you back to Live, or goes away", () => {
    const onBack = vi.fn();
    const onClose = vi.fn();
    const { getByRole, getByText } = render(createElement(BackToLive, { split: true, onBack, onClose }));
    expect(getByRole("status").textContent).toContain("Split view");
    expect(getByRole("status").textContent).toContain("Switch back to Live when you have finished");
    fireEvent.click(getByText("Back to Live"));
    fireEvent.click(getByRole("button", { name: "Dismiss" }));
    expect(onBack).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
