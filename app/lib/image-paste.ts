import type { EditorView } from "@codemirror/view";

/**
 * Pasting a picture into either editor (a screenshot, a copied image, an image
 * file copied in Explorer): it is uploaded into an `img/` folder beside the
 * document and `![](img/name)` goes in at the cursor. One handler and one
 * upload for the Drive room editor and the local editor alike; the route
 * (`/drive/upload`) writes through the storage facade, so the same request
 * reaches Drive or this machine's disk.
 */

/** Upload a pasted image beside the document with id `fileId`; resolves to
 *  the markdown path to reference, or null if the upload failed. */
export async function uploadImageFile(fileId: string, file: File): Promise<string | null> {
  try {
    const res = await fetch(`/drive/upload?deck=${encodeURIComponent(fileId)}`, {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { path?: string };
    return body.path ?? null;
  } catch {
    return null;
  }
}

/**
 * Paste handler: when the clipboard holds an image, upload it and insert
 * `![](path)` at the cursor. A placeholder marks the spot while the upload runs
 * and is found by text (not position), so it lands right even after concurrent
 * edits. The dispatches carry no user event, so suggest mode leaves them alone;
 * `markEdited` tells an editor whose save baseline counts only user events
 * that this is an edit all the same. Returns false for a paste with no image,
 * or into text that cannot be edited, so it falls through untouched.
 */
export function handleImagePaste(
  event: ClipboardEvent,
  view: EditorView,
  upload: ((file: File) => Promise<string | null>) | undefined,
  markEdited: () => void = () => {},
): boolean {
  if (!upload || view.state.readOnly) return false;
  const items = event.clipboardData?.items;
  if (!items) return false;
  const imageItem = Array.from(items).find((it) => it.kind === "file" && it.type.startsWith("image/"));
  const file = imageItem?.getAsFile();
  if (!file) return false;
  event.preventDefault();

  const marker = `![uploading ${Math.random().toString(36).slice(2, 8)}…]()`;
  const sel = view.state.selection.main;
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: marker },
    selection: { anchor: sel.from + marker.length },
  });
  // The dispatches carry no userEvent, so nothing here counts as a user edit and
  // the save baseline would go on re-baselining: paste an image, and the picture
  // lands in the folder while the document never saves the line referring to it.
  // Say so directly instead.
  markEdited();

  void (async () => {
    let replacement = "";
    try {
      const path = await upload(file);
      replacement = path ? `![](${path})` : "";
    } catch {
      replacement = "";
    }
    const idx = view.state.doc.toString().indexOf(marker);
    if (idx >= 0) view.dispatch({ changes: { from: idx, to: idx + marker.length, insert: replacement } });
    markEdited();
  })();
  return true;
}
