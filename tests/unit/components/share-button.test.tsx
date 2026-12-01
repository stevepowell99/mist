import { describe, it, expect } from "vitest";
import { shareLink, deckViewLink } from "~/components/ShareButton";

const HREF = "https://m.example/docs/test-doc?k=old-key";

describe("shareLink", () => {
  it("builds a plain key link, dropping whatever the current URL carries", () => {
    expect(shareLink(HREF + "&view=split", "EK")).toBe("https://m.example/docs/test-doc?k=EK");
  });

  it("drops the query entirely when there is no key", () => {
    expect(shareLink(HREF, null)).toBe("https://m.example/docs/test-doc");
  });
});

/**
 * The deck viewer link: the same standalone /slides/:id page "Print to PDF"
 * already opens (minus print-pdf), which `resolveDoc` gates on the doc's own
 * key alone, no Google sign-in. This is what makes "Open link as preview" a
 * genuine no-sign-in link for a deck shared with anyone with the link, unlike
 * /docs/:id?view=preview which always requires a signed-in Google account the
 * Drive file's sharing grants.
 */
describe("deckViewLink", () => {
  it("points at /slides/:id with the key and no asset token", () => {
    expect(deckViewLink("https://m.example", "test-doc", "SK")).toBe("https://m.example/slides/test-doc?k=SK");
  });

  it("omits k when absent, rather than writing an empty value", () => {
    expect(deckViewLink("https://m.example", "test-doc", null)).toBe(
      "https://m.example/slides/test-doc",
    );
  });
});
