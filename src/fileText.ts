import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { canvasGetOne, downloadFile } from "./canvas.js";
import { readCachedText, writeCachedText } from "./cache.js";
import { detectKind, extractText, type Extracted, type FileKind, type Section } from "./extract.js";

const MAX_FILE_MB = Number(process.env.QUERCUS_MAX_FILE_MB ?? 50);
const DEFAULT_MAX_CHARS = 60_000;
/** Most page images get_page_images returns in one call. */
export const MAX_PAGE_IMAGES = 5;

/** The fields of a Canvas File object that this tool uses. */
export interface CanvasFile {
  id: number;
  display_name: string;
  filename: string;
  "content-type"?: string;
  size?: number;
  url?: string;
  modified_at?: string;
  updated_at?: string;
  locked_for_user?: boolean;
  lock_explanation?: string;
  hidden_for_user?: boolean;
}

export interface LoadedText {
  doc: Extracted;
  /** Set when the text came from the local cache: when it was extracted. */
  cachedAt?: string;
}

export interface CheckedFile {
  name: string;
  /** "image" only when checkFile was called with allowImages. */
  kind: FileKind | "image";
  url: string;
  maxBytes: number;
}

/** Image formats get_page_images can show. SVG is left out: it can reference outside URLs. */
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp"]);
const IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"]);

/** True for picture files (diagrams, photos) that get_page_images can show. */
export function isImageFile(filename: string, contentType?: string): boolean {
  const ext = filename.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (ext) return IMAGE_EXTENSIONS.has(ext);
  return IMAGE_MIME_TYPES.has(contentType?.split(";")[0].trim().toLowerCase() ?? "");
}

/**
 * Checks a file's live metadata before anything is downloaded or read from the cache: supported type, not
 * locked, has a download URL, under the size limit. Shared by get_file_text and get_page_images; only
 * get_page_images passes allowImages.
 */
export function checkFile(file: CanvasFile, { allowImages = false } = {}): CheckedFile {
  const name = file.display_name || file.filename;
  let kind: FileKind | "image" | null = detectKind(file.filename || name, file["content-type"]);
  if (!kind && isImageFile(file.filename || name, file["content-type"])) {
    if (!allowImages) {
      throw new Error(`"${name}" is an image, not a document. Look at it with get_page_images (file_id "${file.id}").`);
    }
    kind = "image";
  }
  if (!kind) {
    throw new Error(
      `Unsupported file type for "${name}" (${file["content-type"] ?? "unknown type"}). ` +
        "Supported: PDF, PPTX, DOCX, HTML and plain-text files, plus PNG/JPEG/GIF/WebP/BMP images through " +
        "get_page_images. Older .ppt/.doc files must be re-saved as .pptx/.docx."
    );
  }
  if (file.locked_for_user) {
    throw new Error(`"${name}" is locked for you on Quercus. ${file.lock_explanation ?? ""}`.trim());
  }
  if (!file.url) {
    throw new Error(`Quercus did not return a download URL for "${name}" (it may be hidden or locked).`);
  }
  const maxBytes = MAX_FILE_MB * 1e6;
  if (file.size && file.size > maxBytes) {
    throw new Error(`"${name}" is ${(file.size / 1e6).toFixed(1)} MB, over the ${MAX_FILE_MB} MB limit (QUERCUS_MAX_FILE_MB).`);
  }
  return { name, kind, url: file.url, maxBytes };
}

/**
 * Returns a file's text: from the local cache when this exact version of the file was extracted before,
 * otherwise by downloading and extracting it. Lock, visibility and size checks always run first, against
 * live metadata, so a file that is now locked is never served from the cache.
 */
export async function loadFileText(file: CanvasFile): Promise<LoadedText> {
  const { name, kind, url, maxBytes } = checkFile(file);
  if (kind === "image") throw new Error(`"${name}" is an image; look at it with get_page_images.`); // unreachable without allowImages
  const key = { id: file.id, modified_at: file.modified_at ?? file.updated_at, size: file.size };
  const cached = await readCachedText(key);
  if (cached) return cached;

  const bytes = await downloadFile(url, maxBytes);
  let doc: Extracted;
  try {
    doc = await extractText(bytes, kind);
  } catch (err) {
    throw new Error(`Could not read "${name}" as ${kind.toUpperCase()}: ${(err as Error).message}`);
  }
  await writeCachedText(key, doc);
  return { doc };
}

/** Parses "3", "1-20" or "1-5,8,10-12" into a sorted list of distinct section numbers. */
export function parseRange(spec: string, max: number): number[] {
  const out = new Set<number>();
  for (const part of spec.split(",").map((p) => p.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) throw new Error(`Invalid pages value "${spec}". Use forms like "3", "1-20" or "1-5,8".`);
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : start;
    if (start < 1 || end < start) throw new Error(`Invalid range "${part}".`);
    for (let n = start; n <= Math.min(end, max); n++) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/** Compresses [1,2,3,5,7,8] into "1-3,5,7-8". */
export function formatRange(nums: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < nums.length; i++) {
    const start = nums[i];
    while (i + 1 < nums.length && nums[i + 1] === nums[i] + 1) i++;
    parts.push(start === nums[i] ? `${start}` : `${start}-${nums[i]}`);
  }
  return parts.join(",");
}

/** Renders the requested sections, stopping at maxChars and saying what to request next. */
export function renderText(
  file: CanvasFile,
  { doc, cachedAt }: LoadedText,
  pages: string | undefined,
  maxChars: number
): string {
  const total = doc.sections.length;
  const unitLower = doc.unit.toLowerCase();
  const requested = pages ? parseRange(pages, total) : doc.sections.map((s) => s.number);
  if (requested.length === 0) {
    throw new Error(`No ${unitLower}s in range "${pages}"; the file has ${total} ${unitLower}${total === 1 ? "" : "s"}.`);
  }

  const byNumber = new Map(doc.sections.map((s) => [s.number, s]));
  const shown: Section[] = [];
  let body = "";
  let cutMidSection = false;
  for (const n of requested) {
    const s = byNumber.get(n)!;
    const block = `--- ${doc.unit} ${n} ---\n${s.text || "(no text)"}\n\n`;
    if (body.length + block.length > maxChars) {
      if (shown.length === 0) {
        // A single section larger than the budget: show the start of it.
        body += block.slice(0, maxChars) + "\n[…section truncated]\n\n";
        shown.push(s);
        cutMidSection = true;
      }
      break;
    }
    body += block;
    shown.push(s);
  }

  const shownNums = shown.map((s) => s.number);
  const remaining = requested.filter((n) => !shownNums.includes(n));
  const lowText = doc.sections.filter((s) => s.lowText).map((s) => s.number);

  const header = [
    `File: ${file.display_name} (id ${file.id})`,
    `Type: ${doc.kind.toUpperCase()}, ${total} ${unitLower}${total === 1 ? "" : "s"}` +
      (file.modified_at ? `, modified ${file.modified_at}` : ""),
    ...(cachedAt
      ? [
          `Source: file checked on Quercus just now and unchanged since its text was extracted on ` +
            `${cachedAt.slice(0, 10)}, so that text was reused from the local cache instead of downloading the ` +
            "file again. It is identical to a fresh read.",
        ]
      : []),
    `Showing ${unitLower}${shownNums.length === 1 ? "" : "s"} ${formatRange(shownNums)} of ${total}` +
      (cutMidSection
        ? ` (${doc.unit} ${shownNums[0]} cut at ${maxChars} characters; raise max_chars to read all of it)`
        : ""),
  ];
  if (remaining.length) {
    header.push(`More text: call again with pages="${formatRange(remaining)}"`);
  }
  if (lowText.length) {
    const first = formatRange(lowText.slice(0, MAX_PAGE_IMAGES));
    header.push(
      `Low-text ${unitLower}s (probably scanned pages or images; their text is missing here): ${formatRange(lowText)}`,
      `To read them, look at them as images: call get_page_images with file_id "${file.id}" and pages "${first}" ` +
        `(up to ${MAX_PAGE_IMAGES} per call).`
    );
  }
  return `${header.join("\n")}\n\n${body.trimEnd()}`;
}

export function registerFileTextTool(server: McpServer): void {
  server.registerTool(
    "get_file_text",
    {
      title: "Get a file's text",
      description:
        "Download a Quercus course file and return its text, split into numbered pages (PDF), slides (PPTX, " +
        "including speaker notes) or parts (DOCX, HTML, plain text). Use `pages` to read a range of a long file. " +
        "Find file IDs with get_course_modules (items of type File have a file_id), in the linked-files list " +
        "of get_page_text, or with list_files when the course's Files tab is visible.",
      inputSchema: {
        file_id: z.string(),
        pages: z
          .string()
          .optional()
          .describe('Pages/slides/parts to return, e.g. "3", "1-20" or "1-5,8". Default: all, up to max_chars.'),
        max_chars: z
          .number()
          .int()
          .min(1000)
          .max(500_000)
          .optional()
          .describe(`Maximum characters of text to return (default ${DEFAULT_MAX_CHARS}).`),
      },
    },
    async ({ file_id, pages, max_chars }) => {
      const file = await canvasGetOne<CanvasFile>(`/files/${encodeURIComponent(file_id)}`);
      const loaded = await loadFileText(file);
      const text = renderText(file, loaded, pages, max_chars ?? DEFAULT_MAX_CHARS);
      return { content: [{ type: "text", text }] };
    }
  );
}
