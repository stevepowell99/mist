// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { createElement, useEffect, useState } from "react";
import { render, act } from "@testing-library/react";
import type { EditorView } from "@codemirror/view";
import SlidesView from "~/components/SlidesView";
import { fragmentIndexForOffset } from "~/lib/slide-cursor";

/**
 * The deck moves the editor to the slide it reaches, and the editor must not
 * send that move back. Live view snaps a caret placed in hidden marks, so the
 * caret can land past where the deck put it: here, on the slide's last
 * fragment. Echoed, that move told the deck to show every fragment on arrival,
 * so Right had nothing to step through (Steve, 1 December 2026).
 */

const DECK = [
  "---",
  "format: revealjs",
  "---",
  "",
  "## One",
  "",
  "Intro",
  "",
  "## Two",
  "",
  "::: {.incremental}",
  "- a",
  "- b",
  "- c",
  ":::",
  "",
  "## Three",
  "",
  "End",
  "",
].join("\n");

type FakeView = { hasFocus: boolean; state: { doc: { length: number }; selection: { main: { head: number } } }; dispatch: (spec: { selection?: { anchor: number } }) => void };

afterEach(() => vi.restoreAllMocks());

describe("SlidesView following the deck", () => {
  it("does not echo the deck's move back when the editor snaps the caret", async () => {
    const snapped = DECK.indexOf("- c");
    expect(fragmentIndexForOffset(DECK, snapped)).toBeGreaterThan(-1);
    let move: (n: number) => void = () => {};
    const view: FakeView = {
      hasFocus: false,
      state: { doc: { length: DECK.length }, selection: { main: { head: 0 } } },
      // Live view's caret snap, in one transaction: placed at the slide's start,
      // the caret ends on its last fragment.
      dispatch(spec) {
        if (!spec.selection) return;
        view.state.selection.main.head = snapped;
        move(snapped);
      },
    };
    function Host({ onSetter }: { onSetter: (set: (n: number) => void) => void }) {
      const [cursor, setCursor] = useState(0);
      useEffect(() => onSetter(setCursor), [onSetter]);
      return createElement(SlidesView, {
        markdown: DECK,
        drive: null,
        frontmatter: "format: revealjs",
        cursorOffset: cursor,
        followCursor: true,
        bibLib: null,
        followDeck: () => view as unknown as EditorView,
      });
    }
    const { container } = render(createElement(Host, { onSetter: (set) => { move = set; } }));
    const iframe = container.querySelector("iframe")!;
    // Its load sends the opening slide; let that pass before watching.
    await act(() => new Promise<void>((r) => {
      iframe.addEventListener("load", () => r(), { once: true });
      setTimeout(r, 500);
    }));
    const frame = iframe.contentWindow!;
    const post = vi.spyOn(frame, "postMessage").mockImplementation(() => {});
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { type: "mist-slide", h: 1 }, source: frame }));
    });
    expect(view.state.selection.main.head).toBe(snapped);
    const gotos = post.mock.calls.filter((c) => (c[0] as { type?: string })?.type === "mist-goto");
    expect(gotos).toEqual([]);
  });
});
