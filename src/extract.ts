import JSZip from "jszip";
import mammoth from "mammoth";
import { XMLParser } from "fast-xml-parser";
import { extractText as extractPdfText } from "unpdf";

export type FileKind = "pdf" | "pptx" | "docx" | "html" | "text";

/** One addressable unit of a file: a PDF page, a slide, or a chunk of a document. */
export interface Section {
  number: number;
  text: string;
  /** True when the section has almost no text but probably has visual content (scanned page, image slide). */
  lowText: boolean;
}

export interface Extracted {
  kind: FileKind;
  /** What a section is called in output: "Page", "Slide" or "Part". */
  unit: "Page" | "Slide" | "Part";
  sections: Section[];
}

/** Sections with fewer characters than this are flagged as low-text. */
const LOW_TEXT_CHARS = 30;
/** Target size of a "Part" when a format has no natural pages (DOCX, HTML, plain text). */
const PART_CHARS = 8000;

const EXTENSIONS: Record<string, FileKind> = {
  pdf: "pdf",
  pptx: "pptx",
  docx: "docx",
  html: "html",
  htm: "html",
  txt: "text",
  md: "text",
  csv: "text",
  tex: "text",
  py: "text",
  java: "text",
  c: "text",
  h: "text",
  cpp: "text",
  js: "text",
  ts: "text",
  r: "text",
  sql: "text",
  json: "text",
};

const MIME_TYPES: Record<string, FileKind> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "text/html": "html",
};

/** Picks an extractor from the file extension, falling back to the content type. */
export function detectKind(filename: string, contentType?: string): FileKind | null {
  const ext = filename.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (ext && EXTENSIONS[ext]) return EXTENSIONS[ext];
  const mime = contentType?.split(";")[0].trim().toLowerCase();
  if (mime && MIME_TYPES[mime]) return MIME_TYPES[mime];
  if (mime?.startsWith("text/")) return "text";
  return null;
}

export async function extractText(bytes: Uint8Array, kind: FileKind): Promise<Extracted> {
  switch (kind) {
    case "pdf":
      return { kind, unit: "Page", sections: await extractPdf(bytes) };
    case "pptx":
      return { kind, unit: "Slide", sections: await extractPptx(bytes) };
    case "docx": {
      const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
      return { kind, unit: "Part", sections: chunk(value) };
    }
    case "html":
      return { kind, unit: "Part", sections: chunk(htmlToText(new TextDecoder().decode(bytes))) };
    case "text":
      return { kind, unit: "Part", sections: chunk(new TextDecoder().decode(bytes)) };
  }
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

async function extractPdf(bytes: Uint8Array): Promise<Section[]> {
  // pdf.js takes ownership of (detaches) the buffer it is given, so pass a copy.
  const { text } = await extractPdfText(new Uint8Array(bytes), { mergePages: false });
  return text.map((pageText, i) => {
    const clean = tidy(pageText);
    return { number: i + 1, text: clean, lowText: clean.length < LOW_TEXT_CHARS };
  });
}

// ---------------------------------------------------------------------------
// PPTX
// ---------------------------------------------------------------------------

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "" });

const REL_NOTES = "/notesSlide";
export const REL_IMAGE = "/image";
const REL_DIAGRAM_DATA = "/diagramData";

export interface Relationship {
  Id: string;
  Type: string;
  Target: string;
}

export async function readRels(zip: JSZip, path: string): Promise<Relationship[]> {
  const file = zip.file(path);
  if (!file) return [];
  const parsed = xml.parse(await file.async("string"));
  const rels = parsed?.Relationships?.Relationship ?? [];
  return Array.isArray(rels) ? rels : [rels];
}

/** Resolves a relationship Target (relative to `fromDir`) to a zip path. */
export function resolvePath(fromDir: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = fromDir.split("/").filter(Boolean);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

/** Slide paths in presentation order (not file-name order, which changes when slides are moved). */
export async function slideOrder(zip: JSZip): Promise<string[]> {
  const presFile = zip.file("ppt/presentation.xml");
  if (presFile) {
    const pres = xml.parse(await presFile.async("string"));
    let ids = pres?.["p:presentation"]?.["p:sldIdLst"]?.["p:sldId"] ?? [];
    if (!Array.isArray(ids)) ids = [ids];
    const rels = await readRels(zip, "ppt/_rels/presentation.xml.rels");
    const byId = new Map(rels.map((r) => [r.Id, r.Target]));
    const ordered = (ids as Record<string, string>[])
      .map((s) => byId.get(s["r:id"]))
      .filter((t): t is string => !!t)
      .map((t) => resolvePath("ppt", t))
      .filter((p) => zip.file(p));
    if (ordered.length) return ordered;
  }
  // Fallback: numeric order of ppt/slides/slideN.xml.
  return Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)![1]) - Number(b.match(/(\d+)\.xml$/)![1]));
}

async function extractPptx(bytes: Uint8Array): Promise<Section[]> {
  const zip = await JSZip.loadAsync(bytes);
  const slides = await slideOrder(zip);
  const sections: Section[] = [];

  for (const [i, slidePath] of slides.entries()) {
    const slideXml = await zip.file(slidePath)!.async("string");
    const dir = slidePath.slice(0, slidePath.lastIndexOf("/"));
    const name = slidePath.slice(slidePath.lastIndexOf("/") + 1);
    const rels = await readRels(zip, `${dir}/_rels/${name}.rels`);

    const body = drawingMlText(slideXml);

    // SmartArt text lives in separate diagram data parts.
    const smartArt: string[] = [];
    for (const rel of rels.filter((r) => r.Type.endsWith(REL_DIAGRAM_DATA))) {
      const f = zip.file(resolvePath(dir, rel.Target));
      if (f) smartArt.push(drawingMlText(await f.async("string")));
    }

    let notes = "";
    const notesRel = rels.find((r) => r.Type.endsWith(REL_NOTES));
    if (notesRel) {
      const f = zip.file(resolvePath(dir, notesRel.Target));
      if (f) notes = notesText(await f.async("string"));
    }

    const hasImage = rels.some((r) => r.Type.endsWith(REL_IMAGE));
    const parts = [body, ...smartArt].filter(Boolean);
    if (notes) parts.push(`[Speaker notes]\n${notes}`);
    const text = tidy(parts.join("\n"));
    const visibleChars = tidy([body, ...smartArt].join("\n")).length;

    sections.push({ number: i + 1, text, lowText: hasImage && visibleChars < LOW_TEXT_CHARS });
  }
  return sections;
}

/** Text of a DrawingML part: one line per <a:p>, indented by bullet level. */
function drawingMlText(source: string): string {
  const lines: string[] = [];
  source = source.replace(/<a:br\b[^>]*\/>/g, "<a:t>\n</a:t>");
  for (const para of source.match(/<a:p>[\s\S]*?<\/a:p>|<a:p [\s\S]*?<\/a:p>/g) ?? []) {
    const runs = [...para.matchAll(/<a:t>([^<]*)<\/a:t>|<a:t [^>]*>([^<]*)<\/a:t>/g)].map((m) => m[1] ?? m[2] ?? "");
    const text = decodeEntities(runs.join("")).trim();
    if (!text) continue;
    const lvl = Number(para.match(/<a:pPr[^>]*\blvl="(\d+)"/)?.[1] ?? 0);
    lines.push("  ".repeat(lvl) + text);
  }
  return lines.join("\n");
}

/** Speaker notes: only the body placeholder (skips slide-number and slide-image placeholders). */
function notesText(source: string): string {
  const shapes = source.match(/<p:sp>[\s\S]*?<\/p:sp>/g) ?? [];
  return shapes
    .filter((sp) => /<p:ph[^>]*type="body"/.test(sp))
    .map(drawingMlText)
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e: string) => {
    const lower = e.toLowerCase();
    if (lower.startsWith("#x")) return String.fromCodePoint(parseInt(lower.slice(2), 16));
    if (lower.startsWith("#")) return String.fromCodePoint(parseInt(lower.slice(1), 10));
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }[lower] ?? _;
  });
}

export function htmlToText(html: string): string {
  // Canvas equation-editor images: keep the LaTeX, which is the only copy of the maths. It is swapped for
  // a placeholder until tags are stripped, since LaTeX like "x < 2" would otherwise look like a tag.
  const equations: string[] = [];
  const text = decodeEntities(
    html
      .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
      .replace(/<img\b[^>]*>/gi, (img) => {
        const latex = attr(img, "data-equation-content") ?? attr(img, "alt")?.replace(/^LaTeX:\s*/i, "");
        if (!/equation_image/.test(img) || !latex) return "";
        equations.push(latex);
        return ` \u0000${equations.length - 1}\u0000 `;
      })
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/t[dh]>/gi, " | ")
      .replace(/<\/(p|div|li|h[1-6]|tr|section|article|table|ul|ol|blockquote|pre)>/gi, "\n")
      .replace(/<h[1-6][^>]*>/gi, "\n")
      .replace(/<li[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, "")
  );
  return tidy(
    text
      .replace(/(\S)[ \t]{2,}/g, "$1 ") // collapse inner runs of spaces, keep leading indentation
      .replace(/[ \t]*\|[ \t]*(\n|$)/g, "$1") // drop the trailing cell separator on table rows
      .replace(/\u0000(\d+)\u0000/g, (_, i: string) => `$${equations[Number(i)]}$`)
  );
}

/** Reads one attribute from an HTML tag string, entity-decoded. */
export function attr(tag: string, name: string): string | undefined {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i"));
  return m ? decodeEntities(m[2] ?? m[3]) : undefined;
}

/** Normalises line endings and trims runs of blank lines and trailing spaces. */
function tidy(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Splits unpaged text into ~PART_CHARS parts on paragraph boundaries. */
function chunk(raw: string): Section[] {
  const text = tidy(raw);
  const parts: string[] = [];
  let current = "";
  for (const para of text.split(/\n\n+/)) {
    if (current && current.length + para.length + 2 > PART_CHARS) {
      parts.push(current);
      current = "";
    }
    current = current ? `${current}\n\n${para}` : para;
  }
  if (current || parts.length === 0) parts.push(current);
  return parts.map((t, i) => ({ number: i + 1, text: t, lowText: false }));
}
