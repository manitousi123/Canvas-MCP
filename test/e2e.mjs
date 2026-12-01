// End-to-end test: mock Quercus + mock storage host, driven through a real MCP stdio client.
// Usage: node test/e2e.mjs <projectDir> <fixturesDir>  (run via `npm test`)
import http from "node:http";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [projectDir, fixtures] = process.argv.slice(2).map((p) => resolve(p));
const sdk = (p) => import(pathToFileURL(join(projectDir, "node_modules/@modelcontextprotocol/sdk/dist/esm", p)).href);
const { Client } = await sdk("client/index.js");
const { StdioClientTransport } = await sdk("client/stdio.js");

const TOKEN = "test-token-123";
const log = { apiAuth: [], storageAuth: [], rateLimited: 0 };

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
};
let firstMetaCall = true;
quercus = await listen((req, res) => {
  const base = `http://127.0.0.1:${quercus.address().port}`;
  const url = new URL(req.url, base);
  if (url.pathname.startsWith("/api/")) log.apiAuth.push(req.headers.authorization ?? null);

  let m;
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
      modified_at: "2026-10-01T12:00:00Z", locked_for_user: !!f.locked,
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
  if (url.pathname === "/api/v1/courses/9/pages/locked-page") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ title: "Secret", url: "locked-page", body: null, locked_for_user: true, lock_explanation: "Unlocks on Dec 1." }));
  }
  res.writeHead(404).end("{}");
});

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(projectDir, "dist/index.js")],
  env: { ...process.env, QUERCUS_API_TOKEN: TOKEN, QUERCUS_BASE_URL: `http://127.0.0.1:${quercus.address().port}/api/v1` },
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
  "get_file_text and get_page_text are registered (13 tools)",
  tools.includes("get_file_text") && tools.includes("get_page_text") && tools.length === 13,
  tools.join(",")
);

const pdf = await call("get_file_text", { file_id: "1" });
console.log("\n--- PDF output ---\n" + pdf.text + "\n");
check("PDF: rate-limited request was retried", log.rateLimited === 1 && !pdf.isError, pdf.text);
check("PDF: page 1 text", /--- Page 1 ---\nWeek 3: Photosynthesis/.test(pdf.text), pdf.text);
check("PDF: page 3 text", /--- Page 3 ---\nThe Calvin cycle fixes CO2/.test(pdf.text));
check("PDF: page 2 flagged low-text", /Low-text pages .*: 2$/m.test(pdf.text));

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

await client.close();
quercus.close();
storage.close();
console.log(`\n${failures ? `${failures} FAILED` : "ALL PASSED"}`);
process.exit(failures ? 1 : 0);
