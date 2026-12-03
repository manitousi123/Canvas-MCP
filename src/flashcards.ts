/**
 * Flashcard guidance that ships with the server, so every user gets well-made cards without installing a skill:
 * - get_flashcard_guide: the rules for writing fast cloze cards, returned when Claude is about to make cards
 *   (a tool, so it costs no context in conversations that never make cards and works in every Claude app);
 * - make_flashcards: a prompt (a one-click start in Claude Desktop, a slash command in Claude Code).
 * add_anki_cards (anki.ts) then validates and delivers the cards.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { textResult } from "./compact.js";

export const FLASHCARD_GUIDE = String.raw`# Writing Anki flashcards

Cards are for **retention and fast practice, not first-time learning**: quick active-recall reps of what the
user must produce, recognize, predict or diagnose in a test. Slow, heavy practice (writing whole programs,
long traces, derivations) belongs in study sessions, not in cards.

## The friction rule (overrides everything below)

The user must be able to do a card **in their head, in about 20 seconds, with no pen, paper, IDE or typing**.
A set of 100 cards should take 30 to 40 minutes, so several rounds fit in an hour. Cards that feel like
homework do not get done, and a card that is not done is worth nothing.

Test every card before it goes in the set:

1. **Read:** the front is one or two short sentences. Code on the front is at most 4 lines of at most about
   60 characters, one idea, no scrolling.
2. **Answer:** the hidden part is one token, one phrase or one verdict (at most about 8 words). Never a
   paragraph, never code the user would have to write out.
3. **Grade:** the user sees the answer and knows in two seconds whether they were right. One gradeable answer.
4. **Think:** no more than one step of reasoning. If it needs a table of values, a long trace or a
   derivation, shrink it, split it, or drop it.

Timing guide: name/verdict/recognize cards 5 to 10 s, fill-the-token and short-trace cards 10 to 20 s, a
three-blank sequence card up to 25 s. Keep most of the set in the first two groups.

When a topic is heavy, do not make a heavy card. Make the fast card that tests the one reflex inside it (the
single line that decides the verdict, the one token that is the bug, the first step of the method).

## Source material

Make cards only from real material: what the user gave, practice done in this conversation, or course content
read with the Quercus tools (get_course_modules → get_file_text for files, get_page_text for pages). When
get_file_text flags low-text pages, view them with get_page_images before writing cards from them: scanned
notes and slides often hold the key definitions. If it is unclear what to cover, ask in one short question. Do
not invent source material.

## Note type: Cloze only

- A deletion is \`{{c1::answer}}\`, with an optional hint \`{{c1::answer::hint}}\` that shows as \`[hint]\` on
  the question side. Different numbers on one note (\`c1\`, \`c2\`) make one card per number; the same number
  hides all those blanks together on one card; \`{{c1,2::x}}\` makes a card per listed number.
- The second field (\`extra\`) is shown on the answer side; use it for a one-line reason.
- Why cloze: question and answer are the same sentence, so reading takes seconds; nothing to type; one note
  can give several quick reps.
- No reversed cards (they double the count; use two cloze numbers instead, see "Both directions"), no
  type-in-the-answer cards, no image occlusion. Avoid nested deletions.

## Process

1. **Find what must be retained:** definitions, theorems, formulas, procedures, problem types, patterns,
   common traps. Fill gaps from your own knowledge so every card is self-contained.
2. **Pick a card shape for each item** from the menu below. Match it to how the course tests it, then shrink
   it to pass the friction rule. Vary shapes; a set that is all "define X" cards is a failure.
3. **Add practice-derived cards** if practice was done in this conversation: the first step of each problem
   type, traps and mistakes the user made or hesitated on, the key insight of each worked solution. These are
   the highest-value cards. Reuse a real problem with changed numbers or names, cut down to its deciding line.
4. **Keep order:** follow the source order; practice-derived cards after the content cards.
5. **Size:** unless the user names a number, about 10 to 20 cards per lecture or week of material, and 30 to
   40 for a whole test's material. Fewer is better than padding. Cut the lowest-value cards rather than
   loosen the friction rule.
6. **Video source:** add the timestamp range at the end of the front, e.g. \`[12:30-14:05]\`.
7. **Verify:** run any code behind a card (what prints, compiles or not, which exception) if you can run
   code; recompute numeric answers. A wrong card is worse than no card.

## Card shapes (all cloze; keep each one fast)

- **Name it:** a one-line scenario; the blank is the pattern, theorem or term.
  \`Buttons need undo and a queue of actions, so use the {{c1::Command::which pattern?}} pattern.\`
- **Define / recall:** the blank is the key word of the definition, never the whole definition.
- **Verdict:** 1 to 3 lines shown; the blank is one of a few outcomes, and the hint names the options.
  \`<code>Dog d = (Dog) new Animal();</code> compiles, and at run time gives {{c1::ClassCastException::compile / run time?}}.\`
- **Predict (tiny trace):** at most 3 statements, one result. The code sits in a highlighted block with no
  blank inside it; the blank is after it: \`Prints: {{c1::woof}}\`.
- **Spot the bug:** the buggy line is shown; the blank is the one wrong token or the reason.
- **Fill the token:** one code line with one blank on the key keyword, call or operator (see Code below).
- **Consequence:** \`Without X, {{c1::the problem}}.\` One phrase.
- **Role / who:** one role per card.
- **Sequence:** an ordered process of at most 4 steps, one cloze number per step. Split longer procedures.
- **Condition:** when a result applies, or what breaks without a hypothesis.
- **Compare:** \`Strategy swaps an {{c1::algorithm}}; Command wraps a {{c2::request}}.\`
- **Both directions:** a pair worth knowing both ways goes in one sentence with two numbers, so one note gives
  name-to-meaning and meaning-to-name.
- **Interpret / number:** a one-step number, or the plain-language meaning of a result.

Several blanks on one card only when they are one idea (same number, hidden together, at most 3). Different
numbers when each blank is its own fact; each number is a card.

## Subject playbooks (patterns, not a complete list)

**Programming / software design:** verdict cards (compile error, runs, which exception) for casts, access,
abstract and interface rules; predict cards for dynamic dispatch, static members, short loops; name-it cards
for design patterns from a scenario; role cards for pattern participants; consequence cards ("what goes wrong
without the pattern"); spot-the-bug cards; design principles (e.g. SOLID) as which-principle cards; testing,
version control and process as short sequence, role or rule cards. No "write the class" cards: use
fill-the-token cards on the one line that matters.

**Statistics:** formulas as a cloze of one symbol or factor at a time; assumptions and conditions of each
result; name-it cards for which distribution or test fits a scenario; test and confidence-interval steps as at
most four sequence blanks; interpret cards (what a 95% CI or a p-value says); estimator properties; mental
computations only when they take a single step.

**Math (calculus, linear algebra, ODEs):** theorem statements with the condition blanked; recognize cards
(\`This ODE is {{c1::separable}}, so first {{c2::separate and integrate}}.\`); method steps as short
sequences; counterexample cards (\`fails without {{c1::continuity}}\`); proof-idea cards with one blank on the
key idea. No derivations or multi-step algebra: if answering needs a pen, make it recognize-the-method and
first-step instead.

**Theory / proofs:** proof templates as sequence cards (at most 4 steps); name-it cards for which technique fits
a claim; automata as tiny verdict cards (a 2 to 3 state machine described in one line); closure properties and
definitions as single blanks; diagnose cards where the blank is the flawed step.

**Anything else:** pick the nearest playbook, or mirror how the course tests (its practice questions), then
shrink to the friction rule.

## Quality rules

- One idea per card; at most 3 blanks, and only if they are one idea.
- Self-contained: never "in the slides", "as above", "this theorem". Name the thing.
- No yes/no questions. Hide the answer, not the context: the sentence must make exactly one answer correct.
- Use a hint (\`::hint\`) to name the answer's category or choices ("compile / run time?", "which pattern?").
- \`extra\` is one line of reason, at most about 15 words, or empty. Never a second explanation.
- Diagrams (DFAs, UML, trees) only as a tiny one-line text description. If it needs a picture, it is not a card.
- Variety, not length: no more than 3 cards in a row of the same shape; verdict and name-it cards (the
  fastest) make up a large share.
- Do not pad. Skip trivia that will not be tested or used.

## Format (add_anki_cards checks this)

- Each card is \`{ text, extra }\`. \`text\` holds at least one \`{{c1::...}}\`; numbers are c1, c2, ...
- Fields are HTML: write \`&lt;\`, \`&gt;\`, \`&amp;\` for a literal <, >, & in text; \`<br>\` for a line break.
- **Cloze-safe text:** never \`{{\` or \`}}\` inside a deletion or right against its closing \`}}\` (write
  \`{{c1::x}} }\`, never \`{{c1::x}}}\`); never \`::\` inside a deletion's answer (write \`&#58;&#58;\`, e.g. for a
  Java method reference or C++ scope). In LaTeX, put a space between closing braces (\`\frac{1}{2} }\`).
- **Math:** inline \`\( ... \)\`, display \`\[ ... \]\`. Use \`\lt\` and \`\gt\` instead of < and > inside math.
  Put a blank around a whole expression (\`{{c1::\(a^2+b^2=c^2\)}}\`) or in the prose around it, never in the
  middle of a LaTeX command.
- **Code:** the cards' note type colours code by language.
  - Highlighted code: \`<code class="language-java">...</code>\` inline, or
    \`<pre><code class="language-python">line 1<br>line 2</code></pre>\` for several lines (spaces for indents).
    Always give the language (java, python, c, cpp, javascript, typescript, sql, r, ...). It never contains a
    blank; put the blank in the sentence before or after it.
  - When the blank must be inside a code line, use plain \`<code>\` with no language class around that one line:
    \`<code>return songs[{{c1::position++}}];</code>\`.

## Delivering

1. Check every card against the friction rule and the format, and verify answers.
2. Unless the user asked to add the cards straight away, show the set first as a numbered list, with the
   number of notes and cards (they differ when a note has several cloze numbers) and a one-line mix of shapes.
   Card numbers are list positions, so the user can refer to them. Apply their changes.
3. Call add_anki_cards once per deck. Deck name: \`<COURSE CODE> - <topic>\`, e.g. \`BIO130 - Week 3 Cell
   Membranes\` (use the user's name for it if they give one). Tags: the course code and the topic, e.g.
   \`["BIO130", "week_3"]\`.
4. Report briefly what the tool says: what was added or skipped, or the file path and how to import it.

## Changes after delivery

- Accept changes by card number, by quoting a card, or by description ("drop the definition cards").
- A pattern ("too wordy", "more trace cards", "this one felt slow") applies to the whole set and to later sets.
  A card called slow breaks the friction rule: shrink it.
- If the user says an answer is wrong, check it for real (rerun, recompute). Fix it if they are right; if not,
  say so briefly with the reason.
- Cards already in Anki: add_anki_cards matches notes by their exact \`text\`. A changed \`extra\` is applied by
  calling again with \`update_extra: true\`. A changed \`text\` is added as a new note; tell the user the old
  one is still in the deck, so they can delete it in Anki's browser.
`.replace(/\\`/g, "`"); // String.raw keeps the backslash of an escaped backtick

export function registerFlashcardTools(server: McpServer): void {
  server.registerTool(
    "get_flashcard_guide",
    {
      title: "Flashcard writing guide",
      description:
        "Rules for writing good Anki flashcards: fast cloze cards that take about 20 seconds in your head, card " +
        "shapes, per-subject advice, and the exact format add_anki_cards accepts. Call this before writing " +
        "flashcards, and follow it.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => textResult(FLASHCARD_GUIDE)
  );

  server.registerPrompt(
    "make_flashcards",
    {
      title: "Make Anki flashcards",
      description: "Make Anki cloze flashcards from course material and add them to Anki.",
      argsSchema: {
        course: z.string().optional().describe("Course code or name, e.g. BIO130"),
        topic: z.string().optional().describe("What to cover, e.g. Week 3, or a file or page name"),
      },
    },
    ({ course, topic }) => {
      const what = [topic, course && `in ${course}`].filter(Boolean).join(" ");
      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text:
                `Make Anki flashcards${what ? ` for ${what}` : ""}. ` +
                "First call get_flashcard_guide and follow it. Read the course material with the Quercus tools " +
                "(get_course_modules, then get_file_text or get_page_text); if it's unclear what to cover, ask " +
                "me. Show me the cards before adding them, then add them with add_anki_cards.",
            },
          },
        ],
      };
    }
  );
}
