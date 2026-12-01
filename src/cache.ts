/**
 * Local cache for extracted file text.
 *
 * Lecture files rarely change, but downloading and extracting a large PDF is slow. Extracted text is stored
 * per file and reused while the file's `modified_at` and size on Quercus are unchanged. The file's metadata is
 * always fetched live first, so a changed file is re-extracted automatically. Fast-changing data (due dates,
 * announcements, grades) is never cached.
 *
 * The cache holds course content, so it lives outside the repo: by default `~/.cache/quercus-mcp/`.
 * Set QUERCUS_CACHE_DIR to move it, or QUERCUS_CACHE=off to disable it.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Extracted } from "./extract.js";

/** Bump when extraction output changes, so old cached text is re-extracted. */
export const EXTRACTOR_VERSION = 1;

export interface FileKey {
  id: number;
  modified_at?: string;
  size?: number;
}

interface Entry {
  version: number;
  file_id: number;
  modified_at: string | null;
  size: number | null;
  cached_at: string;
  doc: Extracted;
}

export function cacheDir(): string | null {
  if (/^(off|false|0|no)$/i.test(process.env.QUERCUS_CACHE ?? "")) return null;
  return process.env.QUERCUS_CACHE_DIR || join(homedir(), ".cache", "quercus-mcp");
}

function entryPath(dir: string, id: number): string {
  return join(dir, "files", `${Number(id)}.json`);
}

/** Returns the cached text if it matches this exact version of the file; otherwise null. Never throws. */
export async function readCachedText(key: FileKey): Promise<{ doc: Extracted; cachedAt: string } | null> {
  const dir = cacheDir();
  if (!dir || !key.modified_at) return null;
  try {
    const entry = JSON.parse(await readFile(entryPath(dir, key.id), "utf8")) as Entry;
    const matches =
      entry.version === EXTRACTOR_VERSION &&
      entry.file_id === key.id &&
      entry.modified_at === key.modified_at &&
      entry.size === (key.size ?? null);
    return matches ? { doc: entry.doc, cachedAt: entry.cached_at } : null;
  } catch {
    return null;
  }
}

/** Stores extracted text. Failures are ignored: the cache must never break a tool call. */
export async function writeCachedText(key: FileKey, doc: Extracted): Promise<void> {
  const dir = cacheDir();
  if (!dir || !key.modified_at) return;
  try {
    const path = entryPath(dir, key.id);
    await mkdir(join(dir, "files"), { recursive: true, mode: 0o700 });
    const entry: Entry = {
      version: EXTRACTOR_VERSION,
      file_id: key.id,
      modified_at: key.modified_at,
      size: key.size ?? null,
      cached_at: new Date().toISOString(),
      doc,
    };
    // Write to a temporary file and rename, so a crash never leaves a half-written entry.
    const tmp = `${path}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(entry), { mode: 0o600 });
    await rename(tmp, path);
  } catch {
    // Ignore: a read-only or full disk just means no caching.
  }
}
