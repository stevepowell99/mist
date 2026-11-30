// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { loadDocSettings, saveDocSettings } from "~/lib/doc-settings";

beforeEach(() => localStorage.clear());

describe("doc settings", () => {
  it("a new file inherits the last layout", () => {
    saveDocSettings("drive:a", { livePreview: false, editorPct: 40 });
    expect(loadDocSettings("drive:new")).toMatchObject({ livePreview: false, editorPct: 40 });
  });

  it("a new file does not inherit the Preview's suggestion view", () => {
    saveDocSettings("drive:a", { criticView: "final", livePreview: false });
    expect(loadDocSettings("drive:a").criticView).toBe("final");
    expect(loadDocSettings("drive:new").criticView).toBeUndefined();
    expect(loadDocSettings("drive:new").livePreview).toBe(false);
  });
});
