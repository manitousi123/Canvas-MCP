# CLAUDE.md

Working notes for this fork: what it is for, what is done, what we found, and what to do next.
Update this file when a step is finished or a decision changes.

## Goal

A fork of [lance-lii/quercus-mcp](https://github.com/lance-lii/quercus-mcp) (read-only Quercus/Canvas MCP
server, MIT) that lets Claude read course content and turn it into Anki cloze flashcards.
Quercus is U of T's Canvas instance, so the standard Canvas REST API applies.

This is a **local, personal-use tool** using a personal access token.

## Constraints

- **The token is a password.** Keep it in an env var or the Claude MCP config. Never commit it (`.env` is in
  `.gitignore`), never paste it into chat, and set an expiry when creating it
  (Quercus → Account → Settings → Approved Integrations → New Access Token).
- **No hosted, multi-user version.** Canvas API policy requires OAuth for multi-user apps. Do not ask other
  students for their tokens.
- **The token goes only to the Quercus host.** Downloads redirect to a storage host, and the token must
  never be sent there (enforced in `downloadFile`, covered by tests).
- **Unverified:** one university page says Instructure plans to deprecate user tokens in H1 2027. Check
  Instructure's own announcement. U of T's policy on third-party tools using student tokens was not found.
- **Instructors can hide content.** Files, modules or quizzes may be hidden, so the API can return less than
  the browser shows.

## License and credit

- Keep `LICENSE` with "Copyright (c) 2026 Lance Li". A second line covers this fork's additions
  ("Copyright (c) 2026 Mani"; add a surname if wanted).
- The README must say it is forked from lance-lii/quercus-mcp and list what the fork adds
  (section "What this fork adds"). Keep that list current.

## Codebase

| File | Role |
|---|---|
| `src/canvas.ts` | API client: pagination (up to 10 pages, flags truncation), retry/backoff, safe file download |
| `src/index.ts` | The other original tools; list tools use `listResult()` to add a truncation note; `list_files` explains a 403 |
| `src/grades.ts` | `get_my_scores`, plus `list_assignments`, `get_course_grades`, `list_all_grades` (moved here, compact output) |
| `src/fileText.ts` | `get_file_text` tool; `loadFileText()` is the seam for the cache; page-range parsing and output rendering |
| `src/pageText.ts` | `get_page_text` tool; `collectLinks()` sorts page links into files, pages and other links |
| `src/extract.ts` | Text extraction: PDF (unpdf), PPTX (jszip + fast-xml-parser), DOCX (mammoth), HTML (`htmlToText`, keeps equation-editor LaTeX), plain text |
| `test/make-fixtures.mjs` | Generates small PDF/PPTX/DOCX test files |
| `test/e2e.mjs` | Mock Quercus + mock storage host, driven through a real MCP stdio client (51 checks) |

- `npm run build`, `npm test` (builds, generates fixtures into `test/.fixtures/`, runs e2e).
- **Requires Node 24** because unpdf 2.x does. The README says so.
- Dependencies are pinned to exact versions that were at least two weeks old when added. Keep that rule when
  adding or upgrading packages.
- Work happens on feature branches; `master` holds the unmodified upstream import.

## Done

Commit `8484b61` on `feat/get-file-text` (not merged or pushed):

- **`get_file_text`**: downloads a course file and returns its text.
  - PDF: per page. PPTX: per slide in presentation order, with bullet indentation, SmartArt text and speaker
    notes. DOCX/HTML/text: parts of about 8,000 characters.
  - `pages` (e.g. `"1-20"`, `"3,5-7"`) and `max_chars` (default 60,000); output says which range to request next.
  - Flags low-text pages/slides (likely scanned or image-only).
  - Clear errors for locked files, unsupported types (`.ppt`/`.doc`), and files over 50 MB (`QUERCUS_MAX_FILE_MB`).
- **Retry/backoff** on Canvas throttling (403 "Rate Limit Exceeded" or 429), 5xx and network errors, up to
  4 retries, honouring `Retry-After`. (This covers original plan step 5.)
- **Safer downloads**: redirects followed manually; token only sent to the Quercus origin; HTTPS→HTTP refused.
- **Pagination**: up to 10 pages (was 3), with a "results truncated" note.
- README, LICENSE and package.json updated for the fork (version 1.1.0).

Reading Canvas Pages (version 1.2.0; mock-tested, and confirmed live on MAT244 on 2026-12-01: the new tool is
picked up and reads course material):

- **`get_page_text(course_id, page_url)`**: `GET /courses/:id/pages/:page_url` (or `/front_page` when
  `page_url` is `"front_page"`). Returns title, `updated_at` and body text, with equation-editor images kept as
  `$LaTeX$`, table cells separated by `|`, and lists as `- ` lines. Lists linked files (file ID + link text,
  deduplicated; course images included), linked course pages, and other links. Locked pages give a clear error.
- **`list_files` 403/401** now says the Files tab is hidden and points to `get_course_modules` →
  `get_file_text` / `get_page_text`, and tells Claude not to use a browser. `CanvasApiError` carries the
  HTTP status so tools can react to it.
- Tool descriptions for `get_course_modules`, `get_file_text` and `list_files` now route Claude: File items →
  `get_file_text`, Page items → `get_page_text`.

Grades (version 1.3.0; mock-tested, and confirmed live on MAT244 on 2026-12-01: "working perfectly"):

- **`get_my_scores(course_id)`**: fetches the course, `/assignment_groups` and
  `/assignments?include[]=submission` in parallel. Prints a table (assignment, group, score with %, status)
  and a summary: graded-and-counted points total, status counts, per-group totals, and a weighted total only
  when `apply_assignment_group_weights` is on. Says when the course hides its total, says when there are no
  Canvas weights (points to the course outline), and flags drop rules as not applied.
- Status comes only from the user's own submission (`submissionStatus()`): excused → graded (score present,
  "late" noted) → missing → submitted (no score yet) → "no score visible (not graded yet, or not posted yet)".
  `omit_from_final_grade` items are shown but not counted.
- **`list_assignments`** now requests `include[]=submission` and returns compact objects (`compactAssignment`):
  dates, points, types, group, plain-text description (400 chars), `my_status`, `my_score`. Course-wide flags
  and `secure_params` are gone.
- **`get_course_grades` / `list_all_grades`** return compact enrollments; when no score fields are present,
  `grades` says the instructor hides the total and points to `get_my_scores`.

## Live test findings (2026-11-30, MAT244)

- The server connects and works with a real token.
- `list_files` returns **403 "user not authorized"** because MAT244 hides its Files tab.
- `get_file_text` **works** on a file found through `get_course_modules` (File item → `content_id`), even
  with the Files tab hidden. The download URL started on `q.utoronto.ca`, as the safety check requires.
- **Gap: Canvas Pages.** MAT244's tutorial sheets ("Tutorial Activity Sheets") and lecture notes
  ("Pramath (LEC0101)", "Andie (LEC0102)") are **Pages**, and the server has no tool to read a Page.
  Another Claude session therefore tried the browser and got stuck at the U of T sign-in page.
- The "Week 11 Tutorial" quiz is hidden from students; nothing can read it until it is released.
- `list_courses` and `get_course_modules` return raw Canvas JSON: thousands of tokens of mostly unneeded fields.

## Live test findings (2026-12-01, grades)

- Asked "can you see my MAT244 grades?", Claude said it could not. Cause, confirmed live:
  - **Course totals are hidden by the instructor.** MAT244 (and STA260) have `hide_final_grades: true`, so
    `get_course_grades` returns an enrollment whose `grades` holds only `html_url`: no `current_score` or
    `final_score`. This is intended by the course, and the API honours it.
  - **Per-assignment scores are never requested.** `list_assignments` calls `/assignments` without
    `include[]=submission`, so the user's own submission (score, grade, submitted/missing/late) is not in the
    response at all.
  - **Claude misread course-wide flags.** `has_submitted_submissions` and `graded_submissions_exist` mean
    *any* student has a submission, not the user, so "CLA1, TT1, CLA2 and Tutorials 1-2 are submitted or
    graded" was not about the user.
  - MAT244 uses `post_manually: true`; `muted: true` items (Week 11 and 12 Tutorials, TT2) are not posted yet,
    so their scores will stay hidden until the instructor posts them.
  - All MAT244 assignments are in one assignment group, so the grade weights are only in the course outline
    PDF, not in Canvas.
  - `list_assignments` output is very large (descriptions, `secure_params` JWTs, many unused flags).

## Next steps (in order)

1. **Trim tool output**: return only useful fields from `list_courses`, `get_course_modules` and the other list
   tools still in `index.ts`, to save context. (The grade and assignment tools are already compact.)
2. **Local cache** (original plan step 3):
   - Cache extracted file text (and possibly page text) outside the repo, default `~/.cache/quercus-mcp/`,
     since it holds course content.
   - Key on `file_id` + `modified_at` (pages: `updated_at`); metadata is always fetched live, so invalidation
     is automatic. Wrap `loadFileText()`.
   - Keep fast-changing data (due dates, announcements, grades) as live API calls.
3. **`make_cards`** (original plan step 4): generate Anki cloze cards from extracted text and export a `.txt`
   for Anki import. **Waiting on Mani's Anki flashcards skill** so the format and export match it.
4. **OCR for scanned slides** (deferred until a scanned deck shows up). Preferred: render low-text pages to
   images (e.g. `@napi-rs/canvas`) and return them as image content for Claude to read. Alternative:
   `tesseract.js` locally (offline, plain text, weaker on math and diagrams).

## Smaller follow-ups

- `npm audit` flags advisories in `@modelcontextprotocol/sdk` and its HTTP dependencies. They are inherited
  from upstream and affect HTTP transports, which this stdio-only server does not use; `npm audit fix` can
  clear them.
- Package `repository` URL still points to upstream; change it once the fork has its own remote.
- If some Canvas `url` for a file is not on the Quercus host, `downloadFile` refuses it. Revisit only if that
  happens in practice.
- Still worth watching: a course whose Pages tab is hidden, and content in other item types (Assignments,
  Discussions) that may need their own tool.
