import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { CanvasApiError, canvasGet, canvasGetOne } from "./canvas.js";
import {
  compactAnnouncement,
  compactCourse,
  compactEvent,
  compactFile,
  compactModule,
  compactTodo,
  jsonList,
  prune,
  textResult,
} from "./compact.js";
import { registerFileTextTool } from "./fileText.js";
import { registerPageTextTool } from "./pageText.js";
import { registerGradeTools } from "./grades.js";
import { registerAnkiTool } from "./anki.js";
import { registerFlashcardTools } from "./flashcards.js";
import { registerPageImagesTool } from "./pageImages.js";

const server = new McpServer(
  {
    name: "quercus",
    version: "1.7.1",
  },
  {
    instructions:
      "Reads the user's Quercus (Canvas) courses. Find course content with get_course_modules, then read files " +
      "with get_file_text and pages with get_page_text. When get_file_text flags low-text (scanned) pages, look " +
      "at them with get_page_images. To make flashcards: call get_flashcard_guide first and " +
      "follow it, then add the cards with add_anki_cards.",
  }
);

server.registerTool(
  "list_courses",
  {
    title: "List courses",
    description: "List the user's Quercus courses (id, name, code, term).",
    inputSchema: {
      enrollment_state: z.enum(["active", "completed", "invited_or_pending", "all"]).optional(),
    },
  },
  async ({ enrollment_state }) => {
    const courses = await canvasGet<Record<string, unknown>>("/courses", {
      params: { enrollment_state: enrollment_state ?? "active", include: ["term"], per_page: 100 },
    });
    return textResult(jsonList(courses.items.map(compactCourse), courses.truncated));
  }
);

server.registerTool(
  "list_announcements",
  {
    title: "List announcements",
    description:
      "List announcements for one or more courses, newest first, with their text. By default Quercus returns " +
      "only the last 14 days; pass start_date for older ones.",
    inputSchema: {
      course_ids: z.array(z.string()).min(1),
      start_date: z.string().optional().describe("ISO date, e.g. 2026-09-01. Default: 14 days ago."),
      end_date: z.string().optional().describe("ISO date. Default: today."),
    },
  },
  async ({ course_ids, start_date, end_date }) => {
    const context_codes = course_ids.map((id) => `course_${id}`);
    const announcements = await canvasGet<Record<string, unknown>>("/announcements", {
      params: { context_codes, start_date, end_date, per_page: 50 },
    });
    return textResult(jsonList(announcements.items.map(compactAnnouncement), announcements.truncated));
  }
);

server.registerTool(
  "list_todo",
  {
    title: "List to-do items",
    description: "List the current user's Quercus to-do items (assignments and quizzes to submit).",
    inputSchema: {},
  },
  async () => {
    const todo = await canvasGet<Record<string, unknown>>("/users/self/todo", { params: { per_page: 100 } });
    return textResult(jsonList(todo.items.map(compactTodo), todo.truncated));
  }
);

server.registerTool(
  "list_upcoming_events",
  {
    title: "List upcoming events",
    description: "List the current user's upcoming Quercus events and assignment due dates.",
    inputSchema: {},
  },
  async () => {
    const events = await canvasGet<Record<string, unknown>>("/users/self/upcoming_events");
    return textResult(jsonList(events.items.map(compactEvent), events.truncated));
  }
);

server.registerTool(
  "list_calendar_events",
  {
    title: "List calendar events",
    description: "List calendar events or assignment due dates in a date range for the given courses.",
    inputSchema: {
      course_ids: z.array(z.string()).min(1),
      start_date: z.string().describe("ISO date, e.g. 2026-09-01"),
      end_date: z.string().describe("ISO date, e.g. 2026-09-30"),
      type: z.enum(["event", "assignment"]).optional(),
    },
  },
  async ({ course_ids, start_date, end_date, type }) => {
    const context_codes = course_ids.map((id) => `course_${id}`);
    const events = await canvasGet<Record<string, unknown>>("/calendar_events", {
      params: { context_codes, start_date, end_date, type: type ?? "assignment", per_page: 100 },
    });
    return textResult(jsonList(events.items.map(compactEvent), events.truncated));
  }
);

server.registerTool(
  "list_files",
  {
    title: "List course files",
    description:
      "List files in a Quercus course (id, name, type, size, modified date); read one with get_file_text. " +
      "Many courses hide their Files tab, which makes this fail; then find files through get_course_modules " +
      "or get_page_text instead.",
    inputSchema: {
      course_id: z.string(),
    },
  },
  async ({ course_id }) => {
    try {
      const files = await canvasGet<Record<string, unknown>>(`/courses/${encodeURIComponent(course_id)}/files`, {
        params: { per_page: 100 },
      });
      return textResult(jsonList(files.items.map(compactFile), files.truncated));
    } catch (err) {
      // A rejected token is also a 401, but it is not about the Files tab: pass its message through.
      if (err instanceof CanvasApiError && !err.tokenRejected && (err.status === 401 || err.status === 403)) {
        throw new Error(
          `This course hides its Files tab from students, so its files can't be listed (Quercus returned ${err.status}). ` +
            "Its files are usually still readable: call get_course_modules, then read File items with " +
            "get_file_text (file_id) and Page items with get_page_text (page_url), which also lists the files " +
            "each page links to. Don't open Quercus in a browser; it needs the user's sign-in."
        );
      }
      throw err;
    }
  }
);

server.registerTool(
  "get_file_download_url",
  {
    title: "Get a file's download URL",
    description:
      "Resolve a Quercus file ID to its metadata and a temporary download URL. To read a file's contents, " +
      "use get_file_text instead.",
    inputSchema: {
      file_id: z.string(),
    },
  },
  async ({ file_id }) => {
    const f = await canvasGetOne<Record<string, unknown>>(`/files/${encodeURIComponent(file_id)}`);
    const view = {
      id: f.id,
      name: f.display_name,
      content_type: f["content-type"],
      size: f.size,
      modified_at: f.modified_at,
      url: f.url,
      locked_for_user: f.locked_for_user || undefined,
      lock_explanation: f.lock_explanation,
    };
    return textResult(JSON.stringify(prune(view), null, 2));
  }
);

server.registerTool(
  "get_course_modules",
  {
    title: "List course modules",
    description:
      "List the modules and their items for a Quercus course. This is the main way to find course content. " +
      "Each item carries the ID its reader needs: file_id → get_file_text, page_url → get_page_text, " +
      "assignment_id → the assignment, external_url → a site outside Quercus. Pages such as tutorial sheets or " +
      "lecture notes often link to further files.",
    inputSchema: {
      course_id: z.string(),
    },
  },
  async ({ course_id }) => {
    const id = encodeURIComponent(course_id);
    const modules = await canvasGet<Record<string, any>>(`/courses/${id}/modules`, {
      params: { include: ["items"], per_page: 100 },
    });
    // Canvas leaves out `items` when a course has too many; fetch those modules' items separately.
    const views = await Promise.all(
      modules.items.map(async (m) => {
        let items = m.items as Record<string, unknown>[] | undefined;
        if (!items && m.items_count > 0) {
          items = (await canvasGet<Record<string, unknown>>(`/courses/${id}/modules/${m.id}/items`, {
            params: { per_page: 100 },
          })).items;
        }
        return compactModule(m, items);
      })
    );
    return textResult(jsonList(views, modules.truncated));
  }
);

registerFileTextTool(server);
registerPageTextTool(server);
registerGradeTools(server);
registerAnkiTool(server);
registerFlashcardTools(server);
registerPageImagesTool(server);

const transport = new StdioServerTransport();
await server.connect(transport);
