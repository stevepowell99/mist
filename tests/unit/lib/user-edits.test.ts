// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { frozen } from "~/lib/reading";

describe("a frozen editor (Final, Original, a local conflict)", () => {
  function mount() {
    return new EditorView({ state: EditorState.create({ doc: "abc", extensions: [frozen()] }), parent: document.body });
  }

  it("drops a change a person makes from a panel, as Accept all does", () => {
    const view = mount();
    try {
      view.dispatch({ changes: { from: 0, to: 1, insert: "X" }, userEvent: "input.accept" });
      expect(view.state.doc.toString()).toBe("abc");
    } finally {
      view.destroy();
    }
  });

  it("still takes text from outside, a collaborator's or the file on disk, so the editor never parts from it", () => {
    const view = mount();
    try {
      view.dispatch({ changes: { from: 3, insert: "d" } }); // a Yjs update carries no userEvent
      view.dispatch({ changes: { from: 4, insert: "e" }, annotations: Transaction.remote.of(true) });
      expect(view.state.doc.toString()).toBe("abcde");
    } finally {
      view.destroy();
    }
  });
});

/**
 * The freeze, and the room's save baseline (`onUserEdit` in CodeMirrorEditor),
 * both tell a person's edit from text arriving from outside by its `userEvent`.
 * So every dispatch in app/ that changes the text names one, or says it is from
 * outside (`Transaction.remote`). This reads the source, not text in any language.
 */
describe("every edit a person makes says so", () => {
  // The pasted-image placeholder marks the edit itself (`markEdited`) and is
  // replaced by the path once the upload finishes, which may land after the
  // person has moved on to Final; it must arrive either way.
  const ALLOWED = new Set(["app/components/CodeMirrorEditor.tsx:57", "app/components/CodeMirrorEditor.tsx:76"]);
  const root = join(__dirname, "../../..");

  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(name) ? [p] : [];
    });
  }

  it("names a userEvent, or Transaction.remote, on each text-changing dispatch", () => {
    const missing: string[] = [];
    let seen = 0;
    for (const file of files(join(root, "app"))) {
      // Blank out strings, then line comments, keeping lengths, so a brace in
      // either cannot end a dispatch's argument early.
      const blank = (s: string) => s.replace(/[^\n]/g, " ");
      const src = readFileSync(file, "utf8")
        .replace(/"(?:\\.|[^"\\\n])*"/g, (q) => `"${blank(q.slice(1, -1))}"`)
        .replace(/\/\/[^\n]*/g, blank);
      for (const m of src.matchAll(/\.dispatch\(\{/g)) {
        let depth = 1;
        let j = m.index! + m[0].length;
        while (j < src.length && depth) {
          if (src[j] === "{") depth++;
          else if (src[j] === "}") depth--;
          j++;
        }
        const arg = src.slice(m.index!, j);
        if (!/\bchanges\b/.test(arg)) continue;
        seen++;
        const at = `${relative(root, file).replace(/\\/g, "/")}:${src.slice(0, m.index).split("\n").length}`;
        if (!/userEvent|Transaction\.remote/.test(arg) && !ALLOWED.has(at)) missing.push(at);
      }
    }
    // Proves the scan looked: the app holds a couple of dozen of these.
    expect(seen).toBeGreaterThan(15);
    expect(missing).toEqual([]);
  });
});
