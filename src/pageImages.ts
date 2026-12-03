import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Image } from "@napi-rs/canvas";
import JSZip from "jszip";
import { getDocumentProxy, renderPageAsImage } from "unpdf";
import { z } from "zod";
import { canvasGetOne, downloadFile } from "./canvas.js";
import { REL_IMAGE, readRels, resolvePath, slideOrder } from "./extract.js";
import { type CanvasFile, MAX_PAGE_IMAGES, checkFile, formatRange, parseRange } from "./fileText.js";

/** Longest side of a returned image, in pixels. Claude scales larger images down to about this size anyway. */
const MAX_SIDE = 1568;
/** JPEG quality (0-100). Keeps scans small enough for MCP clients while text stays sharp. */
const JPEG_QUALITY = 85;
/** Picture formats Claude cannot read and the canvas library cannot decode (old Office vector formats). */
const VECTOR_FORMATS = new Set(["emf", "wmf", "emz", "wmz"]);

type CanvasModule = typeof import("@napi-rs/canvas");
let canvasModule: Promise<CanvasModule> | undefined;

/** Loads the native canvas library on first use, so the rest of the server still runs if it is missing. */
function loadCanvas(): Promise<CanvasModule> {
  canvasModule ??= import("@napi-rs/canvas").catch((err: Error) => {
    canvasModule = undefined;
    throw new Error(
      `Page images need the @napi-rs/canvas package, which failed to load (${err.message}). ` +
        "Run npm install in the quercus-mcp folder."
    );
  });
  return canvasModule;
}

/** One requested page or slide: an image, or a note saying why there is none. */
export interface PageImage {
  number: number;
  jpeg?: Buffer;
  note?: string;
}

/** Draws an image onto a white background, scaled down to MAX_SIDE, and encodes it as JPEG. */
async function toJpeg(canvas: CanvasModule, img: Image): Promise<Buffer> {
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const c = canvas.createCanvas(w, h);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return c.encode("jpeg", JPEG_QUALITY);
}

/** Renders whole PDF pages. */
async function pdfImages(bytes: Uint8Array, pages: string): Promise<{ total: number; requested: number[]; images: PageImage[] }> {
  // pdf.js takes ownership of (detaches) the buffer it is given, so pass a copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  try {
    const total = pdf.numPages;
    const requested = parseRange(pages, total);
    const images: PageImage[] = [];
    for (const n of requested.slice(0, MAX_PAGE_IMAGES)) {
      const page = await pdf.getPage(n);
      const { width, height } = page.getViewport({ scale: 1 });
      const scale = Math.min(MAX_SIDE / Math.max(width, height), 4);
      const data = await renderPageAsImage(pdf, n, {
        canvasImport: loadCanvas,
        scale,
        format: "jpeg",
        quality: JPEG_QUALITY / 100,
      });
      images.push({ number: n, jpeg: Buffer.from(data) });
    }
    return { total, requested, images };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/**
 * Returns the picture placed on each PPTX slide (a scanned slide is usually one picture). When a slide has
 * several, the largest is returned. Slide text is not drawn: get_file_text already returns it.
 */
async function pptxImages(bytes: Uint8Array, pages: string): Promise<{ total: number; requested: number[]; images: PageImage[] }> {
  const zip = await JSZip.loadAsync(bytes);
  const slides = await slideOrder(zip);
  const total = slides.length;
  const requested = parseRange(pages, total);
  const images: PageImage[] = [];
  for (const n of requested.slice(0, MAX_PAGE_IMAGES)) {
    const slidePath = slides[n - 1];
    const dir = slidePath.slice(0, slidePath.lastIndexOf("/"));
    const name = slidePath.slice(slidePath.lastIndexOf("/") + 1);
    const rels = (await readRels(zip, `${dir}/_rels/${name}.rels`)).filter((r) => r.Type.endsWith(REL_IMAGE));
    const paths = [...new Set(rels.map((r) => resolvePath(dir, r.Target)))].filter((p) => zip.file(p));

    let best: Image | undefined;
    let vector = 0;
    let broken = 0;
    for (const path of paths) {
      const ext = path.toLowerCase().split(".").pop() ?? "";
      if (VECTOR_FORMATS.has(ext)) {
        vector++;
        continue;
      }
      try {
        const canvas = await loadCanvas();
        // Always pass bytes: loadImage treats a string as a URL or file path.
        const img = await canvas.loadImage(await zip.file(path)!.async("nodebuffer"));
        if (!best || img.width * img.height > best.width * best.height) best = img;
      } catch (err) {
        if ((err as Error).message.includes("@napi-rs/canvas")) throw err;
        broken++;
      }
    }

    if (best) {
      const notes: string[] = [];
      if (paths.length > 1) notes.push(`slide has ${paths.length} pictures; showing the largest`);
      images.push({ number: n, jpeg: await toJpeg(await loadCanvas(), best), note: notes.join("; ") || undefined });
    } else if (vector) {
      images.push({
        number: n,
        note: "its picture is in an old Office vector format (EMF/WMF) that cannot be shown. Ask the user to " +
          "export the deck as PDF from PowerPoint, or to describe the slide.",
      });
    } else if (broken) {
      images.push({ number: n, note: "its picture could not be decoded." });
    } else {
      images.push({ number: n, note: "it has no picture; its text (if any) is in get_file_text." });
    }
  }
  return { total, requested, images };
}

/** An image file (a diagram or photo uploaded to the course), returned as one JPEG. */
async function imageFileResult(file: CanvasFile, bytes: Uint8Array) {
  const name = file.display_name || file.filename;
  const canvas = await loadCanvas();
  let img: Image;
  try {
    // Always pass bytes: loadImage treats a string as a URL or file path.
    img = await canvas.loadImage(Buffer.from(bytes));
  } catch (err) {
    throw new Error(`Could not decode the image "${name}": ${(err as Error).message}`);
  }
  const format = (file.filename || name).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]?.toUpperCase() ?? "image";
  const header = [
    `File: ${name} (id ${file.id})`,
    `Type: image (${format === "JPG" ? "JPEG" : format}), ${img.width}x${img.height} px`,
    `Showing it as JPEG, at most ${MAX_SIDE} px on the longest side`,
  ];
  return {
    content: [
      { type: "text" as const, text: header.join("\n") },
      { type: "image" as const, data: (await toJpeg(canvas, img)).toString("base64"), mimeType: "image/jpeg" },
    ],
  };
}

export function registerPageImagesTool(server: McpServer): void {
  server.registerTool(
    "get_page_images",
    {
      title: "Get page images",
      description:
        "Show pages of a Quercus PDF, or the picture on PPTX slides, as images, so you can read scanned pages, " +
        "handwriting, equations and diagrams that get_file_text cannot extract. Use it for the low-text pages " +
        `get_file_text lists. Returns at most ${MAX_PAGE_IMAGES} images per call, and each costs about 1,500 ` +
        "tokens, so request only the pages you need. Also shows image files (PNG, JPEG, GIF, WebP, BMP), such " +
        "as the [image] files get_page_text lists; `pages` is not needed for those. DOCX, HTML and text files " +
        "have no pages to show.",
      inputSchema: {
        file_id: z.string(),
        pages: z
          .string()
          .optional()
          .describe(
            `Pages or slides, e.g. "4" or "2,5-7". Required for PDF and PPTX; at most ${MAX_PAGE_IMAGES} are ` +
              "returned per call. Leave out for an image file."
          ),
      },
    },
    async ({ file_id, pages }) => {
      const file = await canvasGetOne<CanvasFile>(`/files/${encodeURIComponent(file_id)}`);
      const { name, kind, url, maxBytes } = checkFile(file, { allowImages: true });
      if (kind === "image") return imageFileResult(file, await downloadFile(url, maxBytes));
      if (kind !== "pdf" && kind !== "pptx") {
        throw new Error(
          `"${name}" is a ${kind.toUpperCase()} file, which has no fixed pages to show as images. ` +
            "get_page_images works on PDF and PPTX files; read this file with get_file_text."
        );
      }

      if (!pages) {
        throw new Error(
          `"${name}" is a ${kind.toUpperCase()} file: say which pages to show, e.g. pages "1" or "2-4" ` +
            `(at most ${MAX_PAGE_IMAGES} per call). get_file_text lists its low-text pages.`
        );
      }
      const bytes = await downloadFile(url, maxBytes);
      let result: Awaited<ReturnType<typeof pdfImages>>;
      try {
        result = kind === "pdf" ? await pdfImages(bytes, pages) : await pptxImages(bytes, pages);
      } catch (err) {
        const msg = (err as Error).message;
        if (/Invalid (pages value|range)|@napi-rs\/canvas/.test(msg)) throw err;
        throw new Error(`Could not draw "${name}" as ${kind.toUpperCase()}: ${msg}`);
      }

      const { total, requested, images } = result;
      const unit = kind === "pdf" ? "Page" : "Slide";
      const unitLower = unit.toLowerCase();
      if (requested.length === 0) {
        throw new Error(`No ${unitLower}s in range "${pages}"; the file has ${total} ${unitLower}${total === 1 ? "" : "s"}.`);
      }
      const shown = images.map((i) => i.number);
      const remaining = requested.filter((n) => !shown.includes(n));

      const header = [
        `File: ${file.display_name} (id ${file.id})`,
        `Type: ${kind.toUpperCase()}, ${total} ${unitLower}${total === 1 ? "" : "s"}`,
        `Showing ${unitLower} image${shown.length === 1 ? "" : "s"} ${formatRange(shown)} ` +
          `(JPEG, at most ${MAX_SIDE} px on the longest side)`,
      ];
      if (kind === "pptx") {
        header.push("Each slide image is the picture placed on the slide; the slide's own text is in get_file_text.");
      }
      if (remaining.length) header.push(`More: call again with pages="${formatRange(remaining)}"`);

      const content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[] = [
        { type: "text", text: header.join("\n") },
      ];
      for (const img of images) {
        const label = `--- ${unit} ${img.number} ---`;
        if (img.jpeg) {
          content.push({ type: "text", text: img.note ? `${label} (${img.note})` : label });
          content.push({ type: "image", data: img.jpeg.toString("base64"), mimeType: "image/jpeg" });
        } else {
          content.push({ type: "text", text: `${label}\nNo image: ${img.note}` });
        }
      }
      return { content };
    }
  );
}
