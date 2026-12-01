// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { fireEvent } from "@testing-library/react";
import { renderWithDocument } from "../../helpers/document-context";
import ThreadList from "~/components/ThreadList";
import { textThreads } from "~/lib/cm-comments";

describe("ThreadList", () => {
  it("shows thread count and 'No comments yet' when empty", () => {
    const { getByText } = renderWithDocument(createElement(ThreadList));
    expect(getByText("Comments (0)")).toBeTruthy();
    expect(getByText("No comments yet")).toBeTruthy();
  });

  it("renders a ThreadPanel for each thread in the text, with separator borders", () => {
    const threads = textThreads("{>>First<<} and {>>Second<<}{>>a reply<<}");
    const { getByText, container } = renderWithDocument(createElement(ThreadList), {
      context: { threads },
    });
    expect(getByText("Comments (2)")).toBeTruthy();
    expect(getByText("First")).toBeTruthy();
    expect(getByText("Second")).toBeTruthy();
    expect(getByText("a reply")).toBeTruthy();

    // Each thread wrapper has border-b separator
    const separators = container.querySelectorAll(".border-b.border-border");
    expect(separators.length).toBe(2);
  });

  it("new comment button calls openCommentInput", () => {
    const { contextValue, getByLabelText } = renderWithDocument(
      createElement(ThreadList),
    );

    fireEvent.click(getByLabelText("New comment"));
    expect(contextValue.openCommentInput).toHaveBeenCalledOnce();
  });
});
