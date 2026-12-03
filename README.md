# quercus-mcp

> **Fork of [lance-lii/quercus-mcp](https://github.com/lance-lii/quercus-mcp).** This fork lets Claude read your course files and Quercus Pages (lecture slides, notes, tutorial sheets), look at scanned pages and diagrams, see your own assignment scores, and use far less context, with a local cache for file text. Claude can also put the flashcards it writes from that material straight into Anki. See [What this fork adds](#what-this-fork-adds).

An [MCP](https://modelcontextprotocol.io) server that lets Claude read your University of Toronto **Quercus** courses: assignments, due dates, grades, announcements, files, and modules.

Quercus runs on Canvas LMS, so it also works with **any school that uses Canvas**.

> **Before you start, check that this works for you.** It only works:
>
> - **In the Claude desktop app** (Windows or macOS), or in Claude Code. The server runs on your own computer, so it
>   can't be used on claude.ai in a browser, in the Claude phone app, or with other AI apps such as ChatGPT.
> - **If your school uses Canvas** (Quercus is U of T's Canvas) and lets students create access tokens. It does
>   not work with other learning systems such as Moodle, Blackboard or Brightspace (D2L).

Ask Claude things like:

- "What's due this week across all my courses?"
- "Summarize the latest announcements in MAT188."
- "What's my current grade in CIV100?"
- "Find the lecture slides for week 3 in my calculus course."
- "Read the week 3 slides and summarize the key definitions."
- "Make Anki flashcards from this week's MAT188 lecture notes."

## How it works

The server runs locally on your computer and talks to the Canvas REST API with a personal access token that you create. Your token stays on your machine. It is only ever sent to your school's Canvas server, never anywhere else.

Every Quercus tool is **read-only**. The server can't submit work, post, or change anything in your account. The one tool that writes, `add_anki_cards`, writes only to Anki on your computer or to a file on your computer.

## Setup

> **New to this?** Follow the step-by-step [setup guide](docs/SETUP.md): creating the token, installing,
> connecting Claude Desktop, troubleshooting, and setting up Anki for flashcards. The short version is below.

**Requirements:** Node.js 24 or newer (the PDF reader needs it), and Claude Code or Claude Desktop.

**Optional, for flashcards:** the [Anki](https://apps.ankiweb.net) desktop app. To add cards without importing a file, also install the [AnkiConnect](https://ankiweb.net/shared/info/2055492159) add-on (in Anki: **Tools → Add-ons → Get Add-ons**, code `2055492159`, then restart Anki) and keep Anki open while Claude adds cards.

### 1. Get a Quercus access token

1. Sign in to [Quercus](https://q.utoronto.ca).
2. Go to **Account → Settings → Approved Integrations**.
3. Click **+ New Access Token**, give it a name like "Claude", and copy the token.

Treat this token like a password. Anyone who has it can read your Quercus account.

### 2. Install and build

```bash
git clone https://github.com/manitousi123/Canvas-MCP.git
cd Canvas-MCP
npm install
npm run build
```

### 3. Connect it to Claude

**Claude Code:**

```bash
claude mcp add quercus -s user \
  -e QUERCUS_API_TOKEN=<your token> \
  -e QUERCUS_BASE_URL=https://q.utoronto.ca/api/v1 \
  -- node /absolute/path/to/Canvas-MCP/dist/index.js
```

Start a new Claude Code session afterwards so it picks up the new tools. Check the connection with `claude mcp get quercus`.

**Claude Desktop:** add this to your `claude_desktop_config.json` and restart the app:

```json
{
  "mcpServers": {
    "quercus": {
      "command": "node",
      "args": ["/absolute/path/to/Canvas-MCP/dist/index.js"],
      "env": {
        "QUERCUS_API_TOKEN": "<your token>",
        "QUERCUS_BASE_URL": "https://q.utoronto.ca/api/v1"
      }
    }
  }
}
```

### Using a different Canvas school

Set `QUERCUS_BASE_URL` to your school's Canvas API, for example `https://yourschool.instructure.com/api/v1`, and create the token from that school's Canvas settings page.

## Tools

| Tool | What it does |
|---|---|
| `list_courses` | Your active, completed, or all enrolled courses |
| `list_assignments` | Assignments for a course, optionally filtered (upcoming, overdue, ungraded, and more), with your own submission status |
| `get_course_grades` | Your course total for one course, or a note that the instructor hides it |
| `list_all_grades` | Your course totals across all courses, where shown |
| `get_my_scores` | Your score and status for every assignment in a course, with totals *(added in this fork)* |
| `list_announcements` | Announcements for one or more courses (last 14 days unless you give a start date) |
| `list_todo` | Your Quercus to-do list |
| `list_upcoming_events` | Upcoming events and due dates |
| `list_calendar_events` | Calendar events or assignments in a date range |
| `list_files` | Files in a course |
| `get_file_download_url` | Metadata and an authenticated download link for a file |
| `get_course_modules` | A course's modules and their items, each with the ID needed to read it |
| `get_file_text` | Text of a course file (PDF, PPTX, DOCX, HTML, plain text), split into numbered pages or slides *(added in this fork)* |
| `get_page_images` | PDF pages, the pictures on PPTX slides, or image files (such as diagrams on a course Page), as images, so Claude can read scanned pages, handwriting and diagrams *(added in this fork)* |
| `get_page_text` | Text of a course Page (tutorial sheets, lecture-notes pages), with maths as LaTeX and a list of the files it links to *(added in this fork)* |
| `get_flashcard_guide` | The rules Claude follows to write fast, well-made flashcards *(added in this fork)* |
| `add_anki_cards` | Puts cloze flashcards that Claude wrote into Anki, or into a file Anki imports *(added in this fork)* |

The server also offers a **`make_flashcards` prompt** (optional course and topic). In Claude Desktop it is in the **+** menu under the server's name; in Claude Code type `/mcp__quercus__make_flashcards`.

## What this fork adds

- **`get_file_text` tool.** Downloads a course file and returns its text:
  - **PDF:** text per page.
  - **PPTX:** text per slide, in presentation order, with bullet indentation, SmartArt text and speaker notes.
  - **DOCX, HTML, plain text:** text split into parts of about 8,000 characters.
  - Use `pages` (for example `"1-20"` or `"3,5-7"`) and `max_chars` (default 60,000) to read long files in pieces. The output says which range to ask for next.
  - Pages or slides with almost no text (scanned pages, image-only slides) are listed as low-text, with the `get_page_images` call that shows them to Claude.
  - Older `.ppt` and `.doc` files are not supported. Re-save them as `.pptx` or `.docx`.
  - If a course hides its Files tab, `list_files` fails. Find file IDs with `get_course_modules` instead (items of type `File`; use `file_id`), or from the linked files that `get_page_text` lists.
- **`get_page_images` tool (reading scanned pages).** Claude can read images itself, so instead of a separate OCR service the server shows it the page. No API key or outside service is needed, and maths and diagrams come through far better than with OCR.
  - **PDF:** each requested page is drawn as an image.
  - **PPTX:** the picture placed on each slide is returned (the largest one, if there are several). The slide's own text is already in `get_file_text`. Pictures in old Office vector formats (EMF/WMF) can't be shown; the tool says so.
  - **Image files** (PNG, JPEG, GIF, WebP, BMP), such as the diagrams `get_page_text` lists as `[image]` files: the picture itself, with no `pages` needed. `get_file_text` points images here. SVG is not supported.
  - At most 5 images per call, each a JPEG at most 1568 pixels on its longest side (about 1,500 tokens of context). The output says which pages to ask for next. DOCX, HTML and text files have no pages to show.
  - Uses `@napi-rs/canvas`, which `npm install` downloads ready-built for Windows, macOS and Linux. Page images are not cached.
- **`get_page_text` tool.** Many courses put tutorial sheets and lecture notes on Quercus Pages rather than in Files. This tool reads a Page by its `page_url` (from `get_course_modules`, or `front_page` for the course home page) and returns:
  - the text, with headings, lists and table rows kept readable;
  - maths from the Quercus equation editor as LaTeX (`$...$`);
  - the files it links to, with their file IDs for `get_file_text`;
  - the other course pages it links to, and any outside links.
- **Clearer errors for hidden Files tabs.** When `list_files` gets a 403, it explains that the Files tab is hidden and how to reach the files anyway, so Claude doesn't fall back to a browser that needs your sign-in.
- **Clear message when your token expires.** If Quercus rejects the token (expired, deleted or wrong), every tool says so and tells Claude the steps to give you, instead of Claude trying a browser or other places to find your course material.
- **`get_my_scores` tool.** Many instructors hide the course total, so Quercus gives no overall grade. This tool still shows your posted score for each assignment, with a status (graded, submitted, missing, excused, or no score visible yet), totals per assignment group, and a weighted total when the course uses Canvas group weights. If it doesn't, the tool says the weighting is probably in the course outline.
- **Grade tools that are harder to misread.** `list_assignments` now shows your own status and score for each assignment and drops course-wide fields (such as whether *any* student has submitted) that were easy to mistake for yours. `get_course_grades` and `list_all_grades` say when a course hides its total.
- **Smaller tool output.** Every tool returns only the fields worth reading, one item per line, instead of Quercus's raw JSON (IDs, feature flags, signed tokens). This leaves Claude much more room for the course material itself. Module items name the ID their reader needs (`file_id`, `page_url`, `assignment_id`, `external_url`), and `list_announcements` accepts `start_date` and `end_date` to go past Quercus's default of 14 days.
- **Local cache for file text.** The text extracted from each file is saved on your computer and reused until the file changes on Quercus (its modified date or size). Opening the same slides again is instant and doesn't download them again. The file's details are always checked live first, so you never get outdated text, and a file that has since been locked is not served. Due dates, announcements and grades are never cached.
  - Stored in `~/.cache/quercus-mcp/` (on Windows, `C:\Users\<you>\.cache\quercus-mcp`). Set `QUERCUS_CACHE_DIR` to move it, or `QUERCUS_CACHE=off` to turn it off. Delete the folder to clear it.
- **Safer downloads.** The token is only sent to your Quercus host. When Quercus redirects a download to its file storage host, the token is not sent there. Files over 50 MB are refused (change with `QUERCUS_MAX_FILE_MB`).
- **Rate-limit retry.** Requests that Canvas throttles (`403 Rate Limit Exceeded` or `429`), server errors (5xx) and network errors are retried up to 4 times with backoff. `Retry-After` is honoured.
- **Pagination.** List tools now read up to 10 pages (was 3) and say when results were cut off.
- **Flashcards.** Ask Claude for flashcards on a topic. It reads the material from Quercus, writes cloze cards, shows them to you for changes, and then puts them into Anki. It works in Claude Desktop chats as well as Claude Code, because the server runs on your computer.
  - **`get_flashcard_guide`** gives Claude the card-writing rules, so every user gets the same quality without installing anything else. Every card must be doable in your head in about 20 seconds: one short sentence, one hidden word or phrase, one step of thinking. The guide has a menu of card shapes (name it, verdict, predict the output, spot the bug, sequence, both directions, …), advice per subject (programming, statistics, math, proofs), and the exact card format. Claude only reads it when making cards, so it costs nothing in other conversations.
  - **`add_anki_cards`, Anki open with AnkiConnect:** the notes are added straight into the deck Claude names. They use a note type of their own, **Cloze (quercus-mcp)**, which the tool creates on first use: a Cloze note type that colours code (Java, Python, C, C++, JavaScript, TypeScript, SQL, R) in light and dark mode, offline and on mobile. Your own Cloze note type is never changed. After adding, the tool checks in Anki that the expected number of cards was made and that every blank rendered.
  - **Sending a set again** adds only the new cards: notes are matched to the deck's existing notes by their exact text. If only the reason on the back changed, Claude can update it in place (`update_extra`). If a card's text changed, it is added as a new note and Claude tells you the old one is still in the deck.
  - **Without AnkiConnect:** the tool writes a `.txt` file and gives its path. In Anki, choose **File → Import** and pick the file. Its header lines already set the note type (Anki's standard Cloze), deck, separator and HTML, so no settings need changing. Code in imported cards is not coloured.
  - Files go to `~/Documents/quercus-mcp/anki/` (set `QUERCUS_ANKI_DIR` to move them) and are never overwritten: a second file for the same deck gets `_2`, `_3`, and so on.
  - Math is stored as `\( … \)`, which Anki renders everywhere (the editor's `<anki-mathjax>` tag is converted, because Anki's reviewer doesn't show it).
  - Every note is tagged `quercus-mcp`, plus any tags Claude adds (for example the course code), so a set is easy to find or delete later.
  - Cards with a broken cloze (no deletion, unmatched braces, `}}}`, `::` inside an answer) or the same text twice are rejected before anything is added, with the card numbers to fix.
- **Tests.** `npm test` runs the tools against a mock Quercus server and generated PDF, PPTX and DOCX files (including an image-only PDF and PPTX and a PNG for `get_page_images`), plus a sample course Page, and runs the flashcard tools against a mock AnkiConnect.

## Security notes

- Keep your token out of git. `.env` is already in `.gitignore`. If you'd rather keep your token in a file than in Claude's config, copy `.env.example` to `.env` and start the server with `node --env-file=/absolute/path/to/.env dist/index.js` (the server doesn't read `.env` on its own; see the [setup guide](docs/SETUP.md)).
- If a token leaks, delete it under **Approved Integrations** in Quercus and create a new one.
- Check your school's policies on third-party tools before using this.
- This is a personal, local tool. Do not run it as a hosted service for other students: Canvas requires OAuth, not personal tokens, for multi-user apps.
- Set an expiry date when you create your token.
- The cache folder holds text from your course files. It stays on your computer, but treat it like the files themselves.
- `add_anki_cards` only ever contacts `127.0.0.1` (port 8765, or `QUERCUS_ANKI_CONNECT_PORT`), never a host named in a tool call. If you set an API key in AnkiConnect's config, pass it as `QUERCUS_ANKI_CONNECT_KEY`.

## Development

```bash
npm run build   # compile TypeScript to dist/
npm start       # run the server over stdio
npm test        # build, then run the end-to-end tests against a mock server
```

Source is in `src/`:

- `canvas.ts`: API client, pagination, retry and file download.
- `index.ts`: the other original tools.
- `fileText.ts`: the `get_file_text` tool.
- `pageImages.ts`: the `get_page_images` tool.
- `pageText.ts`: the `get_page_text` tool.
- `grades.ts`: `get_my_scores` and the grade and assignment tools.
- `compact.ts`: the compact views of Quercus objects that the tools return.
- `cache.ts`: the local cache for extracted file text.
- `flashcards.ts`: the card-writing guide (`get_flashcard_guide`) and the `make_flashcards` prompt.
- `anki.ts`: the `add_anki_cards` tool (AnkiConnect, with an import file as fallback).
- `ankiNoteType.ts`: the "Cloze (quercus-mcp)" note type: templates, code highlighter and styling.
- `extract.ts`: text extraction for each file type.

## Disclaimer

This is an independent student project. It isn't affiliated with or endorsed by the University of Toronto or Instructure.

## License

[MIT](LICENSE). Original work © 2026 Lance Li. Additions in this fork © 2026 Mani.
