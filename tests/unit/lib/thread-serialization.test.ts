import { describe, it, expect } from "vitest";
import { parse } from "yaml";
import {
  fileText,
  foldThreads,
  keepMistBlock,
  rawFrontmatter,
  stripFrontmatter,
  stripMistKey,
} from "~/lib/thread-serialization";
import type { ThreadData } from "~/shared/types";

function makeThread(overrides: Partial<ThreadData> = {}): ThreadData {
  return {
    id: "t1",
    commentText: "This needs work",
    author: { name: "Jane", color: "#E57373", colorLight: "#FFCDD2" },
    createdAt: 1707400200000,
    resolved: false,
    replies: [],
    ...overrides,
  };
}

/** The `mist.threads` list of a file, parsed. */
function mistThreads(file: string): { comment: string }[] {
  const fm = parse(rawFrontmatter(file)) as { mist?: { threads?: { comment: string }[] } };
  return fm.mist?.threads ?? [];
}

describe("fileText", () => {
  it("is the text itself, frontmatter and comments included", () => {
    const file = "---\ntitle: 'A: b'\nmist:\n  threads: []\n---\n\nText {==x==}{>>Ann: y<<}";
    expect(fileText(file)).toBe(file);
  });

  it("keeps quoted YAML byte-for-byte", () => {
    const file = '---\npagetitle: "Causal Map features"\nfooter: "a ?? b"\n---\n\n## Slide\n\nBody';
    expect(fileText(file)).toBe(file);
  });

  it("puts back frontmatter the earliest rooms kept outside the text", () => {
    expect(fileText("# Slide\n\nBody", "title: Deck\n")).toBe("---\ntitle: Deck\n---\n\n# Slide\n\nBody");
    expect(fileText("---\nown: 1\n---\n\nBody", "title: Deck\n")).toBe("---\nown: 1\n---\n\nBody");
  });

  it("adds nothing to a file without frontmatter", () => {
    expect(fileText("# Hello\n\nWorld")).toBe("# Hello\n\nWorld");
  });
});

describe("stripMistKey and stripFrontmatter", () => {
  it("removes only the mist: block, the rest verbatim", () => {
    const raw = "title: 'x'\nmist:\n  threads:\n    - comment: a\ntags:   [one]\n";
    expect(stripMistKey(raw)).toBe("title: 'x'\ntags:   [one]\n");
    expect(stripMistKey("mist:\n  threads: []\n")).toBe("");
  });

  it("strips the frontmatter from the body", () => {
    expect(stripFrontmatter("---\na: 1\n---\n\nBody")).toBe("Body");
  });
});

describe("keepMistBlock", () => {
  const room = "---\ntitle: T\nmist:\n  threads:\n    - comment: old\n---\n\nBody";

  it("changes nothing when the save carries the room's block", () => {
    const save = "---\ntitle: T\nmist:\n  threads:\n    - comment: old\n---\n\nBody edited";
    expect(keepMistBlock(save, room)).toBe(save);
  });

  it("puts the room's block back over one an earlier gmist folded in", () => {
    const save = "---\ntitle: T2\nmist:\n  threads:\n    - comment: rebuilt\n---\n\nBody edited";
    expect(keepMistBlock(save, room)).toBe("---\ntitle: T2\nmist:\n  threads:\n    - comment: old\n---\n\nBody edited");
  });

  it("takes a block out that the room does not have", () => {
    const save = "---\ntitle: T\nmist:\n  threads:\n    - comment: x\n---\n\nBody";
    expect(keepMistBlock(save, "---\ntitle: T\n---\n\nBody")).toBe("---\ntitle: T\n---\n\nBody");
    expect(keepMistBlock("---\nmist:\n  threads: []\n---\n\nBody", "Body")).toBe("Body");
  });
});

describe("foldThreads (rooms made before comments were wholly inline)", () => {
  it("no threads → the text as a file", () => {
    expect(foldThreads("# Hello\n\nWorld", [])).toBe("# Hello\n\nWorld");
    expect(foldThreads("# Slide", [], "title: Deck\n")).toBe("---\ntitle: Deck\n---\n\n# Slide");
  });

  it("writes each thread, its replies, highlight and resolved flag into mist:", () => {
    const threads = [
      makeThread({
        highlightText: "important section",
        replies: [{ id: "r1", author: { name: "Bob", color: "#64B5F6", colorLight: "#BBDEFB" }, text: "I'll expand this", createdAt: 1707403800000 }],
      }),
      makeThread({ id: "t2", commentText: "Done", resolved: true }),
    ];
    const out = foldThreads("text {==important section==}{>>This needs work<<}", threads);
    expect(out).toContain("---\n\ntext {==important section==}{>>This needs work<<}");
    expect(out).toContain("highlight: important section");
    expect(out).toContain("author: Bob");
    expect(out).toContain("text: I'll expand this");
    expect(out).toContain("resolved: true");
  });

  it("keeps the author's own frontmatter as written beside the block", () => {
    const md = "---\ntitle: 'Rubicon: the principles'\ntags:   [one, two]\n---\n\nBody {>>a note<<}";
    const out = foldThreads(md, [makeThread({ commentText: "a note" })]);
    expect(out).toContain("title: 'Rubicon: the principles'\ntags:   [one, two]\nmist:");
  });

  it("orders threads as the editor saved them: by place in the text, then the rest by age", () => {
    const threads = [
      makeThread({ id: "a", commentText: "Second", createdAt: 1 }),
      makeThread({ id: "b", commentText: "Gone", createdAt: 2, resolved: true }),
      makeThread({ id: "c", commentText: "First", createdAt: 3 }),
      makeThread({ id: "d", commentText: "Older gone", createdAt: 0, resolved: true }),
    ];
    const out = foldThreads("{>>First<<} and {>>Second<<}", threads);
    expect(mistThreads(out).map((t) => t.comment)).toEqual(["First", "Second", "Older gone", "Gone"]);
  });

  it("writes YAML that reads back, special characters and all", () => {
    const out = foldThreads('{>>Contains: colon, # hash, "quotes"<<}', [makeThread({ commentText: 'Contains: colon, # hash, "quotes"' })]);
    expect(mistThreads(out)[0].comment).toBe('Contains: colon, # hash, "quotes"');
  });
});
