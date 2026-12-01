/**
 * Compact views of Canvas objects. Raw Canvas JSON is mostly fields Claude never needs (UUIDs, feature flags,
 * signed JWTs), which wastes context, so each tool maps its results to the fields worth reading.
 */
import { htmlToText } from "./extract.js";

// Canvas objects are loosely typed here on purpose: only a few fields are read from each.
type Raw = Record<string, any>;

/** Removes null/undefined values and empty arrays/objects, recursively. */
export function prune(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(prune).filter((v) => v !== undefined);
    return items.length ? items : undefined;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .map(([k, v]) => [k, prune(v)] as const)
      .filter(([, v]) => v !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  return value === null || value === undefined || value === "" ? undefined : value;
}

/** One pruned JSON object per line: far smaller than pretty-printed JSON, still easy to read. */
export function jsonList(items: unknown[], truncated = false): string {
  const lines = items.map((i) => JSON.stringify(prune(i) ?? {}));
  const body = lines.length ? `[\n${lines.join(",\n")}\n]` : "[]";
  return truncated ? `${body}\n\nNote: results were truncated after ${items.length} items; more exist on Quercus.` : body;
}

export function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

/** Plain text from an HTML field, cut to `max` characters. */
export function shortText(html: string | null | undefined, max: number): string | undefined {
  if (!html) return undefined;
  const text = htmlToText(html);
  return text.length > max ? `${text.slice(0, max)}…` : text || undefined;
}

const courseIdFromContext = (code: unknown) =>
  typeof code === "string" && code.startsWith("course_") ? Number(code.slice(7)) : undefined;

// ---------------------------------------------------------------------------

export function compactCourse(c: Raw) {
  const roles = [...new Set(((c.enrollments ?? []) as Raw[]).map((e) => e.type))];
  return {
    id: c.id,
    name: c.name,
    course_code: c.course_code !== c.name ? c.course_code : undefined,
    term: c.term?.name,
    roles: roles.length === 1 && roles[0] === "student" ? undefined : roles,
    course_total_hidden: c.hide_final_grades || undefined,
  };
}

export function compactAnnouncement(a: Raw) {
  return {
    id: a.id,
    course_id: courseIdFromContext(a.context_code),
    title: a.title,
    posted_at: a.posted_at,
    author: a.author?.display_name,
    message: shortText(a.message, 2000),
    attachments: ((a.attachments ?? []) as Raw[]).map((f) => ({ file_id: f.id, name: f.display_name })),
    html_url: a.html_url,
  };
}

export function compactTodo(t: Raw) {
  return {
    type: t.type,
    course_id: t.course_id,
    course: t.context_name,
    assignment: t.assignment
      ? {
          id: t.assignment.id,
          name: t.assignment.name,
          due_at: t.assignment.due_at,
          points_possible: t.assignment.points_possible,
        }
      : undefined,
    quiz: t.quiz ? { id: t.quiz.id, title: t.quiz.title, due_at: t.quiz.due_at } : undefined,
    html_url: t.html_url,
  };
}

/** Calendar events and upcoming items. Assignment entries may be nested (`assignment`) or flat. */
export function compactEvent(e: Raw) {
  const a: Raw | undefined = e.assignment ?? (e.type === "assignment" || "due_at" in e ? e : undefined);
  return {
    id: e.id,
    type: a ? "assignment" : "event",
    title: e.title ?? e.name,
    course_id: courseIdFromContext(e.context_code) ?? e.course_id,
    course: e.context_name,
    start_at: a ? undefined : e.start_at,
    end_at: a ? undefined : e.end_at,
    all_day: e.all_day || undefined,
    due_at: a?.due_at,
    points_possible: a?.points_possible,
    assignment_id: a && a !== e ? a.id : undefined,
    location: e.location_name,
    description: shortText(e.description, 300),
    html_url: e.html_url,
  };
}

export function compactFile(f: Raw) {
  return {
    id: f.id,
    name: f.display_name,
    content_type: f["content-type"],
    size: f.size,
    modified_at: f.modified_at,
    folder_id: f.folder_id,
    locked_for_user: f.locked_for_user || undefined,
    hidden_for_user: f.hidden_for_user || undefined,
  };
}

/** Module items name their ID by what reads them: file_id → get_file_text, page_url → get_page_text, … */
export function compactModuleItem(i: Raw) {
  const ids: Raw = {};
  switch (i.type) {
    case "File":
      ids.file_id = i.content_id;
      break;
    case "Page":
      ids.page_url = i.page_url;
      break;
    case "Assignment":
      ids.assignment_id = i.content_id;
      break;
    case "Quiz":
      ids.quiz_id = i.content_id;
      break;
    case "Discussion":
      ids.discussion_id = i.content_id;
      break;
    case "ExternalUrl":
    case "ExternalTool":
      ids.external_url = i.external_url;
      break;
  }
  return {
    title: i.title,
    type: i.type,
    ...ids,
    indent: i.indent || undefined,
    locked: i.content_details?.locked_for_user || undefined,
  };
}

export function compactModule(m: Raw, items: Raw[] | undefined) {
  return {
    id: m.id,
    name: m.name,
    state: m.state,
    unlock_at: m.unlock_at,
    items: (items ?? []).map(compactModuleItem),
  };
}
