# Setup guide

This guide connects Claude to your Quercus (Canvas) courses, then (optionally) to Anki for flashcards.
It takes about 15 minutes. No programming knowledge is needed: you copy a few commands and edit one settings
file.

**What you need**

- A computer running Windows or macOS.
- The **Claude Desktop** app (or Claude Code). This does not work in Claude in a web browser, in the Claude
  phone app, or in other AI apps such as ChatGPT, because the server runs on your own computer.
- A school that uses **Canvas**. Quercus is U of T's Canvas; other schools often call theirs "Canvas" or use a
  web address ending in `instructure.com`. If your school uses Moodle, Blackboard or Brightspace (D2L) instead,
  this won't work.
- Your Quercus (or other Canvas) login.
- For flashcards: the free **Anki** desktop app (Part 2).

---

## Part 1: Connect Claude to Quercus

### Step 1. Create your Canvas access token

The token lets the server read your courses as you. Treat it like a password.

1. Sign in to Quercus at [q.utoronto.ca](https://q.utoronto.ca) (or your school's Canvas site).
2. In the left menu, click **Account**, then **Settings**.
   (Direct link for U of T: [q.utoronto.ca/profile/settings](https://q.utoronto.ca/profile/settings).)
3. Scroll down to **Approved Integrations** and click **+ New Access Token**.
   If there is no **+ New Access Token** button, your school has turned off student access tokens, and
   this tool can't be used there.
4. Fill in the form:
   - **Purpose:** anything you'll recognise, e.g. `Claude`.
   - **Expires:** pick a date, e.g. the end of the term. You can make a new token later.
5. Click **Generate Token**.
6. **Copy the token now** and keep it somewhere safe for Step 4. Canvas shows it only once; if you lose it,
   delete it and make a new one.

> Never share the token, paste it into a chat, or upload it anywhere. If it leaks, go back to
> **Approved Integrations**, delete it, and create a new one.

### Step 2. Install Node.js

The server runs on Node.js.

1. Go to [nodejs.org](https://nodejs.org) and download **version 24 or newer** (the "LTS" button is fine if it
   says 24 or higher).
2. Run the installer with the default options.
3. Check it worked: open a terminal (Windows: **PowerShell**; macOS: **Terminal**) and run:

   ```
   node --version
   ```

   You should see `v24` or higher.

### Step 3. Download and build the server

**Option A: with Git** (if you have it installed):

```
git clone https://github.com/manitousi123/Canvas-MCP.git
cd Canvas-MCP
```

**Option B: without Git:** on the [GitHub page](https://github.com/manitousi123/Canvas-MCP), click
**Code → Download ZIP**, unzip it somewhere permanent (e.g. your Documents folder), then open a terminal in
that folder.

Then, in the terminal, inside the `Canvas-MCP` folder, run:

```
npm install
npm run build
```

This creates the file `dist/index.js`. You'll need its **full path** in the next step. To print it, run:

- Windows (PowerShell): `(Resolve-Path dist/index.js).Path`
- macOS: `echo "$PWD/dist/index.js"`

It looks like `C:\Users\you\Documents\Canvas-MCP\dist\index.js` or
`/Users/you/Documents/Canvas-MCP/dist/index.js`.

> Don't move the folder after this step; Claude starts the server from that exact path.

### Step 4. Add the server and your token to Claude

#### Claude Desktop

1. Open Claude Desktop and go to **Settings → Developer → Edit Config**. This opens
   `claude_desktop_config.json` (Windows: `%APPDATA%\Claude\`, macOS: `~/Library/Application Support/Claude/`).
2. Add the `quercus` entry below. If the file already has an `"mcpServers"` section, add only the
   `"quercus": { ... }` part inside it, with a comma between entries.

   ```json
   {
     "mcpServers": {
       "quercus": {
         "command": "node",
         "args": ["C:/Users/you/Documents/Canvas-MCP/dist/index.js"],
         "env": {
           "QUERCUS_API_TOKEN": "paste your token here",
           "QUERCUS_BASE_URL": "https://q.utoronto.ca/api/v1"
         }
       }
     }
   }
   ```

   - Replace the path in `"args"` with your path from Step 3. **On Windows, use forward slashes** (`C:/Users/...`)
     or double backslashes (`C:\\Users\\...`); single backslashes break the file.
   - Replace `paste your token here` with your token from Step 1, keeping the quotes.
   - Not at U of T? Set `QUERCUS_BASE_URL` to your school's Canvas address followed by `/api/v1`, e.g.
     `https://yourschool.instructure.com/api/v1`.
3. Save the file.
4. **Quit Claude Desktop completely** (Windows: right-click the Claude icon in the system tray → Quit;
   macOS: Claude → Quit Claude) and open it again. Closing the window is not enough.

#### Claude Code

Run this in a terminal, with your token and your path from Step 3:

```
claude mcp add quercus -s user -e QUERCUS_API_TOKEN=YOUR_TOKEN -e QUERCUS_BASE_URL=https://q.utoronto.ca/api/v1 -- node C:/Users/you/Documents/Canvas-MCP/dist/index.js
```

Then start a new Claude Code session. `claude mcp get quercus` shows whether it connected.

#### Optional: keep the token in a file instead

If you'd rather not put the token in Claude's settings, copy `.env.example` to `.env` in the `Canvas-MCP`
folder, put your token in it, and point Node at it. In Claude Desktop, use these `args` and leave out `env`:

```json
"args": ["--env-file=C:/Users/you/Documents/Canvas-MCP/.env", "C:/Users/you/Documents/Canvas-MCP/dist/index.js"]
```

`.env` is never uploaded by Git (it is in `.gitignore`).

### Step 5. Check that it works

Start a new chat and ask:

> What courses am I taking this term?

Claude should list your courses. Then try:

> What's due this week across all my courses?
>
> Read the week 3 slides in my calculus course and summarize the key definitions.
>
> Show me my scores in MAT188.
>
> Pages 4 to 6 of the week 5 notes are scanned. What do they say?

### If something goes wrong

| Problem | Fix |
|---|---|
| Claude doesn't show the Quercus tools | Check the config file is valid JSON (commas, quotes, forward slashes in the path), then fully quit and reopen Claude Desktop. |
| "spawn node ENOENT" or the server won't start | Claude can't find Node. Use Node's full path as `"command"`, e.g. `"C:/Program Files/nodejs/node.exe"` (Windows) or `/usr/local/bin/node` (macOS; run `which node` to find it). |
| "QUERCUS_API_TOKEN is not set" | The `env` block is missing or misspelled in the config. |
| Claude says the access token was rejected, or 401 / "Invalid access token" | The token has expired (tokens stop working on the expiry date you chose), was deleted, or was copied wrongly. Create a new one (Step 1), replace the old one in the config, then fully quit and reopen Claude Desktop. You can delete the expired token under Approved Integrations. |
| "This course hides its Files tab" | Normal for many courses. Claude then finds files through the course modules and pages instead; nothing to fix. |
| "Page images need the @napi-rs/canvas package" | Run `npm install` and then `npm run build` in the `Canvas-MCP` folder, and fully quit and reopen Claude Desktop. |
| A file or quiz is missing | The instructor may have hidden or locked it. The server can only see what you can see as a student. |

### Updating to a newer version

In the `Canvas-MCP` folder, run `git pull` (or download the ZIP again), then:

```
npm install
npm run build
```

Then fully quit and reopen Claude Desktop.

---

## Part 2: Flashcards with Anki (optional)

### How it works

1. You ask Claude for flashcards, for example *"Make flashcards from this week's MAT188 lecture slides."*
2. Claude reads the course material from Quercus.
3. Claude reads the server's built-in **flashcard guide** and writes **cloze cards**: short sentences with a
   hidden word or phrase, like *"A matrix with a zero determinant is {{c1::not invertible}}."* Each card is
   designed to be answered in your head in about 20 seconds, so a round of reviews goes fast.
4. Claude **shows you the cards first**. Ask for changes by number ("drop 4", "make 7 shorter", "more cards on
   eigenvalues").
5. When you're happy, Claude adds them to Anki in a deck named after the course and topic, e.g.
   *MAT188 - Week 3 Determinants*.

You can also start from the **make_flashcards** prompt: in Claude Desktop it is in the **+** menu under
**quercus**; in Claude Code, type `/mcp__quercus__make_flashcards`.

### Step 1. Install Anki

Download the desktop app from [apps.ankiweb.net](https://apps.ankiweb.net) and open it once. The server needs
the **desktop** app; AnkiWeb in a browser can't receive cards. (Your phone gets the cards later by syncing.)

### Step 2. Install the AnkiConnect add-on (recommended)

AnkiConnect lets Claude put cards straight into Anki.

1. In Anki, go to **Tools → Add-ons → Get Add-ons…**
2. Enter the code **`2055492159`** and click **OK**.
3. **Restart Anki.**

AnkiConnect only accepts connections from your own computer, and the server only ever talks to Anki on your
own computer.

### Step 3. Make cards

**Keep Anki open** while Claude adds cards. The first time, Claude creates a note type called
**Cloze (quercus-mcp)**: a normal cloze card that also colours code (Java, Python, C, C++, JavaScript,
TypeScript, SQL, R). Your existing note types and decks are not changed.

After adding, Claude tells you how many cards were added, which were already in the deck, and confirms it
checked them in Anki.

### Without AnkiConnect

If Anki is closed or AnkiConnect isn't installed, Claude saves the cards to a file instead and tells you where,
e.g. `Documents/quercus-mcp/anki/mat188_week_3_determinants_anki.txt`. To add them:

1. Open Anki and choose **File → Import**.
2. Pick the file and click **Import**. The file already tells Anki the note type, deck and format, so no
   settings need changing.

Code in imported cards isn't coloured; cards added through AnkiConnect are.

### Good to know

- **Sending a set again is safe.** Cards already in the deck are recognised by their text and skipped, so only
  new ones are added.
- **Changing cards later:** if only the explanation on the back changed, Claude can update it in place. If the
  card's sentence changed, it's added as a new card; delete the old one in Anki's **Browse** window.
- **Tags:** every card is tagged `quercus-mcp`, plus the course and topic, so you can find a set in **Browse**
  (e.g. search `tag:quercus-mcp`) or delete it.
- **Phone and tablet:** sync Anki on your computer, then sync the Anki app on your phone.

### If something goes wrong

| Problem | Fix |
|---|---|
| "Anki is not reachable through AnkiConnect" | Open Anki, check AnkiConnect is listed under **Tools → Add-ons**, and restart Anki after installing it. Claude saved a file meanwhile; import it or ask Claude to add the cards again. |
| "AnkiConnect: valid api key must be provided" | You set an API key in AnkiConnect's config. Add `"QUERCUS_ANKI_CONNECT_KEY": "your key"` to the `env` block in Step 4. |
| Cards went to the wrong deck name | Tell Claude the deck name you want before it adds the cards. |

---

## Settings reference

All of these go in the `env` block of the config (Part 1, Step 4). Only the first is required.

| Setting | What it does | Default |
|---|---|---|
| `QUERCUS_API_TOKEN` | Your Canvas access token | (required) |
| `QUERCUS_BASE_URL` | Your school's Canvas API address | `https://q.utoronto.ca/api/v1` |
| `QUERCUS_CACHE` | `off` stops saving extracted file text | on |
| `QUERCUS_CACHE_DIR` | Where extracted file text is saved | `~/.cache/quercus-mcp` |
| `QUERCUS_MAX_FILE_MB` | Largest course file the server will download | `50` |
| `QUERCUS_ANKI_DIR` | Where flashcard import files are saved | `~/Documents/quercus-mcp/anki` |
| `QUERCUS_ANKI_CONNECT_PORT` | AnkiConnect's port, if you changed it | `8765` |
| `QUERCUS_ANKI_CONNECT_KEY` | AnkiConnect's API key, if you set one | (none) |

## Privacy and rules

- The server runs only on your computer. Your token is sent only to your school's Canvas server.
- Everything it does on Quercus is **read-only**: it can't submit, post, or change anything.
- Course text it reads is saved on your computer only (the cache folder above), to avoid downloading the same
  file twice.
- Scanned pages that Claude looks at are turned into images on your computer and sent only to Claude, the same
  way the text of your files is.
- This is a personal tool: use your own token only, and don't run it as a service for other students (Canvas
  requires a different sign-in method, OAuth, for that). Check your school's rules on third-party tools.
