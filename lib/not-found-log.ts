// Input rules for the public 404 logger (app/(admin)/actions/seo.ts
// logNotFound). Anyone can call that Server Action with any value, so the
// path is checked and bounded here before anything reaches the database.

export const MAX_NOT_FOUND_PATH_LENGTH = 512;
export const MAX_HEADER_LENGTH = 512;
/** New paths stop being added once the table has this many rows (counts still go up). */
export const MAX_NOT_FOUND_ROWS = 5000;

// Control characters (C0, DEL, C1) never appear in a real browser pathname.

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

/** Returns the path to record, or null if it should be ignored. */
export function normalizeNotFoundPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length > MAX_NOT_FOUND_PATH_LENGTH * 2) return null;
  let path = raw.trim();
  const cut = path.search(/[?#]/);
  if (cut !== -1) path = path.slice(0, cut);
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  if (path.length > MAX_NOT_FOUND_PATH_LENGTH) return null;
  if (CONTROL_CHARS.test(path)) return null;
  // Framework internals are never a missing page someone linked to.
  if (path.startsWith("/_next/") || path.startsWith("/api/")) return null;
  return path;
}

/** Trims a header value for storage; null when empty. */
export function clampHeader(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.replace(new RegExp(CONTROL_CHARS.source, "g"), "").slice(0, MAX_HEADER_LENGTH);
  return trimmed || null;
}
