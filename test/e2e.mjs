// End-to-end test: mock Quercus + mock storage host, driven through a real MCP stdio client.
// Usage: node test/e2e.mjs <projectDir> <fixturesDir>  (run via `npm test`)
import http from "node:http";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [projectDir, fixtures] = process.argv.slice(2).map((p) => resolve(p));
const sdk = (p) => import(pathToFileURL(join(projectDir, "node_modules/@modelcontextprotocol/sdk/dist/esm", p)).href);
const { Client } = await sdk("client/index.js");
const { StdioClientTransport } = await sdk("client/stdio.js");

const TOKEN = "test-token-123";
const CACHE_DIR = join(fixtures, "cache");
rmSync(CACHE_DIR, { recursive: true, force: true });
const log = { apiAuth: [], storageAuth: [], rateLimited: 0, assignmentIncludes: [] };

// Course 9: like MAT244 (totals hidden, one group, no weights). Course 8: weighted groups with a drop rule.
const sub = (o) => ({ score: null, grade: null, submitted_at: null, late: false, missing: false, excused: false, ...o });
const gradeData = {
  "/api/v1/courses/9": { id: 9, name: "MAT244 test", hide_final_grades: true, apply_assignment_group_weights: false },
  "/api/v1/courses/9/assignment_groups": [{ id: 1, name: "Assignments", group_weight: 0 }],
  "/api/v1/courses/9/assignments": [
    { id: 11, name: "TT1", points_possible: 42, assignment_group_id: 1, grading_type: "points", secure_params: "JWT.SECRET.X",
      has_submitted_submissions: true, graded_submissions_exist: true, description: "<p>Term test <strong>one</strong></p>",
      submission: sub({ score: 38, grade: "38", posted_at: "2026-10-25T00:00:00Z" }) },
    { id: 12, name: "Week 1 Tutorial", points_possible: 2, assignment_group_id: 1, submission: sub({ excused: true }) },
    { id: 13, name: "Week 2 Tutorial", points_possible: 2, assignment_group_id: 1, due_at: "2026-09-20T03:59:00Z", submission: sub({ missing: true }) },
    { id: 14, name: "Week 3 Tutorial", points_possible: 2, assignment_group_id: 1, submission: sub({ submitted_at: "2026-09-27T15:00:00Z", late: true }) },
    { id: 15, name: "TT2", points_possible: 42, assignment_group_id: 1, has_submitted_submissions: true, submission: sub({}) },
    { id: 16, name: "Bonus | quiz", points_possible: 2, assignment_group_id: 1, omit_from_final_grade: true, submission: sub({ score: 1.5, late: true }) },
  ],
  "/api/v1/courses/9/enrollments": [{ course_id: 9, type: "StudentEnrollment", enrollment_state: "active", grades: { html_url: "https://q/grades/1" } }],
  "/api/v1/courses/8": { id: 8, name: "Weighted test", hide_final_grades: false, apply_assignment_group_weights: true },
  "/api/v1/courses/8/assignment_groups": [
    { id: 21, name: "Tests", group_weight: 60, rules: { drop_lowest: 1 } },
    { id: 22, name: "Labs", group_weight: 40, rules: {} },
  ],
  "/api/v1/courses/8/assignments": [
    { id: 31, name: "Test 1", points_possible: 100, assignment_group_id: 21, submission: sub({ score: 80 }) },
    { id: 32, name: "Lab 1", points_possible: 10, assignment_group_id: 22, submission: sub({ score: 9 }) },
    { id: 33, name: "Lab 2", points_possible: 10, assignment_group_id: 22, submission: sub({}) },
  ],
  // Raw-ish Canvas objects with noise fields that the compact views must drop.
  "/api/v1/courses": [
    { id: 9, name: "MAT244 test", course_code: "MAT244", uuid: "U-U-I-D", term: { name: "Fall 2026" },
      enrollments: [{ type: "student" }, { type: "student" }], hide_final_grades: true, calendar: { ics: "x" } },
    { id: 8, name: "TA course", course_code: "TA course", term: { name: "Fall 2026" }, enrollments: [{ type: "ta" }] },
  ],
  "/api/v1/announcements": [
    { id: 401, context_code: "course_9", title: "TT2 room change", posted_at: "2026-11-20T10:00:00Z",
      author: { display_name: "Prof X", avatar_image_url: "https://img" }, message: "<p>Now in <b>IB 110</b>.</p>",
      attachments: [{ id: 901, display_name: "rooms.pdf", url: "https://secret" }], read_state: "read", permissions: {} },
  ],
  "/api/v1/users/self/todo": [
    { type: "submitting", course_id: 9, context_name: "MAT244 test", html_url: "https://q/a/15",
      assignment: { id: 15, name: "TT2", due_at: "2026-12-05T04:59:00Z", points_possible: 42, secure_params: "JWT" } },
  ],
  "/api/v1/users/self/upcoming_events": [
    { id: "assignment_15", title: "TT2", type: "assignment", context_code: "course_9", context_name: "MAT244 test",
      assignment: { id: 15, due_at: "2026-12-05T04:59:00Z", points_possible: 42 }, html_url: "https://q/a/15" },
    { id: 77, title: "Office hours", type: "event", context_code: "course_9", start_at: "2026-12-02T15:00:00Z",
      end_at: "2026-12-02T16:00:00Z", location_name: "DH 2010", description: "<p>Bring questions</p>", all_day: false },
  ],
  "/api/v1/calendar_events": [
    { id: "assignment_16", title: "Final review", type: "assignment", context_code: "course_9",
      assignment: { id: 16, due_at: "2026-12-08T04:59:00Z", points_possible: 0 } },
  ],
  "/api/v1/courses/9/modules": [
    { id: 1, name: "Week 11", state: "unlocked", items_count: 4, items_url: "x", items: [
      { id: 1, title: "Slides.pdf", type: "File", content_id: 44, indent: 0, url: "https://q/api", html_url: "https://q" },
      { id: 2, title: "Tutorial Activity Sheets", type: "Page", page_url: "tutorial-activity-sheets", indent: 2 },
      { id: 3, title: "Crowdmark", type: "ExternalTool", content_id: 5, external_url: "https://app.crowdmark.com/" },
      { id: 4, title: "TT2", type: "Assignment", content_id: 15 },
    ] },
    { id: 2, name: "Big module", items_count: 1 },
  ],
  "/api/v1/courses/9/modules/2/items": [{ id: 9, title: "Late notes.pdf", type: "File", content_id: 45 }],
  "/api/v1/users/self/enrollments": [
    { course_id: 9, type: "StudentEnrollment", grades: { html_url: "https://q/grades/1" } },
    { course_id: 8, type: "StudentEnrollment", grades: { html_url: "https://q/grades/2", current_score: 84, final_score: 70.6, current_grade: null } },
  ],
};

const listen = (handler) =>
  new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(0, "127.0.0.1", () => resolve(s));
  });

// Storage host (different origin): must never receive the token.
const storage = await listen((req, res) => {
  log.storageAuth.push(req.headers.authorization ?? null);
  const name = decodeURIComponent(req.url.split("/").pop().split("?")[0]);
  res.writeHead(200, { "Content-Type": "application/octet-stream" });
  res.end(readFileSync(join(fixtures, name)));
});
const STORAGE = `http://localhost:${storage.address().port}`;

let quercus;
const files = {
  1: { filename: "lecture.pdf", ct: "application/pdf" },
  2: { filename: "slides.pptx", ct: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  3: { filename: "handout.docx", ct: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  4: { filename: "archive.zip", ct: "application/zip" },
  5: { filename: "locked.pdf", ct: "application/pdf", locked: true },
  6: { filename: "scan.pdf", ct: "application/pdf" },
  7: { filename: "scan.pptx", ct: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  8: { filename: "diagram.png", ct: "image/png" },
  9: { filename: "broken.png", ct: "image/png" },
};
let firstMetaCall = true;
quercus = await listen((req, res) => {
  const base = `http://127.0.0.1:${quercus.address().port}`;
  const url = new URL(req.url, base);
  if (url.pathname.startsWith("/api/")) log.apiAuth.push(req.headers.authorization ?? null);

  let m;
  // Course 666 and file 10 answer as Quercus does once the token has expired.
  if (url.pathname.startsWith("/api/v1/courses/666/") || url.pathname === "/api/v1/files/10") {
    res.writeHead(401, { "Content-Type": "application/json", "WWW-Authenticate": 'Bearer realm="canvas-lms"' });
    return res.end('{"errors":[{"message":"Invalid access token."}]}');
  }
  if ((m = url.pathname.match(/^\/api\/v1\/files\/(\d+)$/))) {
    if (firstMetaCall) {
      firstMetaCall = false;
      log.rateLimited++;
      res.writeHead(403, { "Retry-After": "0" });
      return res.end("403 Forbidden (Rate Limit Exceeded)");
    }
    const f = files[m[1]];
    if (!f) return res.writeHead(404).end('{"errors":[{"message":"not found"}]}');
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({
      id: Number(m[1]), display_name: f.filename, filename: f.filename, "content-type": f.ct, size: 1000,
      url: f.locked ? "" : `${base}/files/${m[1]}/download?download_frd=1&verifier=SECRET`,
      modified_at: f.modified ?? "2026-10-01T12:00:00Z", locked_for_user: !!f.locked,
      lock_explanation: f.locked ? "This file is locked until Dec 1." : undefined,
    }));
  }
  if ((m = url.pathname.match(/^\/files\/(\d+)\/download$/))) {
    log.apiAuth.push(req.headers.authorization ?? null);
    res.writeHead(302, { Location: `${STORAGE}/blob/${encodeURIComponent(files[m[1]].filename)}?sig=abc` });
    return res.end();
  }
  if (url.pathname === "/api/v1/courses/9/files") {
    const page = Number(url.searchParams.get("page") ?? 1);
    const next = `<${base}/api/v1/courses/9/files?page=${page + 1}&per_page=100>; rel="next"`;
    res.writeHead(200, { "Content-Type": "application/json", Link: next });
    return res.end(JSON.stringify([{ id: page }]));
  }
  if (url.pathname === "/api/v1/courses/7/files") {
    res.writeHead(403, { "Content-Type": "application/json" });
    return res.end('{"status":"unauthorized","errors":[{"message":"user not authorized to perform that action"}]}');
  }
  // Canvas also uses 401 for an action the user may not do: still a hidden Files tab, not a token problem.
  if (url.pathname === "/api/v1/courses/6/files") {
    res.writeHead(401, { "Content-Type": "application/json" });
    return res.end('{"status":"unauthorized","errors":[{"message":"user not authorized to perform that action"}]}');
  }
  if (url.pathname === "/api/v1/courses/9/pages/week-11-tutorial") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({
      title: "Week 11 Tutorial", url: "week-11-tutorial", updated_at: "2026-11-24T09:00:00Z",
      body: `<h2>Series solutions</h2><p>Solve <img class="equation_image" title="y'' + xy = 0" ` +
        `src="/equation_images/abc" alt="LaTeX: y'' + xy = 0" data-equation-content="y'' + xy = 0"> near ` +
        `<img class="equation_image" alt="LaTeX: x_0 = 0" data-equation-content="|x| &lt; 2"> using power series.</p>` +
        `<ul><li>Find the recurrence</li><li>Radius &amp; interval</li></ul>` +
        `<table><tr><th>Part</th><th>Marks</th></tr><tr><td>a</td><td>2</td></tr></table>` +
        `<p><a class="instructure_file_link" href="${base}/courses/9/files/555?wrap=1" ` +
        `data-api-endpoint="${base}/api/v1/courses/9/files/555">Tutorial 11 sheet.pdf</a> and ` +
        `<a href="/courses/9/files/555/download">same sheet again</a>, ` +
        `<a href="/courses/9/files/556/download?download_frd=1">Solutions.pdf</a>, ` +
        `<a href="/courses/9/pages/week-10-tutorial">Week 10</a>, ` +
        `<a href="https://example.com/notes">Textbook site</a>, <a href="#top">top</a>, ` +
        `<a href="mailto:ta@example.com">email TA</a></p>` +
        `<p><img src="/courses/9/files/777/preview" alt="Phase portrait"></p>`,
    }));
  }
  if (url.pathname === "/api/v1/courses/9/front_page") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ title: "Home", url: "home", body: "<p>Welcome to MAT244</p>" }));
  }
  const json = (body) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const grades = gradeData[url.pathname];
  if (grades) {
    if (url.pathname.endsWith("/assignments")) log.assignmentIncludes.push(url.searchParams.getAll("include[]"));
    return json(grades);
  }
  if (url.pathname === "/api/v1/courses/9/pages/locked-page") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ title: "Secret", url: "locked-page", body: null, locked_for_user: true, lock_explanation: "Unlocks on Dec 1." }));
  }
  res.writeHead(404).end("{}");
});


// Mock AnkiConnect (Anki's add-on API). The deck already holds one note, and its subdeck another, to test
// matching against existing notes.
const ANKI_DIR = join(fixtures, "anki");
rmSync(ANKI_DIR, { recursive: true, force: true });
const DECK = "BIO130 - Week 3";
const anki = {
  requests: [],
  models: { Cloze: { fields: ["Text", "Back Extra"], templates: { "Cloze": { Front: "{{cloze:Text}}", Back: "x" } } } },
  notes: [
    { id: 1, deck: DECK, model: "Cloze", fields: { Text: "Already here {{c1::old}}.", "Back Extra": "Old reason." } },
    { id: 2, deck: `${DECK}::Extra`, model: "Cloze", fields: { Text: "In a subdeck {{c1::x}}.", "Back Extra": "" } },
  ],
  nextId: 100,
  failCreateModel: false,
  breakRender: false,
};
const clozeNums = (text) => [...new Set([...text.matchAll(/\{\{c(\d+(?:,\d+)*)::/g)].flatMap((m) => m[1].split(",")))];
const cardsOf = (note) => clozeNums(note.fields[Object.keys(note.fields)[0]]).map((num) => ({ cardId: note.id * 10 + Number(num), note: note.id, num }));
const render = (text, num) =>
  anki.breakRender ? text : text.replace(/\{\{c(\d+(?:,\d+)*)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g, (_, nums, ans, hint) =>
    nums.split(",").includes(num) ? `<span class="cloze">[${hint ?? "..."}]</span>` : ans);
const ankiServer = await listen((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const r = JSON.parse(body);
    anki.requests.push({ ...r, host: req.headers.host });
    const reply = (result, error = null) => res.end(JSON.stringify({ result, error }));
    const p = r.params ?? {};
    switch (r.action) {
      case "version": return reply(6);
      case "modelNames": return reply(Object.keys(anki.models));
      case "createModel":
        if (anki.failCreateModel) return reply(null, "collection is not available");
        anki.models[p.modelName] = { fields: p.inOrderFields, css: p.css, isCloze: p.isCloze,
          templates: Object.fromEntries(p.cardTemplates.map((t) => [t.Name, { Front: t.Front, Back: t.Back }])) };
        return reply({});
      case "modelTemplates": return reply(anki.models[p.modelName].templates);
      case "updateModelTemplates": anki.models[p.model.name].templates = p.model.templates; return reply(null);
      case "updateModelStyling": anki.models[p.model.name].css = p.model.css; return reply(null);
      case "modelFieldNames": return reply(anki.models[p.modelName]?.fields ?? null);
      case "createDeck": return reply(1);
      case "findNotes": {
        const deck = p.query.match(/^"deck:((?:\\.|[^"\\])*)"/)[1].replace(/\\(.)/g, "$1");
        return reply(anki.notes.filter((n) => n.deck === deck).map((n) => n.id));
      }
      case "notesInfo":
        return reply(p.notes.map((id) => anki.notes.find((n) => n.id === id)).map((n) => ({ noteId: n.id, modelName: n.model,
          fields: Object.fromEntries(Object.entries(n.fields).map(([k, v], order) => [k, { value: v, order }])) })));
      case "addNotes":
        return reply(p.notes.map((n) => {
          const id = anki.nextId++;
          anki.notes.push({ id, deck: n.deckName, model: n.modelName, fields: n.fields, tags: n.tags });
          return id;
        }));
      case "updateNoteFields": Object.assign(anki.notes.find((n) => n.id === p.note.id).fields, p.note.fields); return reply(null);
      case "findCards": {
        const ids = p.query.replace(/^nid:/, "").split(",").map(Number);
        return reply(anki.notes.filter((n) => ids.includes(n.id)).flatMap(cardsOf).map((c) => c.cardId));
      }
      case "cardsInfo":
        return reply(anki.notes.flatMap(cardsOf).filter((c) => p.cards.includes(c.cardId)).map((c) => {
          const text = Object.values(anki.notes.find((n) => n.id === c.note).fields)[0];
          return { cardId: c.cardId, note: c.note, question: render(text, c.num), answer: render(text, c.num) };
        }));
      default: return reply(null, "unsupported action");
    }
  });
});

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(projectDir, "dist/index.js")],
  env: {
    ...process.env,
    QUERCUS_API_TOKEN: TOKEN,
    QUERCUS_BASE_URL: `http://127.0.0.1:${quercus.address().port}/api/v1`,
    QUERCUS_CACHE_DIR: CACHE_DIR,
    QUERCUS_ANKI_CONNECT_PORT: String(ankiServer.address().port),
    QUERCUS_ANKI_CONNECT_KEY: "anki-key",
    QUERCUS_ANKI_DIR: ANKI_DIR,
  },
});
const client = new Client({ name: "e2e", version: "0" });
await client.connect(transport);

let failures = 0;
const check = (name, cond, detail = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `\n      ${detail}`}`);
  if (!cond) failures++;
};
const call = async (name, args) => {
  const r = await client.callTool({ name, arguments: args });
  return { text: r.content.map((c) => c.text).join("\n"), isError: !!r.isError };
};

const tools = (await client.listTools()).tools.map((t) => t.name);
check(
  "get_file_text, get_page_images, get_page_text, get_my_scores, add_anki_cards and get_flashcard_guide are registered (17 tools)",
  ["get_file_text", "get_page_images", "get_page_text", "get_my_scores", "add_anki_cards", "get_flashcard_guide"].every((t) => tools.includes(t)) && tools.length === 17,
  tools.join(",")
);

const pdf = await call("get_file_text", { file_id: "1" });
console.log("\n--- PDF output ---\n" + pdf.text + "\n");
check("PDF: rate-limited request was retried", log.rateLimited === 1 && !pdf.isError, pdf.text);
check("PDF: page 1 text", /--- Page 1 ---\nWeek 3: Photosynthesis/.test(pdf.text), pdf.text);
check("PDF: page 3 text", /--- Page 3 ---\nThe Calvin cycle fixes CO2/.test(pdf.text));
check("PDF: page 2 flagged low-text", /^Low-text pages .*: 2$/m.test(pdf.text));

const pptx = await call("get_file_text", { file_id: "2" });
console.log("--- PPTX output ---\n" + pptx.text + "\n");
check("PPTX: presentation order (slide2.xml first)", /--- Slide 1 ---\nEnzymes & Kinetics/.test(pptx.text), pptx.text);
check("PPTX: bullet level indent + entity decode", pptx.text.includes("\n  Michaelis–Menten model"));
check("PPTX: <a:br/> becomes newline", pptx.text.includes("Vmax\nKm"));
check("PPTX: SmartArt text", pptx.text.includes("SmartArt: substrate binds active site"));
check("PPTX: notes body only", pptx.text.includes("[Speaker notes]\nStress that Km") && !pptx.text.includes("Slide image"));
check("PPTX: level-2 bullet", pptx.text.includes("\n    Raises apparent Km"));
check("PPTX: image-only slide 3 flagged", /Low-text slides .*: 3$/m.test(pptx.text));

const docx = await call("get_file_text", { file_id: "3", max_chars: 5000 });
console.log("--- DOCX (max_chars 5000) header ---\n" + docx.text.split("\n").slice(0, 5).join("\n") + "\n");
check("DOCX: chunked into parts with next-range hint", /Showing part 1 of \d+/.test(docx.text) && /pages="2(-\d+)?"/.test(docx.text), docx.text.slice(0, 400));
check("DOCX: first text", docx.text.includes("Lab 2 Handout"));
const docx2 = await call("get_file_text", { file_id: "3", pages: "2" });
check("DOCX: pages=2 returns part 2", /--- Part 2 ---/.test(docx2.text) && !/--- Part 1 ---/.test(docx2.text));

const big = await call("get_file_text", { file_id: "1", max_chars: 1000, pages: "1" });
check("Range: pages=1 shows only page 1", /Showing page 1 of 3/.test(big.text) && !big.text.includes("Page 3"), big.text);

const bad = await call("get_file_text", { file_id: "1", pages: "abc" });
check("Range: invalid pages is an error", bad.isError && /Invalid pages value/.test(bad.text), bad.text);
const zip = await call("get_file_text", { file_id: "4" });
check("Unsupported type is a clear error", zip.isError && /Unsupported file type/.test(zip.text), zip.text);
const locked = await call("get_file_text", { file_id: "5" });
check("Locked file is a clear error", locked.isError && /locked for you/.test(locked.text), locked.text);
const missing = await call("get_file_text", { file_id: "99" });
check("404 is an error without the token", missing.isError && /404/.test(missing.text) && !missing.text.includes(TOKEN), missing.text);

check("Token sent on every Quercus request", log.apiAuth.length > 0 && log.apiAuth.every((a) => a === `Bearer ${TOKEN}`), JSON.stringify(log.apiAuth));
check("Token never sent to storage host", log.storageAuth.length >= 3 && log.storageAuth.every((a) => a === null), JSON.stringify(log.storageAuth));

const list = await call("list_files", { course_id: "9" });
check("Pagination stops at 10 pages with truncation note", /truncated after 10 items/.test(list.text), list.text.slice(-200));

const hidden = await call("list_files", { course_id: "7" });
check(
  "list_files 403 explains the hidden Files tab and points to modules",
  hidden.isError && /hides its Files tab/.test(hidden.text) && /get_course_modules/.test(hidden.text) && /get_page_text/.test(hidden.text),
  hidden.text
);
const hidden401 = await call("list_files", { course_id: "6" });
check("list_files 401 'not authorized' is still a hidden Files tab", hidden401.isError && /hides its Files tab/.test(hidden401.text), hidden401.text);

// ---------- Expired or revoked token ----------
const tokenMsg = (t) =>
  /access token was rejected: it has expired, been deleted, or is wrong \(Quercus said: "Invalid access token\."\)/.test(t) &&
  t.includes("Account → Settings → Approved Integrations → New Access Token") && /never in the chat/.test(t) &&
  /Don't look for the course material in a browser/.test(t) && !t.includes(TOKEN);
const expiredModules = await call("get_course_modules", { course_id: "666" });
check("Expired token: tells Claude only the user can fix it, with the steps", expiredModules.isError && tokenMsg(expiredModules.text), expiredModules.text);
const expiredFiles = await call("list_files", { course_id: "666" });
check("Expired token: list_files doesn't blame the Files tab", expiredFiles.isError && tokenMsg(expiredFiles.text) && !/Files tab/.test(expiredFiles.text),
  expiredFiles.text);
const expiredFile = await call("get_file_text", { file_id: "10" });
check("Expired token: get_file_text gives the same message", expiredFile.isError && tokenMsg(expiredFile.text), expiredFile.text);

const page = await call("get_page_text", { course_id: "9", page_url: "week-11-tutorial" });
console.log("\n--- Page output ---\n" + page.text + "\n");
check("Page: title and updated date", /^Page: Week 11 Tutorial \(course 9, page_url "week-11-tutorial"\)\nUpdated: 2026-11-24/.test(page.text), page.text);
check("Page: heading and list text", page.text.includes("Series solutions") && page.text.includes("- Radius & interval"));
check("Page: equation image kept as LaTeX", page.text.includes("Solve $y'' + xy = 0$ near"));
check("Page: LaTeX containing '<' survives", page.text.includes("$|x| < 2$ using power series"));
check("Page: table cells separated", page.text.includes("Part | Marks"));
check(
  "Page: linked files listed once each, with link text",
  /- file_id 555: Tutorial 11 sheet\.pdf\n- file_id 556: Solutions\.pdf\n- file_id 777: \[image\] Phase portrait/.test(page.text) &&
    page.text.match(/file_id 555/g).length === 1,
  page.text
);
check("Page: linked page listed", page.text.includes(`- course_id 9, page_url "week-10-tutorial": Week 10`));
check(
  "Page: external link listed; anchors and mailto skipped",
  page.text.includes("- Textbook site: https://example.com/notes") && !page.text.includes("#top") && !page.text.includes("mailto"),
  page.text
);
const front = await call("get_page_text", { course_id: "9", page_url: "front_page" });
check("Page: front_page uses the front page endpoint", !front.isError && front.text.includes("Welcome to MAT244"), front.text);
const lockedPage = await call("get_page_text", { course_id: "9", page_url: "locked-page" });
check("Page: locked page is a clear error", lockedPage.isError && /locked for you.*Unlocks on Dec 1/.test(lockedPage.text), lockedPage.text);
const missingPage = await call("get_page_text", { course_id: "9", page_url: "nope" });
check("Page: missing page is an error", missingPage.isError && /404/.test(missingPage.text), missingPage.text);

// ---------- Grades ----------
const scores = await call("get_my_scores", { course_id: "9" });
console.log("\n--- get_my_scores (hidden totals) ---\n" + scores.text + "\n");
check("Scores: says the instructor hides the course total", /hides the course total/.test(scores.text), scores.text);
check("Scores: graded row with percentage", scores.text.includes("| TT1 | Assignments | 38/42 (90.5%) | graded |"));
check("Scores: excused / missing / submitted / not visible statuses",
  /\| Week 1 Tutorial \|.*\| excused \|/.test(scores.text) &&
  /\| Week 2 Tutorial \|.*\| missing; due 2026-09-20 \|/.test(scores.text) &&
  /\| Week 3 Tutorial \|.*\| submitted 2026-09-27, late, no score yet \|/.test(scores.text) &&
  /\| TT2 \| Assignments \| –\/42 \| no score visible/.test(scores.text), scores.text);
check("Scores: omitted item shown but not counted; '|' in names escaped",
  scores.text.includes("| Bonus / quiz | Assignments | 1.5/2 (75.0%) | graded, late; not counted in final grade |") &&
  scores.text.includes("Graded and counted: 1 item, 38/42 points (90.5%)."), scores.text);
check("Scores: status counts", scores.text.includes("Status of all 6 assignments: 2 graded, 1 excused, 1 missing, 1 submitted, 1 no score visible."));
check("Scores: no weights → points to the course outline", /does not use assignment-group weights/.test(scores.text) && /course outline/.test(scores.text));

const weighted = await call("get_my_scores", { course_id: "8" });
console.log("--- get_my_scores (weighted) ---\n" + weighted.text.split("\n| Assignment")[0] + "\n");
check("Scores: no hidden-total note when totals are shown", !/hides the course total/.test(weighted.text));
check("Scores: per-group totals with weights",
  weighted.text.includes("- Tests, weight 60%: 80/100 (80.0%), 1 graded") && weighted.text.includes("- Labs, weight 40%: 9/10 (90.0%), 1 graded"), weighted.text);
check("Scores: weighted percentage", weighted.text.includes("Weighted by Canvas group weights: 84.0% over the 100% of the course weight"), weighted.text);
check("Scores: drop rules flagged as not applied", /Drop rules exist \(Tests: drop lowest 1\) but are not applied/.test(weighted.text), weighted.text);
check("Scores: requests include[]=submission", log.assignmentIncludes.length >= 2 && log.assignmentIncludes.every((i) => i.includes("submission")), JSON.stringify(log.assignmentIncludes));

const assignments = await call("list_assignments", { course_id: "9" });
const parsed = JSON.parse(assignments.text);
check("list_assignments: own status and score included", parsed[0].my_status === "graded" && parsed[0].my_score === 38 && parsed[2].my_status === "missing", assignments.text.slice(0, 600));
check("list_assignments: course-wide flags and secure_params removed",
  !/has_submitted_submissions|graded_submissions_exist|secure_params|JWT\.SECRET/.test(assignments.text), assignments.text.slice(0, 600));
check("list_assignments: description as plain text", parsed[0].description === "Term test one", parsed[0].description);

const hiddenGrades = await call("get_course_grades", { course_id: "9" });
check("get_course_grades: hidden totals explained", /hidden by the instructor.*get_my_scores/.test(hiddenGrades.text), hiddenGrades.text);
const allGrades = JSON.parse((await call("list_all_grades", {})).text);
check("list_all_grades: visible totals kept, nulls and html_url dropped",
  allGrades[1].grades.current_score === 84 && !("current_grade" in allGrades[1].grades) && !("html_url" in allGrades[1].grades) &&
  typeof allGrades[0].grades === "string", JSON.stringify(allGrades));

// ---------- Local cache ----------
const downloads = () => log.storageAuth.length;
check("Cache: entry written for the PDF", existsSync(join(CACHE_DIR, "files", "1.json")));
let before = downloads();
const hit = await call("get_file_text", { file_id: "1" });
check("Cache: unchanged file served from cache, no download",
  downloads() === before && /^Source: file checked on Quercus just now and unchanged since its text was extracted on \d{4}-\d\d-\d\d, so that text was reused from the local cache instead of downloading the file again\. It is identical to a fresh read\.$/m.test(hit.text) &&
  hit.text.includes("The Calvin cycle fixes CO2"), hit.text.slice(0, 300));
files[1].modified = "2026-11-15T09:00:00Z";
before = downloads();
const changed = await call("get_file_text", { file_id: "1" });
check("Cache: changed modified_at re-downloads and re-extracts",
  downloads() === before + 1 && !changed.text.includes("local cache") && changed.text.includes("modified 2026-11-15"), changed.text.slice(0, 300));
before = downloads();
const again = await call("get_file_text", { file_id: "1" });
check("Cache: new version cached in turn", downloads() === before && again.text.includes("local cache"));
files[1].locked = true;
const nowLocked = await call("get_file_text", { file_id: "1" });
check("Cache: lock checks still apply to cached files", nowLocked.isError && /locked for you/.test(nowLocked.text), nowLocked.text);
files[1].locked = false;

// ---------- Page images ----------
const { createRequire } = await import("node:module");
const { loadImage, createCanvas } = createRequire(join(projectDir, "package.json"))("@napi-rs/canvas");
const callRaw = (name, args) => client.callTool({ name, arguments: args });
const texts = (r) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
const imagesOf = (r) => r.content.filter((c) => c.type === "image");
/** Decodes a returned image; gives its size and a function to read one pixel's [r, g, b]. */
const decode = async (img) => {
  const pic = await loadImage(Buffer.from(img.data, "base64"));
  const c = createCanvas(pic.width, pic.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(pic, 0, 0);
  const px = (x, y) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)];
  return { width: pic.width, height: pic.height, px };
};
const near = ([r, g, b], [R, G, B]) => Math.abs(r - R) < 40 && Math.abs(g - G) < 40 && Math.abs(b - B) < 40;

check("get_file_text: low-text pages point to get_page_images",
  pdf.text.includes('To read them, look at them as images: call get_page_images with file_id "1" and pages "2" (up to 5 per call).'), pdf.text);
const scanText = await call("get_file_text", { file_id: "6" });
check("get_file_text: get_page_images hint names at most 5 pages",
  /^Low-text pages .*: 1-7$/m.test(scanText.text) && scanText.text.includes('file_id "6" and pages "1-5"'), scanText.text.slice(0, 500));

const scanPdf = await callRaw("get_page_images", { file_id: "6", pages: "1" });
const pdfImgs = imagesOf(scanPdf);
check("Images: PDF page returned as one JPEG", !scanPdf.isError && pdfImgs.length === 1 && pdfImgs[0].mimeType === "image/jpeg",
  JSON.stringify(scanPdf.content.map((c) => c.type === "image" ? c.mimeType : c.text)));
if (pdfImgs.length) {
  const p = await decode(pdfImgs[0]);
  check("Images: PDF page scaled to 1568 px on the long side", p.height === 1568 && Math.abs(p.width - 1211) <= 2, `${p.width}x${p.height}`);
  check("Images: PDF picture drawn (red centre) on a white page", near(p.px(p.width / 2, p.height / 2), [255, 0, 0]) && near(p.px(10, 10), [255, 255, 255]),
    `${p.px(p.width / 2, p.height / 2)} / ${p.px(10, 10)}`);
}
check("Images: header and page label", texts(scanPdf).includes("Showing page image 1 (JPEG, at most 1568 px on the longest side)") &&
  texts(scanPdf).includes("--- Page 1 ---"), texts(scanPdf));

const many = await callRaw("get_page_images", { file_id: "6", pages: "1-7" });
check("Images: at most 5 per call, with the rest to request next",
  imagesOf(many).length === 5 && texts(many).includes('More: call again with pages="6-7"') && texts(many).includes("--- Page 5 ---") &&
  !texts(many).includes("--- Page 6 ---"), texts(many));

const scanPptx = await callRaw("get_page_images", { file_id: "7", pages: "1-3" });
const pptxImgs = imagesOf(scanPptx);
check("Images: PPTX returns one image (slide 1 only)", !scanPptx.isError && pptxImgs.length === 1, texts(scanPptx));
if (pptxImgs.length) {
  const p = await decode(pptxImgs[0]);
  check("Images: PPTX largest picture chosen and scaled down", p.width === 1568 && Math.abs(p.height - 1045) <= 1 && near(p.px(p.width / 2, p.height / 2), [0, 0, 255]),
    `${p.width}x${p.height} ${p.px(p.width / 2, p.height / 2)}`);
}
check("Images: PPTX notes several pictures", texts(scanPptx).includes("--- Slide 1 --- (slide has 2 pictures; showing the largest)"), texts(scanPptx));
check("Images: EMF-only slide explained", /--- Slide 2 ---\nNo image: its picture is in an old Office vector format/.test(texts(scanPptx)), texts(scanPptx));
check("Images: text-only slide explained", /--- Slide 3 ---\nNo image: it has no picture/.test(texts(scanPptx)), texts(scanPptx));
check("Images: PPTX says slide text is in get_file_text", texts(scanPptx).includes("the slide's own text is in get_file_text"));

const docxImg = await callRaw("get_page_images", { file_id: "3", pages: "1" });
check("Images: DOCX refused with a pointer to get_file_text", docxImg.isError && /no fixed pages.*get_file_text/.test(texts(docxImg)), texts(docxImg));
const lockedImg = await callRaw("get_page_images", { file_id: "5", pages: "1" });
check("Images: locked file refused", lockedImg.isError && /locked for you/.test(texts(lockedImg)), texts(lockedImg));
const badImg = await callRaw("get_page_images", { file_id: "6", pages: "x" });
check("Images: invalid pages is an error", badImg.isError && /Invalid pages value/.test(texts(badImg)), texts(badImg));
const outImg = await callRaw("get_page_images", { file_id: "7", pages: "9" });
check("Images: out-of-range page is an error", outImg.isError && /No slides in range "9"; the file has 3 slides/.test(texts(outImg)), texts(outImg));
const noPages = await callRaw("get_page_images", { file_id: "6" });
check("Images: PDF without pages asks which pages", noPages.isError && /say which pages to show/.test(texts(noPages)), texts(noPages));

const diagram = await callRaw("get_page_images", { file_id: "8" });
const diagramImgs = imagesOf(diagram);
check("Image file: returned as one JPEG without pages", !diagram.isError && diagramImgs.length === 1 && diagramImgs[0].mimeType === "image/jpeg",
  texts(diagram));
check("Image file: header gives format and original size", texts(diagram).includes("Type: image (PNG), 2000x1000 px"), texts(diagram));
if (diagramImgs.length) {
  const p = await decode(diagramImgs[0]);
  check("Image file: scaled to 1568 px, colours kept", p.width === 1568 && p.height === 784 && near(p.px(p.width / 2, p.height / 2), [0, 160, 0]),
    `${p.width}x${p.height} ${p.px(p.width / 2, p.height / 2)}`);
}
const diagramText = await call("get_file_text", { file_id: "8" });
check("Image file: get_file_text points to get_page_images", diagramText.isError && /is an image.*get_page_images \(file_id "8"\)/.test(diagramText.text),
  diagramText.text);
const broken = await callRaw("get_page_images", { file_id: "9" });
check("Image file: undecodable image is a clear error", broken.isError && /Could not decode the image "broken\.png"/.test(texts(broken)), texts(broken));
check("Page: linked-files header points [image] files to get_page_images",
  page.text.includes("Linked files (read with get_file_text, using the file_id; look at [image] files with get_page_images):"), page.text);

check("Images: token still never sent to storage host", log.storageAuth.every((a) => a === null), JSON.stringify(log.storageAuth));

// ---------- Compact output ----------
const lines = (t) => t.split("\n").filter((l) => l.startsWith("{"));
const courses = await call("list_courses", {});
check("Compact: list_courses keeps id/name/term, drops noise",
  courses.text.includes('{"id":9,"name":"MAT244 test","course_code":"MAT244","term":"Fall 2026","course_total_hidden":true}') &&
  courses.text.includes('{"id":8,"name":"TA course","term":"Fall 2026","roles":["ta"]}') && !/uuid|calendar/.test(courses.text), courses.text);
const ann = await call("list_announcements", { course_ids: ["9"] });
check("Compact: announcements as text with attachment file IDs",
  lines(ann.text).length === 1 && ann.text.includes('"message":"Now in IB 110."') &&
  ann.text.includes('"attachments":[{"file_id":901,"name":"rooms.pdf"}]') && ann.text.includes('"author":"Prof X"') &&
  !/avatar|https:\/\/secret|read_state/.test(ann.text), ann.text);
const todo = await call("list_todo", {});
check("Compact: todo", todo.text.includes('"assignment":{"id":15,"name":"TT2","due_at":"2026-12-05T04:59:00Z","points_possible":42}') &&
  !todo.text.includes("secure_params"), todo.text);
const upcoming = await call("list_upcoming_events", {});
check("Compact: upcoming assignments and events",
  upcoming.text.includes('"type":"assignment","title":"TT2","course_id":9,"course":"MAT244 test","due_at":"2026-12-05T04:59:00Z","points_possible":42,"assignment_id":15') &&
  upcoming.text.includes('"type":"event","title":"Office hours","course_id":9,"start_at":"2026-12-02T15:00:00Z"') &&
  upcoming.text.includes('"location":"DH 2010","description":"Bring questions"'), upcoming.text);
const cal = await call("list_calendar_events", { course_ids: ["9"], start_date: "2026-12-01", end_date: "2026-12-31" });
check("Compact: calendar keeps zero points", cal.text.includes('"points_possible":0'), cal.text);
const mods = await call("get_course_modules", { course_id: "9" });
console.log("\n--- get_course_modules ---\n" + mods.text + "\n");
check("Compact: module items carry the right ID per type",
  mods.text.includes('{"title":"Slides.pdf","type":"File","file_id":44}') &&
  mods.text.includes('{"title":"Tutorial Activity Sheets","type":"Page","page_url":"tutorial-activity-sheets","indent":2}') &&
  mods.text.includes('{"title":"Crowdmark","type":"ExternalTool","external_url":"https://app.crowdmark.com/"}') &&
  mods.text.includes('{"title":"TT2","type":"Assignment","assignment_id":15}') && !/html_url|api/.test(mods.text), mods.text);
check("Compact: modules without inline items are fetched separately", mods.text.includes('"name":"Big module","items":[{"title":"Late notes.pdf","type":"File","file_id":45}]'), mods.text);
const dl = await call("get_file_download_url", { file_id: "2" });
check("Compact: get_file_download_url keeps url, drops nulls", /"url": "http:\/\/127\.0\.0\.1:\d+\/files\/2\/download/.test(dl.text) && !dl.text.includes("null"), dl.text);

// ---- flashcard guide and prompt
check("Server instructions point to the flashcard guide", /get_flashcard_guide/.test(client.getInstructions() ?? ""), client.getInstructions());
const guide = await call("get_flashcard_guide", {});
check("Guide: rules present, nothing personal, backticks unescaped",
  !guide.isError && guide.text.includes("## The friction rule") && guide.text.includes("{{c1::answer::hint}}") &&
  guide.text.includes("`\\( ... \\)`") && !guide.text.includes("\\`") &&
  !/Mani|MAT244|CSC207|STA260|CSC236|Claude Code/.test(guide.text),
  guide.text.slice(0, 300));
const prompts = (await client.listPrompts()).prompts.map((p) => p.name);
const prompt = await client.getPrompt({ name: "make_flashcards", arguments: { course: "BIO130", topic: "Week 3" } });
const promptText = prompt.messages[0].content.text;
check("Prompt: make_flashcards asks for the guide, Quercus tools and a review first",
  prompts.includes("make_flashcards") && promptText.startsWith("Make Anki flashcards for Week 3 in BIO130.") &&
  /get_flashcard_guide/.test(promptText) && /Show me the cards before adding them/.test(promptText),
  promptText);

// ---- add_anki_cards through AnkiConnect
const ankiCards = [
  { text: "y' = f(x)g(y) is {{c1::separable::which type?}}.", extra: "Variables split." },
  { text: "Already here {{c1::old}}.", extra: "Old reason." },
  { text: "A {{c1::Strategy}} swaps an {{c2::algorithm}}.\nAt run time.", extra: "a || b" },
  { text: 'Area {{c1::<anki-mathjax>\\pi r^2</anki-mathjax>}}, and <anki-mathjax block="true">x \\lt 1</anki-mathjax>.' },
  { text: "In a subdeck {{c1::x}}." },
];
const first = await call("add_anki_cards", { deck: DECK, cards: ankiCards, tags: ["BIO130", "week 3"] });
const ours = anki.models["Cloze (quercus-mcp)"];
const addReq = anki.requests.find((r) => r.action === "addNotes");
check("Anki: note type created once, as Cloze with highlighting and fields Text / Back Extra",
  first.text.startsWith('Created the note type "Cloze (quercus-mcp)"') && ours?.isCloze === true &&
  JSON.stringify(ours.fields) === '["Text","Back Extra"]' && /quercus-mcp note type v\d+/.test(ours.templates.Cloze.Front) &&
  ours.templates.Cloze.Back.includes("{{Back Extra}}") && ours.css.includes(".qm-kw") &&
  JSON.stringify(anki.models.Cloze.templates.Cloze) === '{"Front":"{{cloze:Text}}","Back":"x"}',
  first.text);
check("Anki: existing note matched by text in this deck only (not its subdeck)",
  first.text.includes('Added 4 of 5 notes (5 cards) to deck "BIO130 - Week 3"') &&
  first.text.includes("Already in the deck, unchanged: card 2.") &&
  anki.requests.find((r) => r.action === "findNotes")?.params.query === '"deck:BIO130 - Week 3" -"deck:BIO130 - Week 3::*"',
  first.text);
check("Anki: notes use the note type's fields; newline → <br>; raw pipe kept; tags cleaned; key and host",
  addReq?.params.notes.every((n) => n.modelName === "Cloze (quercus-mcp)" && n.deckName === DECK) &&
  addReq.params.notes[1].fields.Text === "A {{c1::Strategy}} swaps an {{c2::algorithm}}.<br>At run time." &&
  addReq.params.notes[1].fields["Back Extra"] === "a || b" &&
  JSON.stringify(addReq.params.notes[0].tags) === '["quercus-mcp","BIO130","week_3"]' &&
  anki.requests.every((r) => r.key === "anki-key" && r.host.startsWith("127.0.0.1:") && r.version === 6),
  JSON.stringify(addReq?.params.notes));
check("Anki: <anki-mathjax> converted to \\( \\) and \\[ \\]",
  addReq?.params.notes[2].fields.Text === "Area {{c1::\\(\\pi r^2\\)}}, and \\[x \\lt 1\\].",
  addReq?.params.notes[2].fields.Text);
check("Anki: new cards checked in Anki", first.text.includes("Checked in Anki: 5 cards created, as expected."), first.text);

const changedCards = ankiCards.map((c, i) => (i === 0 ? { ...c, extra: "New reason." } : c));
const resend = await call("add_anki_cards", { deck: DECK, cards: changedCards, tags: ["BIO130", "week 3"] });
check("Anki: sending a set again adds nothing and reports a changed Extra",
  resend.text.includes("Added 0 of 5 notes (0 cards)") && resend.text.includes("unchanged: card 2, 3, 4, 5.") &&
  resend.text.includes("different Extra, left as is: card 1. Call again with update_extra: true") &&
  !resend.text.includes("note type") && anki.requests.filter((r) => r.action === "createModel").length === 1,
  resend.text);
const updated = await call("add_anki_cards", { deck: DECK, cards: changedCards, update_extra: true });
check("Anki: update_extra replaces the Extra field",
  updated.text.includes("Extra updated: card 1.") &&
  anki.notes.find((n) => n.fields.Text?.startsWith("y' = "))?.fields["Back Extra"] === "New reason.",
  updated.text);

ours.templates.Cloze.Front = "{{cloze:Text}} old version";
anki.breakRender = true;
const refreshed = await call("add_anki_cards", { deck: DECK, cards: [{ text: "Fresh {{c1::card}}." }] });
anki.breakRender = false;
check("Anki: outdated note type updated in place",
  refreshed.text.startsWith('Updated the note type "Cloze (quercus-mcp)"') && /note type v\d+/.test(ours.templates.Cloze.Front),
  refreshed.text);
check("Anki: an unrendered blank is reported", /1 cards show a raw "\{\{c" marker/.test(refreshed.text), refreshed.text);

const ankiBefore = anki.requests.length;
const invalid = await call("add_anki_cards", { deck: "X", cards: [
  { text: "No deletion here." }, { text: "Open {{c1::x and never closed." }, { text: "{{c1::\\frac{1}{2}}}}" },
  { text: "Twice {{c1::a}}." }, { text: "Twice {{c1::a}}." }, { text: "Ref {{c1::String::valueOf::hint}}." },
] });
check("Anki: invalid cards rejected with reasons, nothing sent to Anki",
  invalid.isError && /No cards were added/.test(invalid.text) && invalid.text.includes("card 1: no cloze deletion") &&
  invalid.text.includes('card 2: 1 "{{cN::" but 0 "}}"') && invalid.text.includes('card 3: "{{{" or "}}}"') &&
  invalid.text.includes("card 5: same text as card 4") && invalid.text.includes('card 6: "::" inside a deletion') &&
  anki.requests.length === ankiBefore,
  invalid.text);

// ---- import-file fallback
delete anki.models["Cloze (quercus-mcp)"];
anki.failCreateModel = true;
const noModel = await call("add_anki_cards", { deck: DECK, cards: [{ text: "New {{c1::card}}.", extra: "" }] });
anki.failCreateModel = false;
const firstFile = join(ANKI_DIR, "bio130_week_3_anki.txt");
check("Anki: AnkiConnect refusing before any note is added falls back to a file",
  !noModel.isError && /Could not add the cards directly: AnkiConnect: collection is not available/.test(noModel.text) &&
  noModel.text.includes(firstFile) && existsSync(firstFile),
  noModel.text);

const codeCard = { text: 'It prints {{c1::woof}}.<pre><code class="language-java">m.speak();</code></pre>' };
const asFile = await call("add_anki_cards", { deck: DECK, cards: [...ankiCards, codeCard], delivery: "file" });
const secondFile = join(ANKI_DIR, "bio130_week_3_anki_2.txt");
const fileLines = existsSync(secondFile) ? readFileSync(secondFile, "utf8").split("\n") : [];
check("Anki: delivery=file writes a new file without overwriting; says code isn't highlighted",
  asFile.text.startsWith("Wrote an import file.") && asFile.text.includes(secondFile) && !asFile.text.includes("AnkiConnect add-on") &&
  asFile.text.includes("not colour-highlighted"),
  asFile.text);
check("Anki: file header sets separator, HTML, standard Cloze note type, deck and tags",
  fileLines.slice(0, 5).join("\n") === "#separator:pipe\n#html:true\n#notetype:Cloze\n#deck:BIO130 - Week 3\n#tags:quercus-mcp",
  fileLines.slice(0, 5).join("\n"));
check("Anki: one note per line, one separator, pipes escaped, math converted",
  fileLines.length === 12 && fileLines[11] === "" &&
  fileLines.slice(5, 11).every((l) => l.split("|").length === 2) &&
  fileLines[7] === "A {{c1::Strategy}} swaps an {{c2::algorithm}}.<br>At run time.|a &#124;&#124; b" &&
  fileLines[6] === "Already here {{c1::old}}.|Old reason." &&
  fileLines[8] === "Area {{c1::\\(\\pi r^2\\)}}, and \\[x \\lt 1\\].|",
  fileLines.join("\n"));

await new Promise((r) => ankiServer.close(r));
const down = await call("add_anki_cards", { deck: "STA101", cards: [{ text: "A 95% CI {{c1::covers::what?}} the mean 95% of the time." }] });
check("Anki: Anki not running → file plus AnkiConnect install hint",
  !down.isError && /Anki is not reachable through AnkiConnect \(nothing is listening on its port\)/.test(down.text) &&
  down.text.includes(join(ANKI_DIR, "sta101_anki.txt")) && down.text.includes("2055492159"),
  down.text);

await client.close();
quercus.close();
storage.close();
console.log(`\n${failures ? `${failures} FAILED` : "ALL PASSED"}`);
process.exit(failures ? 1 : 0);
