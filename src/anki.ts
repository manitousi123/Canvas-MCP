/**
 * add_anki_cards: delivers cloze cards that Claude wrote to the user's Anki.
 *
 * Claude writes the cards; this tool only validates and delivers them. It tries AnkiConnect (the Anki add-on
 * that listens on 127.0.0.1:8765) first, and when Anki is not running or the add-on is missing, it writes a
 * `.txt` file that Anki imports with File → Import. The file's header lines set the separator, note type and
 * deck, so the import needs no settings.
 *
 * This is the only tool in the server that writes anything, and it writes only locally: to Anki on this
 * computer (always 127.0.0.1, never a host from the tool call) or to a file. It never writes to Quercus.
 *
 * Card format (matches the anki-flashcards skill): Cloze note type, fields Text and Extra, HTML allowed.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { textResult } from "./compact.js";

const NOTE_TYPE = "Cloze";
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

/** Checks each card and normalizes line breaks to <br>. Throws one error listing every problem. */
export function validateCards(cards: Card[]): Note[] {
  const problems: string[] = [];
  const notes: Note[] = [];
  const seen = new Map<string, number>();

  cards.forEach((card, i) => {
    const n = i + 1;
    const text = toOneLine(card.text ?? "");
    const extra = toOneLine(card.extra ?? "");
    const opens = [...text.matchAll(CLOZE_OPEN)];
    const closes = text.split("}}").length - 1;

    if (!text) problems.push(`card ${n}: text is empty`);
    else if (opens.length === 0) problems.push(`card ${n}: no cloze deletion like {{c1::answer}}`);
    else if (opens.length !== closes) problems.push(`card ${n}: ${opens.length} "{{cN::" but ${closes} "}}"`);
    if (/\{\{\{|\}\}\}/.test(text)) problems.push(`card ${n}: "{{{" or "}}}" breaks the cloze; add a space between the braces`);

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

function toOneLine(s: string): string {
  return s.trim().replace(/\r\n?|\n/g, "<br>");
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

async function ankiRequest<T>(action: string, params: Record<string, unknown>, timeoutMs: number): Promise<T> {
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

interface AnkiConnectResult {
  added: number[];
  duplicates: number[];
  failed: number[];
}

async function addWithAnkiConnect(deck: string, notes: Note[], tags: string[]): Promise<AnkiConnectResult> {
  const version = await ankiRequest<number>("version", {}, 3000);
  if (typeof version !== "number" || version < 6) {
    throw new AnkiConnectError(`AnkiConnect version ${version} is too old (6 or later is needed)`);
  }
  const fields = await ankiRequest<string[]>("modelFieldNames", { modelName: NOTE_TYPE }, 10000);
  if (!Array.isArray(fields) || !fields.includes("Text") || !fields.includes("Extra")) {
    throw new AnkiConnectError(`Anki has no "${NOTE_TYPE}" note type with fields Text and Extra`);
  }

  const ankiNotes = notes.map((note) => ({
    deckName: deck,
    modelName: NOTE_TYPE,
    fields: { Text: note.text, Extra: note.extra },
    tags,
    options: { allowDuplicate: false, duplicateScope: "deck" },
  }));

  await ankiRequest("createDeck", { deck }, 10000);
  const canAdd = await ankiRequest<boolean[]>("canAddNotes", { notes: ankiNotes }, 30000);
  if (!Array.isArray(canAdd) || canAdd.length !== notes.length) {
    throw new AnkiConnectError("AnkiConnect gave an unexpected answer to canAddNotes");
  }

  const toAdd = notes.filter((_, i) => canAdd[i]);
  const duplicates = notes.filter((_, i) => !canAdd[i]).map((note) => note.n);
  if (toAdd.length === 0) return { added: [], duplicates, failed: [] };

  let ids: (number | null)[];
  try {
    ids = await ankiRequest<(number | null)[]>(
      "addNotes",
      { notes: ankiNotes.filter((_, i) => canAdd[i]) },
      60000
    );
  } catch (err) {
    // Some notes may already be in Anki, so writing a file now could lead to duplicates on import.
    throw new Error(
      `Adding notes to deck "${deck}" failed: ${(err as Error).message}. Some notes may have been added; ` +
        "check the deck in Anki before trying again."
    );
  }
  const added: number[] = [];
  const failed: number[] = [];
  toAdd.forEach((note, i) => (Array.isArray(ids) && typeof ids[i] === "number" ? added : failed).push(note.n));
  return { added, duplicates, failed };
}

// ---------------------------------------------------------------- import file

export function ankiDir(): string {
  return process.env.QUERCUS_ANKI_DIR || join(homedir(), "Documents", "quercus-mcp", "anki");
}

/** "MAT244 - Week 7" → "mat244_week_7_anki". */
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
    `#notetype:${NOTE_TYPE}`,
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

export function registerAnkiTool(server: McpServer): void {
  server.registerTool(
    "add_anki_cards",
    {
      title: "Add Anki cloze cards",
      description:
        "Put cloze flashcards that you wrote into the user's Anki. Write the cards yourself first (follow the " +
        "user's flashcard instructions or skill if they have one), then call this once per deck. Each card is a " +
        "Cloze note: `text` holds the sentence with deletions like {{c1::answer}} or {{c1::answer::hint}} (HTML " +
        "allowed, e.g. <br>, <code>, <anki-mathjax>); `extra` is an optional one-line reason shown on the back. " +
        "If Anki is open with the AnkiConnect add-on, the notes are added directly and duplicates in the deck " +
        "are skipped. Otherwise a .txt file is written that Anki imports with File → Import (no settings " +
        "needed); give the user its path. Cards go only to Anki on this computer or a local file, never to " +
        "Quercus.",
      inputSchema: {
        deck: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .describe('Deck name, e.g. "MAT244 - Week 7". Use "::" for a subdeck, e.g. "MAT244::Week 7".'),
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
          .describe('Extra tags, e.g. ["MAT244", "week7"]. "quercus-mcp" is always added.'),
        delivery: z
          .enum(["auto", "file"])
          .optional()
          .describe('"auto" (default): AnkiConnect if available, else a file. "file": always write a file.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ deck, cards, tags, delivery }) => {
      const notes = validateCards(cards);
      const cleanTagList = cleanTags(tags);
      const summary = `${notes.length} notes (${cardCount(notes)} cards)`;

      let fallbackReason: string | null = null;
      if (delivery !== "file") {
        try {
          const r = await addWithAnkiConnect(deck, notes, cleanTagList);
          const addedNotes = notes.filter((note) => r.added.includes(note.n));
          const lines = [
            `Added ${addedNotes.length} of ${notes.length} notes to deck "${deck}" in Anki through AnkiConnect ` +
              `(${cardCount(addedNotes)} cards). Tags: ${cleanTagList.join(" ")}.`,
          ];
          if (r.duplicates.length) {
            lines.push(`Skipped as duplicates already in the deck (or empty): card ${numbers(r.duplicates)}.`);
          }
          if (r.failed.length) lines.push(`Anki rejected: card ${numbers(r.failed)}.`);
          lines.push("Card numbers are positions in this call.");
          return textResult(lines.join("\n"));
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
        `Contents: ${summary} for deck "${deck}", tags: ${cleanTagList.join(" ")}.`,
        "To import: in Anki, File → Import, choose this file, then Import. The file's header already sets the " +
          "Cloze note type, the deck, the pipe separator and HTML, so no settings need changing.",
      ];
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
