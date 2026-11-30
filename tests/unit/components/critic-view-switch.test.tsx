// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { createElement } from "react";
import { render, cleanup, fireEvent, screen } from "@testing-library/react";
import CriticViewSwitch from "~/components/CriticViewSwitch";
import PlainPreview from "~/components/PlainPreview";
import Preview from "~/components/Preview";
import { renderWithDocument } from "../../helpers/document-context";
import type { CriticView } from "~/lib/critic";

afterEach(cleanup);

const DOC = "We {++warmly ++}welcome {--all --}visitors.";

function preview(markdown: string, criticView: CriticView, onCriticView = vi.fn()) {
  return render(
    createElement(PlainPreview, { markdown, drive: null, assetToken: null, bibLib: null, criticView, onCriticView }),
  );
}

const shown = (container: HTMLElement) => container.querySelector(".preview")!.textContent!.trim();

describe("CriticViewSwitch", () => {
  it("is three buttons, with the current view pressed", () => {
    render(createElement(CriticViewSwitch, { value: "final", onChange: vi.fn() }));
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Suggestions", "Final", "Original"]);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
  });

  it("asks for the view clicked", () => {
    const onChange = vi.fn();
    render(createElement(CriticViewSwitch, { value: "suggestions", onChange }));
    fireEvent.click(screen.getByRole("button", { name: "Original" }));
    expect(onChange).toHaveBeenCalledWith("original");
  });
});

describe("the room Preview's suggestion views", () => {
  it("renders the view the document context holds and hands a click to it", () => {
    const setCriticView = vi.fn();
    const { container } = renderWithDocument(createElement(Preview), {
      context: { markdown: DOC, criticView: "original", setCriticView },
    });
    expect(shown(container)).toBe("We welcome all visitors.");
    fireEvent.click(screen.getByRole("button", { name: "Suggestions" }));
    expect(setCriticView).toHaveBeenCalledWith("suggestions");
  });
});

describe("the local Preview's suggestion views", () => {
  it("shows the switch only on a document that holds a suggestion", () => {
    preview("Plain words, with {>>only a comment<<}.", "suggestions");
    expect(screen.queryByRole("group", { name: "How suggestions show" })).toBeNull();
    cleanup();
    preview(DOC, "suggestions");
    expect(screen.getByRole("group", { name: "How suggestions show" })).toBeTruthy();
  });

  it("renders the text as each view asks, without changing it", () => {
    const { container: marked } = preview(DOC, "suggestions");
    expect(marked.querySelector(".cm-addition")).toBeTruthy();
    expect(marked.querySelector(".cm-deletion")).toBeTruthy();
    cleanup();
    const { container: final } = preview(DOC, "final");
    expect(shown(final)).toBe("We warmly welcome visitors.");
    cleanup();
    const { container: original } = preview(DOC, "original");
    expect(shown(original)).toBe("We welcome all visitors.");
  });

  it("hands a click on the switch to the editor, which keeps the choice", () => {
    const onCriticView = vi.fn();
    preview(DOC, "suggestions", onCriticView);
    fireEvent.click(screen.getByRole("button", { name: "Final" }));
    expect(onCriticView).toHaveBeenCalledWith("final");
  });
});
