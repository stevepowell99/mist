// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { fireEvent, render } from "@testing-library/react";
import { ModeRow } from "~/components/Toolbar";

const labels = (c: HTMLElement) => Array.from(c.querySelectorAll("button")).map((b) => b.textContent);

describe("ModeRow", () => {
  it("shows Edit and Suggest, and Final and Original only while the text holds a suggestion", () => {
    const plain = render(createElement(ModeRow, { choice: "edit", onChoose: vi.fn(), suggests: false }));
    expect(labels(plain.container)).toEqual(["Edit", "Suggest"]);
    plain.unmount();
    const marked = render(createElement(ModeRow, { choice: "edit", onChoose: vi.fn(), suggests: true }));
    expect(labels(marked.container)).toEqual(["Edit", "Suggest", "Final", "Original"]);
  });

  it("gives a suggest link no Edit button", () => {
    const { container } = render(createElement(ModeRow, { choice: "suggest", onChoose: vi.fn(), locked: true, suggests: true }));
    expect(labels(container)).toEqual(["Suggest", "Final", "Original"]);
  });

  it("presses the chosen button and reports a press", () => {
    const onChoose = vi.fn();
    const { getByText } = render(createElement(ModeRow, { choice: "final", onChoose, suggests: true }));
    expect(getByText("Final").closest("button")!.getAttribute("aria-pressed")).toBe("true");
    expect(getByText("Edit").closest("button")!.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(getByText("Original"));
    expect(onChoose).toHaveBeenCalledWith("original");
  });
});
