// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { openExternalLink } from "~/lib/external-links";
import { deckRuntimeScript } from "~/lib/slides-runtime";

// The deck runs the function's own source text, so test that copy too.
const deckCopy = new Function(`return ${openExternalLink.toString()}`)() as typeof openExternalLink;

/** Click the `[data-hit]` element (else the first one) and return the anchor
 *  the click was on, if any, as the browser would then follow it. */
function clickOn(html: string, init: MouseEventInit, handler: typeof openExternalLink, cancel = false) {
  document.body.innerHTML = html;
  const target = document.body.querySelector("[data-hit]") ?? document.body.firstElementChild!;
  const block = (e: Event) => e.preventDefault();
  // Stop jsdom attempting the navigation; capture, so it runs ahead of the rule
  // only when the test wants a click that is already cancelled.
  if (cancel) document.addEventListener("click", block, true);
  document.addEventListener("click", handler);
  document.addEventListener("click", block);
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }));
  document.removeEventListener("click", handler);
  document.removeEventListener("click", block);
  document.removeEventListener("click", block, true);
  return target.closest("a");
}

describe("openExternalLink", () => {
  for (const [name, handler] of [["app", openExternalLink], ["deck copy", deckCopy]] as const) {
    describe(name, () => {
      it("sends a link to another site to a new tab, without opener or referrer", () => {
        const a = clickOn(`<p><a href="https://example.com/x"><b data-hit>words</b></a></p>`, {}, handler);
        expect(a?.target).toBe("_blank");
        expect(a?.rel).toBe("noopener noreferrer");
      });

      it("leaves a modified click to the browser", () => {
        for (const mod of ["ctrlKey", "metaKey", "shiftKey", "altKey"]) {
          expect(clickOn(`<a href="https://example.com/">x</a>`, { [mod]: true }, handler)?.target).toBe("");
        }
      });

      it("leaves a link within gmist, a fragment, mailto, and a link with its own target", () => {
        for (const html of [
          `<a href="${location.origin}/docs/abc">x</a>`,
          `<a href="/docs/abc">x</a>`,
          `<a href="#heading">x</a>`,
          `<a href="mailto:someone@example.com">x</a>`,
        ]) {
          expect(clickOn(html, {}, handler)?.target).toBe("");
        }
        expect(clickOn(`<a href="https://example.com/" target="other">x</a>`, {}, handler)?.target).toBe("other");
        expect(clickOn(`<span>not a link</span>`, {}, handler)).toBeNull();
      });

      it("leaves a click another handler has already cancelled", () => {
        expect(clickOn(`<a href="https://example.com/">x</a>`, {}, handler, true)?.target).toBe("");
      });
    });
  }

  it("is installed by the deck runtime", () => {
    const script = deckRuntimeScript({ slideNumber: "false", navigationMode: "default", separateFragments: false });
    expect(script).toContain(`document.addEventListener('click', ${openExternalLink.toString()});`);
  });
});
