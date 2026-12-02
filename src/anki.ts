/**
 * add_anki_cards: delivers cloze cards that Claude wrote to the user's Anki.
 *
 * Claude writes the cards (following get_flashcard_guide); this tool validates and delivers them. It tries
 * AnkiConnect (the Anki add-on that listens on 127.0.0.1:8765) first, and when Anki is not running or the
 * add-on is missing, it writes a `.txt` file that Anki imports with File → Import. The file's header lines set
 * the separator, note type and deck, so the import needs no settings.
 *
 * Through AnkiConnect the cards use the tool's own note type (ankiNoteType.ts), which highlights code; the
 * user's own "Cloze" note type is never changed. Notes are matched to the deck's existing notes by their exact
 * text, so sending a set again adds only new cards (and, with update_extra, refreshes a changed Extra field).
 * After adding, the new cards are checked in Anki: card count, and no cloze marker left unrendered.
 *
 * This is the only tool in the server that writes anything, and it writes only locally: to Anki on this
 * computer (always 127.0.0.1, never a host from the tool call) or to a file. It never writes to Quercus.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { textResult } from "./compact.js";
import {
  NOTE_TYPE_CSS,
  NOTE_TYPE_FIELDS,
  NOTE_TYPE_NAME,
  NOTE_TYPE_TEMPLATES,
  VERSION_MARKER,
} from "./ankiNoteType.js";

/** Note type for the import file: every Anki has it, while the tool's own note type may not exist yet. */
const FILE_NOTE_TYPE = "Cloze";
const DEFAULT_TAG = "quercus-mcp";
const MAX_CARDS = 500;

export interface Card {
  text: string;
  extra?: string;
}

interface Note {
  /** 1-based position in the tool call, used in messages. */
  n: number;
  text: string;
  extra: string;
  /** Number of Anki cards this note makes (one per distinct cloze number). */
  cards: number;
}

const CLOZE_OPEN = /\{\{c(\d+(?:,\d+)*)::/g;
const CLOZE_BODY = /\{\{c\d+(?:,\d+)*::([\s\S]*?)\}\}/g;

/**
 * Anki's reviewer does not render the editor-only <anki-mathjax> tag, only \( \) and \[ \].
 * Converting it in the field makes math render on every device, without changing the note type.
 */
export function convertMath(s: string): string {
  return s.replace(/<anki-mathjax(\s[^>]*)?>([\s\S]*?)<\/anki-mathjax>/gi, (_, attrs: string | undefined, tex: string) =>
    /block\s*=\s*["']?true/i.test(attrs ?? "") ? `\\[${tex}\\]` : `\\(${tex}\\)`
  );
}

function normalize(s: string): string {
  return convertMath(s.trim().replace(/\r\n?|\n/g, "<br>"));
}

/** Checks each card and normalizes it (line breaks → <br>, math). Throws one error listing every problem. */
export function validateCards(cards: Card[]): Note[] {
  const problems: string[] = [];
  const notes: Note[] = [];
  const seen = new Map<string, number>();

  cards.forEach((card, i) => {
    const n = i + 1;
    const text = normalize(card.text ?? "");
    const extra = normalize(card.extra ?? "");
    const opens = [...text.matchAll(CLOZE_OPEN)];
    const closes = text.split("}}").length - 1;

    if (!text) problems.push(`card ${n}: text is empty`);
    else if (opens.length === 0) problems.push(`card ${n}: no cloze deletion like {{c1::answer}}`);
    else if (opens.length !== closes) problems.push(`card ${n}: ${opens.length} "{{cN::" but ${closes} "}}"`);
    if (/\{\{\{|\}\}\}/.test(text)) problems.push(`card ${n}: "{{{" or "}}}" breaks the cloze; add a space between the braces`);
    for (const m of text.matchAll(CLOZE_BODY)) {
      if (m[1].split("::").length > 2) {
        problems.push(`card ${n}: "::" inside a deletion's answer breaks the hint; write &#58;&#58;`);
        break;
      }
    }

    const first = seen.get(text);
    if (first !== undefined) problems.push(`card ${n}: same text as card ${first}`);
    seen.set(text, n);

    const numbers = new Set(opens.flatMap((m) => m[1].split(",")));
    notes.push({ n, text, extra, cards: numbers.size });
  });

  if (problems.length) {
    const shown = problems.slice(0, 20).join("\n- ");
    const more = problems.length > 20 ? `\n- … and ${problems.length - 20} more` : "";
    throw new Error(`No cards were added. Fix these and call again:\n- ${shown}${more}`);
  }
  return notes;
}

/** Anki tags cannot contain spaces. */
export function cleanTags(tags: string[] | undefined): string[] {
  const all = [DEFAULT_TAG, ...(tags ?? [])].map((t) => t.trim().replace(/\s+/g, "_")).filter(Boolean);
  return [...new Set(all)];
}

// ---------------------------------------------------------------- AnkiConnect

/** Anki is unreachable or refused before any note was added, so writing a file instead is safe. */
class AnkiConnectError extends Error {}

/** The host is fixed: cards go only to Anki on this computer. Only the port can be changed (for tests). */
function ankiConnectUrl(): string {
  const port = Number(process.env.QUERCUS_ANKI_CONNECT_PORT || 8765);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new AnkiConnectError(`QUERCUS_ANKI_CONNECT_PORT is not a valid port`);
  }
  return `http://127.0.0.1:${port}`;
}

async function ankiRequest<T>(action: string, params: Record<string, unknown>, timeoutMs = 10000): Promise<T> {
  const body: Record<string, unknown> = { action, version: 6, params };
  if (process.env.QUERCUS_ANKI_CONNECT_KEY) body.key = process.env.QUERCUS_ANKI_CONNECT_KEY;

  let res: Response;
  try {
    res = await fetch(ankiConnectUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof AnkiConnectError) throw err;
    const code = (err as { cause?: { code?: string } }).cause?.code;
    const why =
      code === "ECONNREFUSED"
        ? "nothing is listening on its port"
        : (err as Error).name === "TimeoutError"
          ? "it did not answer in time"
          : (err as Error).message;
    throw new AnkiConnectError(`Anki is not reachable through AnkiConnect (${why})`);
  }
  if (!res.ok) throw new AnkiConnectError(`AnkiConnect answered HTTP ${res.status}`);

  let data: { result?: T; error?: unknown };
  try {
    data = (await res.json()) as typeof data;
  } catch {
    throw new AnkiConnectError("the program on the AnkiConnect port is not AnkiConnect");
  }
  if (!data || typeof data !== "object" || !("result" in data) || !("error" in data)) {
    throw new AnkiConnectError("the program on the AnkiConnect port is not AnkiConnect");
  }
  if (data.error) throw new AnkiConnectError(`AnkiConnect: ${String(data.error)}`);
  return data.result as T;
}

/**
 * Creates the tool's note type, or updates it when it predates the current templates.
 * Returns what was done, for the report, and the note type's two field names.
 */
async function ensureNoteType(): Promise<{ action: "created" | "updated" | null; fields: [string, string] }> {
  const names = await ankiRequest<string[]>("modelNames", {});
  let action: "created" | "updated" | null = null;

  if (!names.includes(NOTE_TYPE_NAME)) {
    await ankiRequest("createModel", {
      modelName: NOTE_TYPE_NAME,
      inOrderFields: [...NOTE_TYPE_FIELDS],
      css: NOTE_TYPE_CSS,
      isCloze: true,
      cardTemplates: Object.entries(NOTE_TYPE_TEMPLATES).map(([Name, t]) => ({ Name, ...t })),
    });
    action = "created";
  } else {
    const templates = await ankiRequest<Record<string, { Front: string; Back: string }>>("modelTemplates", {
      modelName: NOTE_TYPE_NAME,
    });
    const current = Object.values(templates ?? {}).every((t) => t.Front?.includes(VERSION_MARKER));
    if (!current) {
      await ankiRequest("updateModelTemplates", { model: { name: NOTE_TYPE_NAME, templates: NOTE_TYPE_TEMPLATES } });
      await ankiRequest("updateModelStyling", { model: { name: NOTE_TYPE_NAME, css: NOTE_TYPE_CSS } });
      action = "updated";
    }
  }

  const fields = await ankiRequest<string[]>("modelFieldNames", { modelName: NOTE_TYPE_NAME });
  if (!Array.isArray(fields) || fields.length < 2) {
    throw new AnkiConnectError(`the note type "${NOTE_TYPE_NAME}" in Anki has fewer than 2 fields`);
  }
  return { action, fields: [fields[0], fields[1]] };
}

/** An Anki search for notes directly in this deck (not its subdecks). */
export function deckQuery(deck: string): string {
  const escaped = deck.replace(/([\\"*_])/g, "\\$1");
  return `"deck:${escaped}" -"deck:${escaped}::*"`;
}

interface NoteInfo {
  noteId: number;
  modelName: string;
  fields: Record<string, { value: string; order: number }>;
}

function fieldByOrder(info: NoteInfo, order: number): { name: string; value: string } | null {
  for (const [name, f] of Object.entries(info.fields ?? {})) if (f.order === order) return { name, value: f.value };
  return null;
}

interface AnkiConnectResult {
  noteType: "created" | "updated" | null;
  added: Note[];
  unchanged: number[];
  extraChanged: number[];
  extraUpdated: number[];
  failed: number[];
  verify: string;
}

async function addWithAnkiConnect(
  deck: string,
  notes: Note[],
  tags: string[],
  updateExtra: boolean
): Promise<AnkiConnectResult> {
  const version = await ankiRequest<number>("version", {}, 3000);
  if (typeof version !== "number" || version < 6) {
    throw new AnkiConnectError(`AnkiConnect version ${version} is too old (6 or later is needed)`);
  }
  const noteType = await ensureNoteType();
  await ankiRequest("createDeck", { deck });

  // Match against the deck's notes by exact text (any note type), so a set sent again is not duplicated.
  const ids = await ankiRequest<number[]>("findNotes", { query: deckQuery(deck) }, 30000);
  const infos = ids.length ? await ankiRequest<NoteInfo[]>("notesInfo", { notes: ids }, 30000) : [];
  const byText = new Map<string, NoteInfo>();
  for (const info of infos) {
    const text = fieldByOrder(info, 0);
    if (text) byText.set(text.value, info);
  }

  const toAdd: Note[] = [];
  const unchanged: number[] = [];
  const changed: { note: Note; info: NoteInfo }[] = [];
  for (const note of notes) {
    const info = byText.get(note.text);
    if (!info) toAdd.push(note);
    else if ((fieldByOrder(info, 1)?.value ?? "") === note.extra) unchanged.push(note.n);
    else changed.push({ note, info });
  }

  const added: Note[] = [];
  const failed: number[] = [];
  const addedIds: number[] = [];
  if (toAdd.length) {
    let result: (number | null)[];
    try {
      result = await ankiRequest<(number | null)[]>(
        "addNotes",
        {
          notes: toAdd.map((note) => ({
            deckName: deck,
            modelName: NOTE_TYPE_NAME,
            fields: { [noteType.fields[0]]: note.text, [noteType.fields[1]]: note.extra },
            tags,
            options: { allowDuplicate: false, duplicateScope: "deck" },
          })),
        },
        60000
      );
    } catch (err) {
      // Some notes may already be in Anki, so writing a file now could lead to duplicates on import.
      throw new Error(
        `Adding notes to deck "${deck}" failed: ${(err as Error).message}. Some notes may have been added; ` +
          "call add_anki_cards again with the same cards: notes already in the deck are skipped."
      );
    }
    toAdd.forEach((note, i) => {
      const id = Array.isArray(result) ? result[i] : null;
      if (typeof id === "number") {
        added.push(note);
        addedIds.push(id);
      } else failed.push(note.n);
    });
  }

  const extraUpdated: number[] = [];
  if (updateExtra) {
    for (const { note, info } of changed) {
      const field = fieldByOrder(info, 1);
      if (!field) continue;
      await ankiRequest("updateNoteFields", { note: { id: info.noteId, fields: { [field.name]: note.extra } } });
      extraUpdated.push(note.n);
    }
  }

  return {
    noteType: noteType.action,
    added,
    unchanged,
    extraChanged: changed.map((c) => c.note.n).filter((n) => !extraUpdated.includes(n)),
    extraUpdated,
    failed,
    verify: await verifyCards(addedIds, cardCount(added)),
  };
}

/** Checks the cards Anki made from the new notes: the count, and that every blank rendered. Never throws. */
async function verifyCards(noteIds: number[], expected: number): Promise<string> {
  if (!noteIds.length) return "";
  try {
    const cardIds = await ankiRequest<number[]>("findCards", { query: `nid:${noteIds.join(",")}` }, 30000);
    const cards = await ankiRequest<{ cardId: number; note: number; question: string; answer: string }[]>(
      "cardsInfo",
      { cards: cardIds },
      30000
    );
    const broken = cards.filter((c) => /\{\{c\d/.test(c.question) || /\{\{c\d/.test(c.answer));
    const lines = [
      cardIds.length === expected
        ? `Checked in Anki: ${cardIds.length} cards created, as expected.`
        : `Checked in Anki: ${cardIds.length} cards created, but ${expected} were expected.`,
    ];
    if (broken.length) {
      const nids = [...new Set(broken.map((c) => c.note))];
      lines.push(`${broken.length} cards show a raw "{{c" marker (a broken blank); note IDs: ${nids.join(", ")}.`);
    }
    return lines.join("\n");
  } catch (err) {
    return `Could not check the new cards in Anki (${(err as Error).message}).`;
  }
}

// ---------------------------------------------------------------- import file

export function ankiDir(): string {
  return process.env.QUERCUS_ANKI_DIR || join(homedir(), "Documents", "quercus-mcp", "anki");
}

/** "BIO130 - Week 3" → "bio130_week_3_anki". */
export function fileStem(deck: string): string {
  const slug = deck
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return `${slug || "cards"}_anki`;
}

/** Pipes are the field separator, so a raw "|" in content becomes the HTML entity, which displays the same. */
function fileField(s: string): string {
  return s.replace(/\|/g, "&#124;").replace(/^#/, "&#35;");
}

export function importFileText(deck: string, notes: Note[], tags: string[]): string {
  const header = [
    "#separator:pipe",
    "#html:true",
    `#notetype:${FILE_NOTE_TYPE}`,
    `#deck:${deck}`,
    `#tags:${tags.join(" ")}`,
  ];
  const lines = notes.map((note) => `${fileField(note.text)}|${fileField(note.extra)}`);
  return [...header, ...lines].join("\n") + "\n";
}

/** Writes a new file and never overwrites one: an existing name gets _2, _3, … */
async function writeImportFile(deck: string, content: string): Promise<string> {
  const dir = ankiDir();
  await mkdir(dir, { recursive: true });
  const stem = fileStem(deck);
  for (let i = 1; i < 1000; i++) {
    const path = join(dir, `${stem}${i === 1 ? "" : `_${i}`}.txt`);
    try {
      await writeFile(path, content, { encoding: "utf8", flag: "wx" });
      return path;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
  throw new Error(`Could not find a free file name for "${stem}.txt" in ${dir}`);
}

// ---------------------------------------------------------------- tool

function cardCount(notes: Note[]): number {
  return notes.reduce((sum, note) => sum + note.cards, 0);
}

function numbers(list: number[]): string {
  return list.length > 30 ? `${list.slice(0, 30).join(", ")}, …` : list.join(", ");
}

function connectReport(deck: string, total: number, tags: string[], r: AnkiConnectResult): string {
  const lines: string[] = [];
  if (r.noteType === "created") {
    lines.push(`Created the note type "${NOTE_TYPE_NAME}" in Anki (Cloze with code highlighting).`);
  } else if (r.noteType === "updated") {
    lines.push(`Updated the note type "${NOTE_TYPE_NAME}" to the current templates.`);
  }
  lines.push(
    `Added ${r.added.length} of ${total} notes (${cardCount(r.added)} cards) to deck "${deck}" through ` +
      `AnkiConnect. Tags: ${tags.join(" ")}.`
  );
  if (r.unchanged.length) lines.push(`Already in the deck, unchanged: card ${numbers(r.unchanged)}.`);
  if (r.extraUpdated.length) lines.push(`Already in the deck, Extra updated: card ${numbers(r.extraUpdated)}.`);
  if (r.extraChanged.length) {
    lines.push(
      `Already in the deck with a different Extra, left as is: card ${numbers(r.extraChanged)}. ` +
        "Call again with update_extra: true to update them."
    );
  }
  if (r.failed.length) lines.push(`Anki rejected: card ${numbers(r.failed)}.`);
  if (r.verify) lines.push(r.verify);
  lines.push("Card numbers are positions in this call.");
  return lines.join("\n");
}

export function registerAnkiTool(server: McpServer): void {
  server.registerTool(
    "add_anki_cards",
    {
      title: "Add Anki cloze cards",
      description:
        "Put cloze flashcards that you wrote into the user's Anki. Before writing cards, call " +
        "get_flashcard_guide and follow it. Call this once per deck. Each card is a Cloze note: `text` holds " +
        "the sentence with deletions like {{c1::answer}} or {{c1::answer::hint}} (HTML allowed: <br>, <code>, " +
        "<pre><code class=\"language-java\">, math as \\( \\)); `extra` is an optional one-line reason shown on " +
        "the back. If Anki is open with the AnkiConnect add-on, the notes are added directly (code is " +
        "highlighted) and notes already in the deck are skipped. Otherwise a .txt file is written that Anki " +
        "imports with File → Import (no settings needed); give the user its path. Cards go only to Anki on " +
        "this computer or a local file, never to Quercus.",
      inputSchema: {
        deck: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .describe('Deck name, e.g. "BIO130 - Week 3 Cell Membranes". "::" makes a subdeck, e.g. "BIO130::Week 3".'),
        cards: z
          .array(
            z.object({
              text: z.string().describe("Cloze sentence, e.g. 'An ODE y′ = f(x)g(y) is {{c1::separable}}.'"),
              extra: z.string().optional().describe("One-line reason for the back of the card. Optional."),
            })
          )
          .min(1)
          .max(MAX_CARDS),
        tags: z
          .array(z.string())
          .optional()
          .describe('Extra tags, e.g. ["BIO130", "week_3"]. "quercus-mcp" is always added.'),
        update_extra: z
          .boolean()
          .optional()
          .describe("For notes already in the deck with the same text: replace their Extra field. Default false."),
        delivery: z
          .enum(["auto", "file"])
          .optional()
          .describe('"auto" (default): AnkiConnect if available, else a file. "file": always write a file.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ deck, cards, tags, update_extra, delivery }) => {
      const notes = validateCards(cards);
      const cleanTagList = cleanTags(tags);

      let fallbackReason: string | null = null;
      if (delivery !== "file") {
        try {
          const r = await addWithAnkiConnect(deck, notes, cleanTagList, update_extra ?? false);
          return textResult(connectReport(deck, notes.length, cleanTagList, r));
        } catch (err) {
          if (!(err instanceof AnkiConnectError)) throw err;
          fallbackReason = err.message;
        }
      }

      const path = await writeImportFile(deck, importFileText(deck, notes, cleanTagList));
      const lines = [
        fallbackReason
          ? `Could not add the cards directly: ${fallbackReason}. Wrote an import file instead.`
          : "Wrote an import file.",
        `File: ${path}`,
        `Contents: ${notes.length} notes (${cardCount(notes)} cards) for deck "${deck}", tags: ` +
          `${cleanTagList.join(" ")}.`,
        "To import: in Anki, File → Import, choose this file, then Import. The file's header already sets the " +
          "Cloze note type, the deck, the pipe separator and HTML, so no settings need changing.",
      ];
      if (notes.some((note) => /class=["']?language-/.test(note.text))) {
        lines.push("Code in imported cards is not colour-highlighted; cards added through AnkiConnect are.");
      }
      if (fallbackReason) {
        lines.push(
          "To add cards directly next time: open Anki and install the AnkiConnect add-on (Tools → Add-ons → " +
            "Get Add-ons, code 2055492159), then restart Anki."
        );
      }
      return textResult(lines.join("\n"));
    }
  );
}
