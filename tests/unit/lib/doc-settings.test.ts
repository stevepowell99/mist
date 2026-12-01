// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { loadDocSettings, saveDocSettings } from "~/lib/doc-settings";

beforeEach(() => localStorage.clear());

describe("doc settings", () => {
  it("a new file inherits the panel toggles, not the view", () => {
    saveDocSettings("drive:a", { livePreview: false, showPreview: true, editorPct: 40, followCursor: false, asideCollapsed: true });
    const fresh = loadDocSettings("drive:new");
    expect(fresh).toMatchObject({ followCursor: false, asideCollapsed: true });
    expect(fresh.livePreview).toBeUndefined();
    expect(fresh.showPreview).toBeUndefined();
    expect(fresh.editorPct).toBeUndefined();
  });

  it("a file keeps the view it was left in", () => {
    saveDocSettings("drive:a", { livePreview: false, editorPct: 40 });
    expect(loadDocSettings("drive:a")).toMatchObject({ livePreview: false, editorPct: 40 });
  });

  it("a new file does not inherit the mode or the suggestion view", () => {
    saveDocSettings("drive:a", { criticView: "final", mode: "suggest" });
    expect(loadDocSettings("drive:a").criticView).toBe("final");
    expect(loadDocSettings("drive:new").criticView).toBeUndefined();
    expect(loadDocSettings("drive:new").mode).toBeUndefined();
  });

  it("ignores a view an older default entry still holds", () => {
    localStorage.setItem("mistDocSettings", JSON.stringify({ _default: { livePreview: false, editorPct: 35, followSlide: true } }));
    const fresh = loadDocSettings("drive:new");
    expect(fresh.livePreview).toBeUndefined();
    expect(fresh.editorPct).toBeUndefined();
    expect(fresh.followSlide).toBe(true);
  });
});
