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
| `src/index.ts` | The 11 original tools; list tools use `listResult()` to add a truncation note |
| `src/fileText.ts` | `get_file_text` tool; `loadFileText()` is the seam for the cache; page-range parsing and output rendering |
| `src/extract.ts` | Text extraction: PDF (unpdf), PPTX (jszip + fast-xml-parser), DOCX (mammoth), HTML, plain text |
| `test/make-fixtures.mjs` | Generates small PDF/PPTX/DOCX test files |
| `test/e2e.mjs` | Mock Quercus + mock storage host, driven through a real MCP stdio client (23 checks) |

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

## Next steps (in order)

1. **Read Canvas Pages** (agreed fix, not started):
   - Add `get_page_text(course_id, page_url)`: `GET /courses/:id/pages/:page_url` → title, `updated_at`,
     body text (reuse `htmlToText` from `extract.ts`), and a list of linked files (file ID + link text, from
     hrefs containing `/files/<id>`) so Claude can follow up with `get_file_text`.
   - Make the `list_files` 403 say the Files tab is hidden and point to `get_course_modules` → `get_file_text`.
   - Update tool descriptions: in `get_course_modules`, Page items → `get_page_text`, File items →
     `get_file_text`; tell Claude not to fall back to the browser.
   - Add e2e tests for the Page tool and the 403 message.
   - Then re-test live: "read my week 11 MAT244 tutorial".
2. **Trim tool output**: return only useful fields from `list_courses`, `get_course_modules` and other list
   tools to save context.
3. **Local cache** (original plan step 3):
   - Cache extracted file text (and possibly page text) outside the repo, default `~/.cache/quercus-mcp/`,
     since it holds course content.
   - Key on `file_id` + `modified_at` (pages: `updated_at`); metadata is always fetched live, so invalidation
     is automatic. Wrap `loadFileText()`.
   - Keep fast-changing data (due dates, announcements, grades) as live API calls.
4. **`make_cards`** (original plan step 4): generate Anki cloze cards from extracted text and export a `.txt`
   for Anki import. **Waiting on Mani's Anki flashcards skill** so the format and export match it.
5. **OCR for scanned slides** (deferred until a scanned deck shows up). Preferred: render low-text pages to
   images (e.g. `@napi-rs/canvas`) and return them as image content for Claude to read. Alternative:
   `tesseract.js` locally (offline, plain text, weaker on math and diagrams).

## Smaller follow-ups

- `npm audit` flags advisories in `@modelcontextprotocol/sdk` and its HTTP dependencies. They are inherited
  from upstream and affect HTTP transports, which this stdio-only server does not use; `npm audit fix` can
  clear them.
- Package `repository` URL still points to upstream; change it once the fork has its own remote.
- If some Canvas `url` for a file is not on the Quercus host, `downloadFile` refuses it. Revisit only if that
  happens in practice.
