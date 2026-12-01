import { describe, it, expect } from "vitest";
import {
  textThreads,
  threadAt,
  threadRange,
  commentNote,
  replyChange,
  resolveChange,
  insertCommentChange,
} from "~/lib/cm-comments";

function applyChanges(text: string, changes: { from: number; to: number; insert: string }[]): string {
  // apply on original offsets, right-to-left so earlier offsets stay valid
  let out = text;
  for (const c of [...changes].sort((a, b) => b.from - a.from)) {
    out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  }
  return out;
}

describe("textThreads", () => {
  it("reads a point comment as a thread of one note", () => {
    const [t, ...rest] = textThreads("hello {>>Ann: a note<<} world");
    expect(rest).toHaveLength(0);
    expect(t.highlight).toBeNull();
    expect(t.notes.map((n) => n.text)).toEqual(["Ann: a note"]);
  });

  it("pairs the first note with the highlight straight before it", () => {
    const text = "see {==this bit==}{>>fix it<<} now";
    const [t] = textThreads(text);
    expect(t.highlight?.text).toBe("this bit");
    expect(text.slice(t.from, t.to)).toBe("{==this bit==}{>>fix it<<}");
  });

  it("reads notes written straight after one another as replies", () => {
    const text = "x {==cat==}{>>Ann: which?<<}{>>Bob: the grey one<<} y {>>Cy: apart<<}";
    const threads = textThreads(text);
    expect(threads).toHaveLength(2);
    expect(threads[0].notes.map((n) => n.text)).toEqual(["Ann: which?", "Bob: the grey one"]);
    expect(threads[1].notes.map((n) => n.text)).toEqual(["Cy: apart"]);
  });

  it("gives a thread the same id after a reply and after edits elsewhere", () => {
    const before = "x {==cat==}{>>Ann: q<<} y";
    const [a] = textThreads(before);
    const replied = applyChanges(before, replyChange(a, "Bob: a").changes);
    const [b] = textThreads("PREFIX " + replied);
    expect(b.id).toBe(a.id);
    expect(b.from).toBe(a.from + "PREFIX ".length);
  });

  it("tells apart two threads that say the same", () => {
    const [a, b] = textThreads("{>>same<<} and {>>same<<}");
    expect(a.id).not.toBe(b.id);
  });
});

describe("threadAt and threadRange", () => {
  const text = "the {==cat==}{>>q<<}{>>r<<} sat";
  const [t] = textThreads(text);

  it("finds the thread from its highlight or any of its notes", () => {
    expect(threadAt([t], text.indexOf("cat"))?.id).toBe(t.id);
    expect(threadAt([t], text.indexOf("r<<"))?.id).toBe(t.id);
    expect(threadAt([t], text.indexOf("sat"))).toBeNull();
  });

  it("tints the highlighted words, or the note for a point comment", () => {
    const r = threadRange(t);
    expect(text.slice(r.from, r.to)).toBe("cat");
    const point = "a {>>note<<} b";
    const p = threadRange(textThreads(point)[0]);
    expect(point.slice(p.from, p.to)).toBe("{>>note<<}");
  });
});

describe("commentNote", () => {
  it("puts the writer's name first and the words on one line", () => {
    expect(commentNote("Ann", "two\nlines")).toBe("Ann: two lines");
  });

  it("writes the words alone when there is no name", () => {
    expect(commentNote("", "  just this ")).toBe("just this");
  });

  it("breaks up a closing marker inside the words, so the note does not end early", () => {
    const text = `{>>${commentNote("Ann", "a <<} b")}<<}`;
    expect(textThreads(text)[0].notes[0].text).toBe("Ann: a << } b");
  });
});

describe("replyChange and resolveChange", () => {
  it("adds a reply straight after the last note", () => {
    const text = "a {>>Ann: q<<}{>>Bob: r<<} b";
    const [t] = textThreads(text);
    expect(applyChanges(text, replyChange(t, "Cy: s").changes)).toBe("a {>>Ann: q<<}{>>Bob: r<<}{>>Cy: s<<} b");
  });

  it("deletes a point thread, replies and all", () => {
    const text = "a{>>q<<}{>>r<<}b";
    expect(applyChanges(text, resolveChange(textThreads(text)[0]))).toBe("ab");
  });

  it("unwraps the highlight, keeping the words", () => {
    const text = "the {==cat==}{>>q<<}{>>r<<} sat";
    expect(applyChanges(text, resolveChange(textThreads(text)[0]))).toBe("the cat sat");
  });
});

describe("insertCommentChange", () => {
  it("inserts a point comment at the cursor", () => {
    const r = insertCommentChange("ab", 1, 1, "note");
    expect(applyChanges("ab", r.changes)).toBe("a{>>note<<}b");
  });

  it("wraps a selection as highlight + comment", () => {
    const r = insertCommentChange("the cat sat", 4, 7, "which cat?");
    expect(applyChanges("the cat sat", r.changes)).toBe("the {==cat==}{>>which cat?<<} sat");
  });

  it("never wraps a selection that crosses other markup: a point comment follows it", () => {
    const text = "one {--two--} three";
    // "e {--tw": starts in plain text, ends inside the deletion
    const r = insertCommentChange(text, 2, 9, "n");
    expect(applyChanges(text, r.changes)).toBe("one {--two--}{>>n<<} three");
    // a selection wholly containing the deletion
    const r2 = insertCommentChange(text, 0, text.length, "n");
    expect(applyChanges(text, r2.changes)).toBe("one {--two--} three{>>n<<}");
  });

  it("moves a point comment out of a span, and keeps it apart from a thread it lands after", () => {
    const inAddition = "a{++bcd++}e";
    expect(applyChanges(inAddition, insertCommentChange(inAddition, 5, 5, "n").changes)).toBe("a{++bcd++}{>>n<<}e");
    const pair = "the {==cat==}{>>q<<} sat";
    // cursor inside the highlight: the new comment goes after the thread, as a
    // thread of its own rather than a reply to it
    const out = applyChanges(pair, insertCommentChange(pair, 8, 8, "n").changes);
    expect(out).toBe("the {==cat==}{>>q<<} {>>n<<} sat");
    expect(textThreads(out)).toHaveLength(2);
  });
});
