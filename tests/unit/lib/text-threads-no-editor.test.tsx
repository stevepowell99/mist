// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import * as Y from "yjs";
import { useTextThreads, type UnmountedText } from "~/lib/useTextThreads";

/** The room's Y.Text, as DocumentContext hands it to the hook. */
function ytextOf(doc: Y.Doc): UnmountedText {
  const ytext = doc.getText("body");
  return {
    read: () => ytext.toString(),
    write: (changes) =>
      doc.transact(() => {
        for (const c of [...changes].sort((a, b) => b.from - a.from)) {
          if (c.to > c.from) ytext.delete(c.from, c.to - c.from);
          if (c.insert) ytext.insert(c.from, c.insert);
        }
      }),
  };
}

/** Present unmounts the editor, so a slide comment made there has no view to
 *  dispatch through and must go straight into the Y.Text. */
describe("comments without an editor", () => {
  it("writes a slide comment into the Y.Text, with its writer's name", () => {
    const doc = new Y.Doc();
    const text = "## A\n\nBody\n";
    doc.getText("body").insert(0, text);
    const unmounted = ytextOf(doc);
    const { result } = renderHook(() => useTextThreads({ view: null, text, author: "Carol", unmounted }));
    act(() => result.current.createComment("Is this right?", { slide: 0 }));
    expect(doc.getText("body").toString()).toBe("## A\n{>>Carol: Is this right?<<}\n\nBody\n");
  });

  it("ignores a selection comment, which needs the editor", () => {
    const doc = new Y.Doc();
    doc.getText("body").insert(0, "text");
    const unmounted = ytextOf(doc);
    const { result } = renderHook(() => useTextThreads({ view: null, text: "text", author: "Carol", unmounted }));
    act(() => result.current.createComment("note", { from: 0, to: 4 }));
    expect(doc.getText("body").toString()).toBe("text");
  });

  it("replies and resolves as edits to the text", () => {
    const doc = new Y.Doc();
    doc.getText("body").insert(0, "a {==b==}{>>Ann: q<<} c");
    const unmounted = ytextOf(doc);
    const { result, rerender } = renderHook(({ text }) => useTextThreads({ view: null, text, author: "Bob", unmounted }), {
      initialProps: { text: doc.getText("body").toString() },
    });
    const id = result.current.threads[0].id;
    act(() => result.current.addReply(id, "agreed"));
    expect(doc.getText("body").toString()).toBe("a {==b==}{>>Ann: q<<}{>>Bob: agreed<<} c");
    rerender({ text: doc.getText("body").toString() });
    expect(result.current.threads[0].id).toBe(id);
    act(() => result.current.resolveThread(id));
    expect(doc.getText("body").toString()).toBe("a b c");
  });
});
