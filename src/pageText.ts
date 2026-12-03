import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { canvasGetOne, quercusOrigin } from "./canvas.js";
import { attr, htmlToText } from "./extract.js";

/** The fields of a Canvas Page object that this tool uses. */
export interface CanvasPage {
  title: string;
  url: string;
  body?: string | null;
  updated_at?: string;
  locked_for_user?: boolean;
  lock_explanation?: string;
}

export interface PageLinks {
  files: { id: string; text: string }[];
  pages: { courseId: string; pageUrl: string; text: string }[];
  other: { href: string; text: string }[];
}

/**
 * Sorts the links in a page body into Quercus files, other Quercus pages and everything else,
 * so Claude can follow up with get_file_text / get_page_text instead of a browser.
 */
export function collectLinks(html: string, origin: string): PageLinks {
  const links: PageLinks = { files: [], pages: [], other: [] };
  const seen = new Set<string>();

  const add = (href: string | undefined, text: string) => {
    if (!href || /^(#|mailto:|javascript:)/i.test(href)) return;
    let url: URL;
    try {
      url = new URL(href, origin);
    } catch {
      return;
    }
    text = text || url.pathname.split("/").pop() || href;

    if (url.origin === origin) {
      const file = url.pathname.match(/\/files\/(\d+)/);
      if (file) {
        if (!seen.has(`f${file[1]}`)) links.files.push({ id: file[1], text });
        seen.add(`f${file[1]}`);
        return;
      }
      const page = url.pathname.match(/\/courses\/(\d+)\/pages\/([^/?#]+)/);
      if (page) {
        const key = `p${page[1]}/${page[2]}`;
        if (!seen.has(key)) links.pages.push({ courseId: page[1], pageUrl: decodeURIComponent(page[2]), text });
        seen.add(key);
        return;
      }
    }
    if (!seen.has(url.href)) links.other.push({ href: url.href, text });
    seen.add(url.href);
  };

  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const tag = `<a ${m[1]}>`;
    add(attr(tag, "href"), htmlToText(m[2]).replace(/\s+/g, " ").trim());
  }
  // Images uploaded to the course (not equation images) are files too.
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    if (/equation_image/.test(m[0])) continue;
    const src = attr(m[0], "src");
    if (src && /\/files\/\d+/.test(src)) add(src, `[image] ${attr(m[0], "alt") ?? ""}`.trim());
  }
  return links;
}

export function renderPage(courseId: string, page: CanvasPage, origin: string): string {
  const body = page.body ?? "";
  const text = htmlToText(body);
  const links = collectLinks(body, origin);

  const out = [
    `Page: ${page.title} (course ${courseId}, page_url "${page.url}")`,
    page.updated_at ? `Updated: ${page.updated_at}` : "",
    "",
    text || "(This page has no text.)",
  ];
  if (links.files.length) {
    const hasImages = links.files.some((f) => f.text.startsWith("[image]"));
    out.push(
      "",
      hasImages
        ? "Linked files (read with get_file_text, using the file_id; look at [image] files with get_page_images):"
        : "Linked files (read with get_file_text, using the file_id):"
    );
    for (const f of links.files) out.push(`- file_id ${f.id}: ${f.text}`);
  }
  if (links.pages.length) {
    out.push("", "Linked pages (read with get_page_text):");
    for (const p of links.pages) out.push(`- course_id ${p.courseId}, page_url "${p.pageUrl}": ${p.text}`);
  }
  if (links.other.length) {
    out.push("", "Other links (outside Quercus or not readable by these tools):");
    for (const o of links.other) out.push(`- ${o.text}: ${o.href}`);
  }
  return out.filter((line, i) => line !== "" || i > 1).join("\n");
}

export function registerPageTextTool(server: McpServer): void {
  server.registerTool(
    "get_page_text",
    {
      title: "Get a course page's text",
      description:
        "Read a Quercus course Page (a wiki page made in Quercus, such as tutorial sheets, lecture-notes " +
        "pages or course info) and return its text, with maths kept as LaTeX. Also lists the files and " +
        "pages it links to, so you can read those next with get_file_text or get_page_text (images: " +
        "get_page_images). Get page_url " +
        "from get_course_modules (items of type Page) or from a link; use \"front_page\" for the course home " +
        "page. Use this instead of opening Quercus in a browser, which requires the user's U of T sign-in.",
      inputSchema: {
        course_id: z.string(),
        page_url: z.string().describe('The page\'s URL slug, e.g. "tutorial-activity-sheets", or "front_page".'),
      },
    },
    async ({ course_id, page_url }) => {
      const path =
        page_url === "front_page"
          ? `/courses/${encodeURIComponent(course_id)}/front_page`
          : `/courses/${encodeURIComponent(course_id)}/pages/${encodeURIComponent(page_url)}`;
      const page = await canvasGetOne<CanvasPage>(path);
      if (page.locked_for_user) {
        throw new Error(`"${page.title}" is locked for you on Quercus. ${page.lock_explanation ?? ""}`.trim());
      }
      return { content: [{ type: "text", text: renderPage(course_id, page, quercusOrigin) }] };
    }
  );
}
