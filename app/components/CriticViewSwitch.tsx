import { ToolbarGroup, ToolbarToggle } from "~/components/Toolbar";
import type { CriticView } from "~/lib/critic";

const VIEWS: { view: CriticView; label: string; title: string }[] = [
  { view: "suggestions", label: "Suggestions", title: "Suggested changes marked up" },
  { view: "final", label: "Final", title: "The text with every suggestion accepted" },
  { view: "original", label: "Original", title: "The text with every suggestion rejected" },
];

/**
 * How the document Preview shows suggestions, like Word's markup views. A view
 * for this reader only: it never changes the file. Floats at the top of the
 * Preview, and only on a document that holds a suggestion.
 */
export default function CriticViewSwitch({
  value,
  onChange,
}: {
  value: CriticView;
  onChange: (view: CriticView) => void;
}) {
  return (
    <div className="pointer-events-none sticky top-2 z-10 flex justify-end px-3 text-xs uppercase tracking-wider">
      <div className="pointer-events-auto bg-paper shadow-sm" role="group" aria-label="How suggestions show">
        <ToolbarGroup>
          {VIEWS.map((v) => (
            <ToolbarToggle
              key={v.view}
              active={value === v.view}
              onClick={() => onChange(v.view)}
              title={v.title}
              activeClass="bg-ink text-paper"
            >
              {v.label}
            </ToolbarToggle>
          ))}
        </ToolbarGroup>
      </div>
    </div>
  );
}
