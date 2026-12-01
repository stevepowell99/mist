import { useState, useRef, useEffect } from "react";

/**
 * Shown on first visit to ask the reader for a name or initials, used for their
 * cursor label and to sign their comments. Dismissable; if skipped, a generated
 * name is kept for the cursor, comments go unsigned, and the prompt does not
 * return. Both editors show it (`useUserIdentity`), so it takes props.
 */
export default function NamePrompt({
  needsName,
  setUserName,
  dismissNamePrompt,
}: {
  needsName: boolean;
  setUserName: (name: string) => void;
  dismissNamePrompt: () => void;
}) {
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (needsName) inputRef.current?.focus();
  }, [needsName]);

  if (!needsName) return null;

  function save() {
    if (value.trim()) setUserName(value.trim());
    else dismissNamePrompt();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4">
      <div className="w-full max-w-sm border border-border bg-paper p-6 shadow-lg">
        <h2 className="mb-1 text-lg font-medium">Your name or initials</h2>
        <p className="mb-4 text-sm text-muted">
          Shown on your cursor and against any comments or suggestions you make.
        </p>
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
          }}
          placeholder="e.g. SP or Steve Powell"
          maxLength={40}
          className="mb-4 w-full border border-border bg-transparent px-3 py-2 outline-none focus:border-ink"
          aria-label="Your name or initials"
        />
        <div className="flex justify-end gap-2">
          <button
            onClick={dismissNamePrompt}
            className="cursor-pointer px-3 py-1.5 text-sm text-muted transition-colors hover:text-ink"
          >
            Skip
          </button>
          <button
            onClick={save}
            className="cursor-pointer bg-ink px-4 py-1.5 text-sm text-paper transition-opacity hover:opacity-80"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}
