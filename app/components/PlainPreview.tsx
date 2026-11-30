import { useEffect, useMemo, useRef, useState } from "react";
import { renderDocumentHtml } from "~/lib/render-document";
import { runMermaid } from "~/lib/mermaid";
import { POS_ANCHOR_CSS } from "~/lib/source-anchors";
import { themeCss } from "~/lib/themes";
import { rawFrontmatter } from "~/lib/thread-serialization";
import { hasSuggestion, type CriticView } from "~/lib/critic";
import CriticViewSwitch from "~/components/CriticViewSwitch";
import type { BibLibrary } from "~/lib/citations";
import type { DriveMeta } from "~/shared/types";

/**
 * The rendered document, beside the plain editor.
 *
 * It reads the same string the editor holds rather than a second copy of it, and
 * it renders through the one shared chain, so nothing here can drift from the
 * Drive-side preview.
 */
export default function PlainPreview({
  markdown,
  drive,
  assetToken,
  bibLib,
  criticView,
  onCriticView,
}: {
  markdown: string;
  drive: DriveMeta | null;
  assetToken: string | null;
  bibLib: BibLibrary | null;
  criticView: CriticView;
  onCriticView: (view: CriticView) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const suggests = useMemo(() => hasSuggestion(markdown), [markdown]);

  // DOMPurify needs a DOM, and the Cloudflare Worker has none, so the render only
  // runs after hydration. Without this gate the route 500s on the server with
  // "sanitize is not a function", which reaches the user as a page that will not
  // open at all.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []); // eslint-disable-line react-hooks/set-state-in-effect

  const themeStyle = useMemo(() => themeCss(rawFrontmatter(markdown)), [markdown]);

  const html = useMemo(
    () =>
      !mounted
        ? ""
        : renderDocumentHtml(markdown, {
        drive,
        origin: typeof window !== "undefined" ? window.location.origin : "",
        driveToken: drive ? assetToken ?? "" : "",
        bibLib,
        critic: criticView,
          }),
    [mounted, markdown, drive, assetToken, bibLib, criticView],
  );

  useEffect(() => {
    void runMermaid(container.current);
  }, [html]);

  // React compares dangerouslySetInnerHTML by reference, so a fresh object every
  // render would re-set the DOM and throw away the mermaid SVGs written into it
  // afterwards. Hold it stable: the DOM is rewritten only when the HTML changes.
  const inner = useMemo(() => ({ __html: html }), [html]);

  return (
    <div className="h-full overflow-auto px-6 py-4">
      <style>{`${POS_ANCHOR_CSS}\n${themeStyle}`}</style>
      {suggests && <CriticViewSwitch value={criticView} onChange={onCriticView} />}
      <div ref={container} className="preview font-serif" dangerouslySetInnerHTML={inner} />
    </div>
  );
}
