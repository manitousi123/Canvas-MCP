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
| `src/index.ts` | The other original tools, returning compact views; `list_files` explains a 403; modules fetch missing items |
| `src/compact.ts` | Compact views of Canvas objects (`compactCourse`, `compactModuleItem`, …), `prune()`, `jsonList()` (one JSON object per line, truncation note) |
| `src/grades.ts` | `get_my_scores`, plus `list_assignments`, `get_course_grades`, `list_all_grades` (moved here, compact output) |
| `src/fileText.ts` | `get_file_text` tool; `loadFileText()` checks lock/size live, then uses the cache; page-range parsing and output rendering |
| `src/cache.ts` | Local cache of extracted file text, keyed on file id + `modified_at` + size + `EXTRACTOR_VERSION` |
| `src/pageImages.ts` | `get_page_images` tool: PDF pages drawn as JPEG, or the largest picture on each PPTX slide, at most 5 per call |
| `src/pageText.ts` | `get_page_text` tool; `collectLinks()` sorts page links into files, pages and other links |
| `src/extract.ts` | Text extraction: PDF (unpdf), PPTX (jszip + fast-xml-parser), DOCX (mammoth), HTML (`htmlToText`, keeps equation-editor LaTeX), plain text |
| `src/flashcards.ts` | `FLASHCARD_GUIDE` (card-writing rules), `get_flashcard_guide` tool, `make_flashcards` prompt |
| `src/anki.ts` | `add_anki_cards` tool: validates cloze cards, adds them through AnkiConnect (127.0.0.1 only) with matching and a post-add check, else writes an import `.txt` |
| `src/ankiNoteType.ts` | The "Cloze (quercus-mcp)" note type: templates, multi-language code highlighter, CSS, `NOTE_TYPE_VERSION` |
| `test/make-fixtures.mjs` | Generates small PDF/PPTX/DOCX test files, plus an image-only `scan.pdf` and `scan.pptx`, `diagram.png` and an undecodable `broken.png` |
| `test/e2e.mjs` | Mock Quercus + mock storage host + mock AnkiConnect, driven through a real MCP stdio client (111 checks) |

- `docs/SETUP.md` is the step-by-step user guide (token, install, Claude Desktop/Code config, troubleshooting,
  Anki, settings reference), written to become a user-friendly tutorial. Keep it in step with the tools and env
  vars. The server does not load `.env` itself; the guide uses `node --env-file=…` for that (checked 2026-12-02).
  It is the **only** setup guide: the README's Setup section just links to it (decided 2026-12-03, so there are
  not two guides to keep in step). Put setup steps in `docs/SETUP.md`, never in the README.
- `npm run build`, `npm test` (builds, generates fixtures into `test/.fixtures/`, runs e2e).
- **Requires Node 24** because unpdf 2.x does. The README says so.
- Dependencies are pinned to exact versions that were at least two weeks old when added. Keep that rule when
  adding or upgrading packages.
- `master` holds all finished work: `feat/get-file-text` was merged by PR #1 on 2026-12-01 (merge commit
  `69d5275`). Start new work on a feature branch and merge it by pull request: GitHub refuses direct pushes
  to `master` (found 2026-12-03), so even a docs-only change needs a branch and a PR. The unmodified upstream import
  is commit `091f944`, so `git diff 091f944 master` shows everything this fork adds.
- Remote: `origin` = https://github.com/manitousi123/Canvas-MCP (created 2026-12-01). It is a new repo, not a
  GitHub fork, because local history starts from a copy of upstream rather than upstream's own commits.
  Commit author email is visible if the repo is public.

## Done

All of the following is merged into `master` (PR #1, 2026-12-01).

Commit `8484b61`:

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

Compact output and local cache (version 1.4.0; mock-tested; on 2026-12-01 the cache was confirmed live: asking
for MAT244 Week 7 twice reused the cached text of three files. Announcements and upcoming events not yet
checked live):

- **Compact output** for every remaining tool (`src/compact.ts`): only useful fields, nulls and empty values
  dropped, one JSON object per line via `jsonList()`. HTML fields (announcement messages, event descriptions)
  become plain text. `list_files` no longer returns `url` (it holds a `verifier` secret; `get_file_text` handles
  downloads); `get_file_download_url` still does, by design.
- **Module items name their reader's ID by type**: File → `file_id`, Page → `page_url`, Assignment →
  `assignment_id`, Quiz → `quiz_id`, Discussion → `discussion_id`, ExternalUrl/ExternalTool → `external_url`.
  Tool descriptions and the `list_files` 403 message now say `file_id` instead of `content_id`.
- `get_course_modules` fetches `/modules/:id/items` when Canvas leaves out inline `items` (large courses).
- `list_courses` requests `include[]=term`; `list_announcements` takes optional `start_date` / `end_date`
  (Canvas defaults to the last 14 days).
- **Local cache** (`src/cache.ts`) for extracted file text only, at `~/.cache/quercus-mcp/files/<id>.json`
  (`QUERCUS_CACHE_DIR` to move, `QUERCUS_CACHE=off` to disable). Valid while id, `modified_at`, size and
  `EXTRACTOR_VERSION` match; bump `EXTRACTOR_VERSION` whenever extraction output changes. Lock/visibility/size
  checks run on live metadata before the cache is consulted. Writes are atomic (temp file + rename), files are
  mode 0600, and any cache error is ignored.
- On a cache hit the output has a `Source:` line saying the file was **checked on Quercus just now**, was
  unchanged, and that the reused text is identical to a fresh read. The first wording ("text from local
  cache, extracted …; file unchanged since") led Claude to tell the user the text was "not live from Quercus"
  and that it "didn't choose that", so keep this line explicit.
- Page text is **not** cached: reading a page needs the same API call as checking its `updated_at`, so a cache
  would save nothing.

Anki cards (1.5.0 pushed by Mani as `1bb181b` on `feat/anki-cards`; 1.6.0 adds the skills. Merged by PR #2
(`dafa2f3`). Mani confirmed on 2026-12-03 that it works with real Anki):

- **Design decided on 2026-12-02:** Claude writes the cards; the server validates and delivers them. This
  replaces the original `make_cards(text)` idea. The tool lives in this server (not a separate Anki server) so
  one setup covers both. It is what lets a **Claude Desktop chat** create cards: the chat can't write files or
  reach `localhost` itself, but this local server can. claude.ai web/mobile can't reach a local stdio server.
- **Mani's two skills are built in (1.6.0)**, generalized for any user. Sources: his `anki-flashcards-create`
  and `anki-flashcards-import` skills (not in the repo; they hold personal details).
  - Creation skill → `FLASHCARD_GUIDE` in `src/flashcards.ts`, served by **`get_flashcard_guide`** (a tool, so
    it costs no context until cards are made and works in every client), pointed to by the server
    `instructions`, `add_anki_cards`' description and the **`make_flashcards`** prompt. Left out as personal:
    his name, his courses as fixed choices, per-midterm/per-week card budgets (now "10-20 per lecture, 30-40
    per test unless the user says"), his study-session workflow and M/E/A triage, the hand-off to a Claude
    Code import session, the .txt/awk/SendUserFile delivery, the "don't save to memory" rule. Added: review the
    set before adding, finding material with the Quercus tools, how to handle edits to cards already in Anki.
  - Import skill → code in `src/anki.ts` / `src/ankiNoteType.ts`. Left out as personal: deck names from his
    file names, his known deck counts, "ask Mani", deck-option and sync notes, the `--restore` script.
- **`add_anki_cards(deck, cards[{text, extra}], tags?, update_extra?, delivery?)`** (`src/anki.ts`).
  - `auto` (default): AnkiConnect at `127.0.0.1` only (port from `QUERCUS_ANKI_CONNECT_PORT`, default 8765;
    optional `QUERCUS_ANKI_CONNECT_KEY`). Checks `version` ≥ 6; creates the note type **"Cloze (quercus-mcp)"**
    (fields Text / Back Extra, `isCloze`) or updates it when its templates lack the current
    `<!-- quercus-mcp note type vN -->` marker; creates the deck; finds the deck's notes (`"deck:X" -"deck:X::*"`,
    any note type) and matches by exact first-field text: unchanged → skipped, Extra differs → reported, or
    updated with `update_extra`. Then `addNotes`, then `findCards nid:…` + `cardsInfo` to check the card count
    and that no `{{c` is left unrendered.
  - **Field name bug fixed in 1.6.0:** Anki's Cloze second field is `Back Extra`, not `Extra`; 1.5.0 required
    `Extra`, so real Anki would always have fallen back to the file. Field names now come from the note type.
  - The user's own `Cloze` note type is never changed (Mani's import skill edits it; this tool doesn't).
  - `<anki-mathjax>` is converted to `\(…\)` / `\[…\]` in the fields: Anki's reviewer doesn't render that
    editor-only tag (found by the import skill). So no math script is needed in the template.
  - Highlighter (`ankiNoteType.ts`): Java, Python, C, C++, JavaScript, TypeScript, SQL, R; skips code holding
    a `.cloze` blank; plain `<code>` untouched; light/dark CSS. Templates must never contain `{{` except field
    references. Bump `NOTE_TYPE_VERSION` when templates or CSS change.
  - If AnkiConnect is unreachable or refuses before anything is added → writes a `.txt` with Anki file headers
    (`#separator:pipe`, `#html:true`, `#notetype:Cloze`, `#deck:`, `#tags:`; needs Anki 2.1.55+) to
    `~/Documents/quercus-mcp/anki/` (`QUERCUS_ANKI_DIR`), never overwriting (`_2`, `_3`). Uses the standard
    Cloze note type, so code is not coloured there. Raw `|` becomes `&#124;`. If `addNotes` itself fails, no
    file is written; calling again is safe because existing notes are matched.
  - `delivery: "file"` always writes the file.
  - Validation rejects the whole call (nothing sent) for: no `{{cN::`, unbalanced `{{cN::`/`}}`, `{{{`/`}}}`,
    `::` inside a deletion's answer, the same text twice. Newlines become `<br>`. Every note gets tag
    `quercus-mcp`; spaces in tags become `_`.

Scanned pages (1.7.0; merged by PR #3, and the image-file part by PR #6, on 2026-12-03; mock-tested):

- **Design decided on 2026-12-03:** no OCR service. Claude reads images itself, so the server returns low-text
  pages as MCP image content. No API keys, nothing sent to a third party, and maths/diagrams survive (Google
  Vision/Mathpix would need a key per user; `tesseract.js` garbles maths). A temporary test tool confirmed on
  2026-12-03 that **Claude Desktop passes tool images to Claude**: it read the phrase, equation and shape in it.
- **`get_page_images(file_id, pages?)`** (`src/pageImages.ts`): `pages` is required for PDF/PPTX; at most `MAX_PAGE_IMAGES`
  (5) per call, then `More: call again with pages=…`. JPEG quality 85, longest side ≤ 1568 px (Claude's own
  working size). PDF: unpdf `renderPageAsImage`. PPTX: the largest picture in the slide's image relationships
  (slide text is not drawn; EMF/WMF and text-only slides give a "No image:" note). DOCX/HTML/text refused (no
  pages). Not cached. `@napi-rs/canvas` 1.1.1 (newest ≥ 2 weeks old; 1.2.0 was too new) is loaded lazily, so the
  rest of the server still runs if its native binary is missing.
- **Image files** (PNG/JPEG/GIF/WebP/BMP, `isImageFile()`): `get_page_images` returns the picture itself as
  one JPEG, no `pages` needed. This covers diagrams on course Pages, which `get_page_text` lists as `[image]`
  files (its linked-files header then names `get_page_images`). `get_file_text` on an image points there.
  SVG is left out on purpose: it can reference outside URLs.
- `checkFile()` in `src/fileText.ts` now holds the lock/URL/size/type checks shared by both tools; only
  `get_page_images` passes `allowImages`.
- The low-text line in `get_file_text` now names the call: `call get_page_images with file_id "…" and pages "…"`
  (first 5 low-text pages). Output wording only, so `EXTRACTOR_VERSION` is unchanged. Server `instructions` and
  `FLASHCARD_GUIDE` mention it.
- Never pass a string to canvas `loadImage` (it treats strings as URLs or paths); always bytes.

## Live test findings (2026-11-30, MAT244)

- The server connects and works with a real token.
- `list_files` returns **403 "user not authorized"** because MAT244 hides its Files tab.
- `get_file_text` **works** on a file found through `get_course_modules` (File item → `content_id`, now shown as `file_id`), even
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

## Live test findings (2026-12-03, expired token)

- Mani's token reached its expiry date (2026-12-02). Quercus then answers every request with 401
  `{"errors":[{"message":"Invalid access token."}]}`. The server passed that on raw, so Claude Desktop
  improvised: it opened the built-in browser (stuck at the U of T sign-in) and searched Google Drive.
- Also found: `list_files` treated **every** 401 as a hidden Files tab, so an expired token would have been
  reported as one. Canvas uses 401 both for a bad token and for "user not authorized to perform that action".
- **Fixed in 1.7.1** (merged by PR #5): `apiError()` in `src/canvas.ts` marks a 401 whose Canvas message
  mentions the access token (`isTokenRejection()`), on the Quercus origin only, as `tokenRejected` with
  `tokenRejectedMessage()`: the token was rejected, only the user can fix it (steps given, token never in the
  chat), tell them now, and don't look in a browser or other sources. `list_files` passes that through instead
  of the hidden-tab message. 4 e2e checks cover it, including a 401 "not authorized" that is still a hidden tab.

## Next steps (in order)

The live checks of 1.4.0 (cache `Source:` line, announcements, upcoming events) and 1.6.0 (flashcards in real
Anki) are counted as done (Mani, 2026-12-03).

1. **Try `get_page_images` on a real scanned deck** when one shows up: check Claude reads it unprompted after
   `get_file_text` flags low-text pages, and that the images are legible (raise `MAX_SIDE` / `JPEG_QUALITY` in
   `src/pageImages.ts` if not). Also try it on a diagram linked from a course Page.

## Smaller follow-ups

- **`npm audit` (done 2026-12-02, 10 findings → 2):** `@modelcontextprotocol/sdk` pinned to 1.32.2 (was
  `^1.12.0`, locked at 1.30.0), `fast-xml-parser` 5.12.0 → 5.12.1, and `npm audit fix` updated body-parser,
  fast-uri and qs. `audit fix` picked versions under two weeks old for four transitive packages, so
  `package.json` `overrides` pin each to the newest fixed version that was ≥ 2 weeks old: `@hono/node-server`
  2.1.9, `hono` 4.13.19, `ip-address` 10.7.6.
  - **zod 3 → 4 (done 2026-12-03):** `zod` pinned to **4.6.7** (released 2026-10-12, the newest release; the
    fix for GHSA-mrhx-c7xc-m3w5, memory exhaustion on oversized constrained collections, is in 4.6.6+). The SDK
    stays at 1.32.2: its dependency and peer range is `zod ^3.25 || ^4.0`, and it converts zod 4 schemas with
    zod's own `toJSONSchema` (zod 3 ones with `zod-to-json-schema`, whose peer range also allows zod 4). No
    source change was needed: the schemas only use `string`/`number`/`boolean`/`enum`/`array`/`object` with
    `trim`, `int`, `min`, `max`, `optional`, `describe`. The advertised tool schemas are the same as under
    zod 3 except that objects no longer carry `additionalProperties: false`; unknown keys are still stripped
    at runtime, as before.
  - Remaining: `cross-spawn` held at 7.0.6 (critical: command injection when spawning Windows batch files). The
    fix 7.1.0 came out 2026-11-28 in a burst of eight releases in two days. Only the SDK's stdio *client* uses
    it (this server never spawns anything; the tests spawn `node`). **After 2026-12-12**, set the override to
    the then-newest 7.1.x that is ≥ 2 weeks old.
  - Drop an override once the SDK's own dependency range already resolves to a version that is old enough.
- If some Canvas `url` for a file is not on the Quercus host, `downloadFile` refuses it. Revisit only if that
  happens in practice.
- Still worth watching: a course whose Pages tab is hidden, and content in other item types (Assignments,
  Discussions) that may need their own tool.
