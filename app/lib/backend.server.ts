/**
 * Server-only document storage abstraction.
 *
 * A backend instance is bound to one document's storage location (a Google Drive
 * file). The relay, the import route and the folder sidebar talk to storage only
 * through this interface, so the storage details stay in one place. See
 * plans/live-collab.md.
 *
 * Folder refs are opaque strings the backend understands: a Drive folder id. The
 * sidebar passes them back to list() and parentRef() without interpreting them.
 */
import type { DriveMeta } from "~/shared/types";
import {
  type DriveEnv,
  getDriveAccessToken,
  driveRead,
  driveWrite,
  driveGetMeta,
  driveCreateFile,
  driveListFolder,
  driveListPermissions,
  type DriveGrant,
  type OverwrittenRevision,
} from "./google.server";

/** One entry in a folder listing. */
export interface BackendEntry {
  name: string;
  isFolder: boolean;
  /** Opaque handle: a folder ref to pass back to list(), or a doc ref to open(). */
  ref: string;
}

export interface DocBackend {
  /** Current text plus a version token (Drive headRevisionId), null if none. */
  read(): Promise<{ text: string; version: string | null }>;
  /** The version token alone, which costs no download: the room's poll asks
   *  this first and reads the text only once it has moved. */
  version?(): Promise<string | null>;
  /**
   * Write new text, conditional on `expectedVersion`: the version whose text
   * the caller has just checked. Returns the new version token, and any
   * revision the write replaced without that check (`overwritten`, Drive only;
   * null when it could not be told).
   */
  write(
    text: string,
    expectedVersion: string | null,
    message: string,
  ): Promise<{ version: string | null; overwritten?: OverwrittenRevision[] | null }>;

  /** Write `text` to a sibling file (a named copy in the same location), so a
   *  divergence or a pre-reload snapshot loses nothing; returns the new name.
   *  Drive only. */
  saveSibling?(text: string, tag: string): Promise<string | null>;

  // Folder navigation (Drive folders).
  /** The folder ref containing this document, the sidebar's starting point. */
  folderRef?(): string;
  /** Entries in a folder, defaulting to this document's folder. Folders first. */
  list?(folderRef?: string): Promise<BackendEntry[]>;
  /** The parent folder ref, or null at the shared root. Async for backends
   *  (Drive) that must look the parent up. */
  parentRef?(folderRef: string): string | null | Promise<string | null>;

  /** The file's own sharing, as Drive lists it (Drive only). */
  sharing?(): Promise<DriveGrant[]>;
}

/** Folders first, then files, each alphabetical (case-insensitive). */
function byFolderThenName(a: BackendEntry, b: BackendEntry): number {
  if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
  return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
}

/**
 * Drive-backed document. The relay reads and writes through one fixed identity
 * (the stored refresh token), so every method mints an access token from env.
 * Folder refs are Drive folder ids. The document's parent folder id is stored in
 * the meta at open, so folderRef() needs no call.
 */
export class DriveBackend implements DocBackend {
  constructor(
    private readonly meta: DriveMeta,
    private readonly env: DriveEnv,
  ) {}

  private token(): Promise<string> {
    return getDriveAccessToken(this.env);
  }

  async read(): Promise<{ text: string; version: string | null }> {
    return driveRead(await this.token(), this.meta.fileId);
  }

  async version(): Promise<string | null> {
    return (await driveGetMeta(await this.token(), this.meta.fileId)).version;
  }

  async write(
    text: string,
    expectedVersion: string | null,
    _message: string,
  ): Promise<{ version: string | null; overwritten?: OverwrittenRevision[] | null }> {
    // The conditional guard lives in the storage layer, so the local backend
    // can check and write in one step. A mismatch throws "changed upstream" and
    // the caller looks again (DocumentAgent.doCommit).
    return driveWrite(await this.token(), this.meta.fileId, text, expectedVersion);
  }

  /** Write `text` to a sibling `<base> (<tag> <stamp>).<ext>` in the same folder,
   *  so a divergent or about-to-be-replaced version is preserved, never lost. */
  async saveSibling(text: string, tag: string): Promise<string | null> {
    const folder = this.meta.folderId;
    if (!folder) return null;
    const orig = this.meta.name ?? this.meta.fileId;
    const dot = orig.lastIndexOf(".");
    const base = dot > 0 ? orig.slice(0, dot) : orig;
    const ext = dot > 0 ? orig.slice(dot) : ".md";
    // RFC3339 to minute, filename-safe (no colons): e.g. 2026-06-16 1432.
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "");
    const name = `${base} (${tag} ${stamp})${ext}`;
    const created = await driveCreateFile(await this.token(), folder, name, text);
    return created.name;
  }

  folderRef(): string {
    return this.meta.folderId ?? "";
  }

  async list(folderRef?: string): Promise<BackendEntry[]> {
    const folder = folderRef ?? this.folderRef();
    if (!folder) return [];
    const entries = await driveListFolder(await this.token(), folder);
    return entries
      .filter((e) => e.isFolder || /\.(md|qmd)$/i.test(e.name))
      .map((e) => ({ name: e.name, isFolder: e.isFolder, ref: e.id }))
      .sort(byFolderThenName);
  }

  async parentRef(folderRef: string): Promise<string | null> {
    if (!folderRef) return null;
    const meta = await driveGetMeta(await this.token(), folderRef);
    return meta.parents?.[0] ?? null;
  }

  /** Display name of a folder id, for the sidebar header. */
  async folderName(folderRef: string): Promise<string> {
    if (!folderRef) return "";
    try {
      return (await driveGetMeta(await this.token(), folderRef)).name;
    } catch {
      return "";
    }
  }

  async sharing(): Promise<DriveGrant[]> {
    return driveListPermissions(await this.token(), this.meta.fileId);
  }
}
