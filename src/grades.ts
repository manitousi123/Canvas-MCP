import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { canvasGet, canvasGetOne } from "./canvas.js";
import { htmlToText } from "./extract.js";

// ---------------------------------------------------------------------------
// Canvas shapes (only the fields used here)
// ---------------------------------------------------------------------------

/** The current user's submission, as returned with `include[]=submission`. */
export interface CanvasSubmission {
  score?: number | null;
  grade?: string | null;
  submitted_at?: string | null;
  graded_at?: string | null;
  posted_at?: string | null;
  workflow_state?: string;
  late?: boolean;
  missing?: boolean;
  excused?: boolean | null;
}

export interface CanvasAssignment {
  id: number;
  name: string;
  description?: string | null;
  due_at?: string | null;
  unlock_at?: string | null;
  lock_at?: string | null;
  points_possible?: number | null;
  grading_type?: string;
  assignment_group_id?: number;
  submission_types?: string[];
  published?: boolean;
  locked_for_user?: boolean;
  omit_from_final_grade?: boolean;
  post_manually?: boolean;
  html_url?: string;
  quiz_id?: number;
  submission?: CanvasSubmission;
}

export interface CanvasAssignmentGroup {
  id: number;
  name: string;
  position?: number;
  group_weight?: number | null;
  rules?: { drop_lowest?: number; drop_highest?: number; never_drop?: number[] } | null;
}

interface CanvasCourse {
  id: number;
  name: string;
  hide_final_grades?: boolean;
  apply_assignment_group_weights?: boolean;
}

interface CanvasEnrollment {
  course_id: number;
  course_section_id?: number;
  type?: string;
  enrollment_state?: string;
  grades?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Submission status
// ---------------------------------------------------------------------------

export type ScoreStatus = "graded" | "excused" | "missing" | "submitted" | "no score visible";

/** A plain-language status for the user's own submission. Never uses course-wide flags. */
export function submissionStatus(sub: CanvasSubmission | undefined): { status: ScoreStatus; detail: string } {
  if (!sub) return { status: "no score visible", detail: "no submission data" };
  const late = sub.late ? ", late" : "";
  if (sub.excused) return { status: "excused", detail: "excused" };
  if (sub.score !== null && sub.score !== undefined) return { status: "graded", detail: `graded${late}` };
  if (sub.missing) return { status: "missing", detail: "missing" };
  if (sub.submitted_at) {
    return { status: "submitted", detail: `submitted ${sub.submitted_at.slice(0, 10)}${late}, no score yet` };
  }
  return { status: "no score visible", detail: "no score visible (not graded yet, or not posted yet)" };
}

function formatPoints(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function pct(earned: number, possible: number): string {
  return possible > 0 ? `${((earned / possible) * 100).toFixed(1)}%` : "n/a";
}

// ---------------------------------------------------------------------------
// get_my_scores
// ---------------------------------------------------------------------------

interface GroupTotal {
  group: CanvasAssignmentGroup;
  earned: number;
  possible: number;
  counted: number;
}

export function renderScores(
  course: CanvasCourse,
  groups: CanvasAssignmentGroup[],
  assignments: CanvasAssignment[],
  truncated: boolean
): string {
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const totals = new Map<number, GroupTotal>();
  const unknownGroup: CanvasAssignmentGroup = { id: -1, name: "(no group)" };

  const rows: string[] = [];
  let earned = 0;
  let possible = 0;
  let graded = 0;
  const counts: Record<ScoreStatus, number> = {
    graded: 0,
    excused: 0,
    missing: 0,
    submitted: 0,
    "no score visible": 0,
  };

  for (const a of assignments) {
    const group = groupById.get(a.assignment_group_id ?? -1) ?? unknownGroup;
    const { status, detail } = submissionStatus(a.submission);
    counts[status]++;
    const pts = a.points_possible ?? 0;
    const score = a.submission?.score;

    let scoreText = `–/${formatPoints(pts)}`;
    if (status === "graded" && score !== null && score !== undefined) {
      scoreText = `${formatPoints(score)}/${formatPoints(pts)}`;
      if (pts > 0) scoreText += ` (${pct(score, pts)})`;
      const grade = a.submission?.grade;
      if (grade && a.grading_type && a.grading_type !== "points" && grade !== String(score)) scoreText += ` [${grade}]`;
    }

    const notes: string[] = [];
    if (a.omit_from_final_grade) notes.push("not counted in final grade");
    if (a.due_at) notes.push(`due ${a.due_at.slice(0, 10)}`);
    rows.push(
      `| ${a.name.replace(/\|/g, "/")} | ${group.name.replace(/\|/g, "/")} | ${scoreText} | ${detail}` +
        `${notes.length ? `; ${notes.join("; ")}` : ""} |`
    );

    if (status === "graded" && score !== null && score !== undefined && !a.omit_from_final_grade && pts > 0) {
      earned += score;
      possible += pts;
      graded++;
      const t = totals.get(group.id) ?? { group, earned: 0, possible: 0, counted: 0 };
      t.earned += score;
      t.possible += pts;
      t.counted++;
      totals.set(group.id, t);
    }
  }

  const out: string[] = [`Scores for ${course.name} (course ${course.id})`, ""];

  if (course.hide_final_grades) {
    out.push(
      "Note: the instructor hides the course total from students, so Quercus gives no official overall grade. " +
        "The totals below are computed only from the individual scores you can see."
    );
  }
  out.push(
    `Graded and counted: ${graded} item${graded === 1 ? "" : "s"}, ` +
      `${formatPoints(earned)}/${formatPoints(possible)} points (${pct(earned, possible)}).`
  );
  const statusLine = (Object.entries(counts) as [ScoreStatus, number][])
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${n} ${s}`)
    .join(", ");
  out.push(`Status of all ${assignments.length} assignments: ${statusLine}.`);

  if (totals.size) {
    out.push("", "By assignment group:");
    for (const g of [...groups, unknownGroup]) {
      const t = totals.get(g.id);
      if (!t) continue;
      const weight = course.apply_assignment_group_weights && g.group_weight != null ? `, weight ${g.group_weight}%` : "";
      out.push(`- ${g.name}${weight}: ${formatPoints(t.earned)}/${formatPoints(t.possible)} (${pct(t.earned, t.possible)}), ${t.counted} graded`);
    }
  }

  if (course.apply_assignment_group_weights) {
    const weighted = [...totals.values()].filter((t) => (t.group.group_weight ?? 0) > 0 && t.possible > 0);
    const weightSum = weighted.reduce((s, t) => s + (t.group.group_weight ?? 0), 0);
    if (weightSum > 0) {
      const score = weighted.reduce((s, t) => s + (t.group.group_weight ?? 0) * (t.earned / t.possible), 0) / weightSum;
      out.push(
        "",
        `Weighted by Canvas group weights: ${(score * 100).toFixed(1)}% over the ${formatPoints(weightSum)}% of ` +
          "the course weight that has graded work."
      );
    }
    const dropRules = groups.filter((g) => g.rules && (g.rules.drop_lowest || g.rules.drop_highest));
    if (dropRules.length) {
      out.push(
        `Drop rules exist (${dropRules.map((g) => `${g.name}: ${g.rules!.drop_lowest ? `drop lowest ${g.rules!.drop_lowest}` : ""}${g.rules!.drop_highest ? ` drop highest ${g.rules!.drop_highest}` : ""}`.trim()).join("; ")}) ` +
          "but are not applied in these totals."
      );
    }
  } else {
    out.push(
      "",
      "This course does not use assignment-group weights in Quercus, so the real grade weighting is probably " +
        "only in the course outline or syllabus (read it with get_file_text or get_page_text). The points total " +
        "above is unweighted."
    );
  }

  out.push("", "| Assignment | Group | Score | Status |", "|---|---|---|---|", ...rows);
  if (truncated) out.push("", "Note: the assignment list was truncated; some assignments are missing.");
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// Compact assignment list
// ---------------------------------------------------------------------------

const DESCRIPTION_CHARS = 400;

/** The fields worth showing Claude, plus the user's own submission status. */
export function compactAssignment(a: CanvasAssignment) {
  const description = a.description ? htmlToText(a.description) : "";
  const { detail } = submissionStatus(a.submission);
  const score = a.submission?.score;
  return {
    id: a.id,
    name: a.name,
    due_at: a.due_at ?? null,
    unlock_at: a.unlock_at ?? null,
    lock_at: a.lock_at ?? null,
    points_possible: a.points_possible ?? null,
    submission_types: a.submission_types,
    assignment_group_id: a.assignment_group_id,
    locked_for_user: a.locked_for_user ?? false,
    quiz_id: a.quiz_id,
    html_url: a.html_url,
    description:
      description.length > DESCRIPTION_CHARS ? `${description.slice(0, DESCRIPTION_CHARS)}…` : description || null,
    my_status: detail,
    my_score: score ?? null,
  };
}

// ---------------------------------------------------------------------------
// Enrollment grades
// ---------------------------------------------------------------------------

const SCORE_KEYS = ["current_score", "final_score", "current_grade", "final_grade"];

function compactEnrollment(e: CanvasEnrollment) {
  const grades = e.grades ?? {};
  const visible = SCORE_KEYS.some((k) => grades[k] !== undefined && grades[k] !== null);
  return {
    course_id: e.course_id,
    course_section_id: e.course_section_id,
    type: e.type,
    enrollment_state: e.enrollment_state,
    grades: visible
      ? Object.fromEntries(Object.entries(grades).filter(([k]) => k !== "html_url" && grades[k] !== null))
      : "hidden by the instructor (no course total is shown to students); use get_my_scores for individual scores",
    gradebook_url: grades.html_url,
  };
}

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

export function registerGradeTools(server: McpServer): void {
  server.registerTool(
    "get_my_scores",
    {
      title: "Get my scores for a course",
      description:
        "Get the user's own score and status (graded, submitted, missing, excused, not posted yet) for every " +
        "assignment in a course, with point totals per assignment group and overall. Works even when the " +
        "instructor hides the course total. Use this for questions like 'what are my grades in X' or 'what " +
        "do I need on the final'.",
      inputSchema: { course_id: z.string() },
    },
    async ({ course_id }) => {
      const id = encodeURIComponent(course_id);
      const [course, groups, assignments] = await Promise.all([
        canvasGetOne<CanvasCourse>(`/courses/${id}`),
        canvasGet<CanvasAssignmentGroup>(`/courses/${id}/assignment_groups`, { params: { per_page: 100 } }),
        canvasGet<CanvasAssignment>(`/courses/${id}/assignments`, {
          params: { include: ["submission"], order_by: "position", per_page: 100 },
        }),
      ]);
      return text(renderScores(course, groups.items, assignments.items, assignments.truncated));
    }
  );

  server.registerTool(
    "list_assignments",
    {
      title: "List assignments for a course",
      description:
        "List assignments for a course, optionally filtered by bucket, with the user's own submission status " +
        "(my_status, my_score). For scores and totals, prefer get_my_scores.",
      inputSchema: {
        course_id: z.string(),
        bucket: z.enum(["past", "overdue", "undated", "ungraded", "unsubmitted", "upcoming", "future"]).optional(),
      },
    },
    async ({ course_id, bucket }) => {
      const list = await canvasGet<CanvasAssignment>(`/courses/${encodeURIComponent(course_id)}/assignments`, {
        params: { bucket, include: ["submission"], order_by: "position", per_page: 100 },
      });
      const note = list.truncated ? `\n\nNote: results were truncated after ${list.items.length} items.` : "";
      return text(JSON.stringify(list.items.map(compactAssignment), null, 2) + note);
    }
  );

  server.registerTool(
    "get_course_grades",
    {
      title: "Get grades for a course",
      description:
        "Get the user's course total (current/final score) for a course, if the instructor shows it. " +
        "For individual assignment scores, use get_my_scores.",
      inputSchema: { course_id: z.string() },
    },
    async ({ course_id }) => {
      const list = await canvasGet<CanvasEnrollment>(`/courses/${encodeURIComponent(course_id)}/enrollments`, {
        params: { user_id: "self" },
      });
      return text(JSON.stringify(list.items.map(compactEnrollment), null, 2));
    }
  );

  server.registerTool(
    "list_all_grades",
    {
      title: "List grades across all courses",
      description:
        "List the user's course totals across all courses, where instructors show them. Courses that hide " +
        "totals say so; use get_my_scores for their individual scores.",
      inputSchema: {},
    },
    async () => {
      const list = await canvasGet<CanvasEnrollment>("/users/self/enrollments", { params: { per_page: 100 } });
      const note = list.truncated ? `\n\nNote: results were truncated after ${list.items.length} items.` : "";
      return text(JSON.stringify(list.items.map(compactEnrollment), null, 2) + note);
    }
  );
}
