// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { handleImagePaste } from "~/lib/image-paste";

/**
 * Pasting a picture uploads it and puts `![](path)` at the cursor, in either
 * editor: the local editor had no paste handler, so a pasted screenshot did
 * nothing there.
 */
function pasteEvent(items: { kind: string; type: string; file: File | null }[]): ClipboardEvent {
  const list = items.map((it) => ({ kind: it.kind, type: it.type, getAsFile: () => it.file }));
  return { clipboardData: { items: list }, preventDefault: vi.fn() } as unknown as ClipboardEvent;
}

const png = () => new File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" });

function mount(doc: string, readOnly = false): EditorView {
  return new EditorView({
    state: EditorState.create({ doc, selection: { anchor: doc.indexOf("|") + 1 }, extensions: EditorState.readOnly.of(readOnly) }),
    parent: document.body,
  });
}

describe("pasting a picture", () => {
  it("uploads it and inserts its path at the cursor", async () => {
    const view = mount("Before |after");
    const upload = vi.fn(async () => "img/pasted-1.png");
    const edited = vi.fn();
    const e = pasteEvent([{ kind: "file", type: "image/png", file: png() }]);
    expect(handleImagePaste(e, view, upload, edited)).toBe(true);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(view.state.doc.toString()).toMatch(/^Before \|!\[uploading \w+…\]\(\)after$/);
    await vi.waitFor(() => expect(view.state.doc.toString()).toBe("Before |![](img/pasted-1.png)after"));
    expect(upload).toHaveBeenCalledOnce();
    expect(edited).toHaveBeenCalledTimes(2);
    view.destroy();
  });

  it("removes the placeholder when the upload fails", async () => {
    const view = mount("x|y");
    handleImagePaste(pasteEvent([{ kind: "file", type: "image/png", file: png() }]), view, async () => null);
    await vi.waitFor(() => expect(view.state.doc.toString()).toBe("x|y"));
    view.destroy();
  });

  it("lets a paste with no picture, or into read-only text, through", () => {
    const upload = vi.fn(async () => "img/x.png");
    const text = pasteEvent([{ kind: "string", type: "text/plain", file: null }]);
    expect(handleImagePaste(text, mount("a|b"), upload)).toBe(false);
    const image = pasteEvent([{ kind: "file", type: "image/png", file: png() }]);
    expect(handleImagePaste(image, mount("a|b", true), upload)).toBe(false);
    expect(handleImagePaste(image, mount("a|b"), undefined)).toBe(false);
    expect(upload).not.toHaveBeenCalled();
  });
});
