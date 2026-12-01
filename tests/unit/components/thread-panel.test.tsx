// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { render, fireEvent } from "@testing-library/react";
import ThreadPanel from "~/components/ThreadPanel";
import { textThreads } from "~/lib/cm-comments";

const thread = (text = "Some {==words==}{>>Alice: Test comment<<} here") => textThreads(text)[0];

describe("ThreadPanel", () => {
  const defaultProps = () => ({
    thread: thread(),
    active: false,
    onSelect: vi.fn(),
    onReply: vi.fn(),
    onResolve: vi.fn(),
  });

  it("shows the words commented on and the note as written", () => {
    const { getByText } = render(createElement(ThreadPanel, defaultProps()));
    expect(getByText("words")).toBeTruthy();
    expect(getByText("Alice: Test comment")).toBeTruthy();
  });

  it("shows replies below the first note, in order", () => {
    const props = { ...defaultProps(), thread: thread("a {>>Alice: q<<}{>>Bob: r<<}{>>Cy: s<<} b") };
    const { container } = render(createElement(ThreadPanel, props));
    const replies = [...container.querySelectorAll(".border-l p")].map((p) => p.textContent);
    expect(replies).toEqual(["Bob: r", "Cy: s"]);
  });

  it("carries its position in the text for the comments pane", () => {
    const { container } = render(createElement(ThreadPanel, defaultProps()));
    expect((container.firstElementChild as HTMLElement).dataset.pos).toBe(String("Some ".length));
  });

  it("marks the active thread", () => {
    const { container } = render(createElement(ThreadPanel, { ...defaultProps(), active: true }));
    expect((container.firstElementChild as HTMLElement).className).toContain("bg-canary/15");
  });

  it("toggles: clicking selects it, clicking the active one deselects", () => {
    const props = defaultProps();
    const { container, rerender } = render(createElement(ThreadPanel, props));
    fireEvent.click(container.firstElementChild!);
    expect(props.onSelect).toHaveBeenCalledWith(props.thread.id);
    rerender(createElement(ThreadPanel, { ...props, active: true }));
    fireEvent.click(container.firstElementChild!);
    expect(props.onSelect).toHaveBeenLastCalledWith(null);
  });

  it("offers Reply and Resolve, without selecting the thread", () => {
    const props = defaultProps();
    const { getByText, queryByText } = render(createElement(ThreadPanel, props));
    expect(queryByText("Delete")).toBeNull();
    fireEvent.click(getByText("Resolve"));
    expect(props.onResolve).toHaveBeenCalledWith(props.thread.id);
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it("opens a reply input that submits on Enter", () => {
    const props = defaultProps();
    const { getByText, getByPlaceholderText } = render(createElement(ThreadPanel, props));
    fireEvent.click(getByText("Reply"));
    const input = getByPlaceholderText("Reply...");
    fireEvent.change(input, { target: { value: "agreed" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onReply).toHaveBeenCalledWith(props.thread.id, "agreed");
  });

  it("offers Resolve only to those who may delete text", () => {
    const { queryByText } = render(createElement(ThreadPanel, { ...defaultProps(), canResolve: false }));
    expect(queryByText("Reply")).toBeTruthy();
    expect(queryByText("Resolve")).toBeNull();
  });

  it("reads only under Final or Original", () => {
    const { queryByText } = render(createElement(ThreadPanel, { ...defaultProps(), readOnly: true }));
    expect(queryByText("Reply")).toBeNull();
    expect(queryByText("Resolve")).toBeNull();
  });
});
