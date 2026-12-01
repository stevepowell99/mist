// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderWithDocument } from "../../helpers/document-context";
import SuggestionList from "~/components/SuggestionList";
import ShareButton from "~/components/ShareButton";
import ConnectionStatus from "~/components/ConnectionStatus";
import Preview from "~/components/Preview";

describe("SuggestionList", () => {
  it("lists each suggestion with its own accept/reject", () => {
    const { getByText, getAllByText } = renderWithDocument(
      createElement(SuggestionList),
      { context: { markdown: "a {--old--} b {++new++} c", mode: "edit" } },
    );
    expect(getByText("Delete")).toBeTruthy();
    expect(getByText("Insert")).toBeTruthy();
    expect(getAllByText("Accept")).toHaveLength(2);
    expect(getByText("Accept all")).toBeTruthy();
    expect(getByText("Reject all")).toBeTruthy();
  });

  it("lists the suggestions without Accept or Reject while the text is read as Final", () => {
    const { getByText, queryByText } = renderWithDocument(
      createElement(SuggestionList),
      { context: { markdown: "a {--old--} b {++new++} c", mode: "edit", suggests: true, reading: "final" } },
    );
    expect(getByText("Insert")).toBeTruthy();
    expect(queryByText("Accept")).toBeNull();
    expect(queryByText("Accept all")).toBeNull();
    expect(getByText(/Final is read-only/)).toBeTruthy();
  });

  it("prompts in suggest mode when there is nothing to review", () => {
    const { queryByText } = renderWithDocument(
      createElement(SuggestionList),
      { context: { markdown: "plain text", mode: "suggest" } },
    );
    expect(queryByText("Accept all")).toBeNull();
  });
});

describe("ShareButton", () => {
  it("renders share trigger button", () => {
    const { getByLabelText } = renderWithDocument(createElement(ShareButton));
    expect(getByLabelText("Share options")).toBeTruthy();
  });
});

describe("ConnectionStatus", () => {
  it("renders a status dot with an accessible label", () => {
    const { getByLabelText } = renderWithDocument(createElement(ConnectionStatus));
    expect(getByLabelText("Connection: Connecting")).toBeTruthy();
  });
});

describe("Preview", () => {
  it("renders markdown as HTML", () => {
    const { container } = renderWithDocument(createElement(Preview), {
      context: { markdown: "Hello world" },
    });
    expect(container.querySelector(".preview")).toBeTruthy();
  });
});
