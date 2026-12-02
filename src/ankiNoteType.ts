/**
 * The Anki note type that add_anki_cards creates and uses: a Cloze note type with code highlighting.
 *
 * It is a separate note type, so the user's own "Cloze" note type and the notes that use it are never changed.
 * Highlighting runs when a card is shown and only wraps text in <span>s; the stored fields never change.
 * It colours <code class="language-…"> elements, skips any element that holds a cloze blank (so a blank can
 * never be split), and leaves plain <code> alone. No external library, so it works offline and on mobile.
 *
 * Anki treats "{{" in a template as a field reference, so the script and CSS below must never contain "{{".
 * Bump NOTE_TYPE_VERSION when the templates or CSS change; the tool then updates the note type in place.
 */

export const NOTE_TYPE_NAME = "Cloze (quercus-mcp)";
export const NOTE_TYPE_VERSION = 1;
export const NOTE_TYPE_FIELDS = ["Text", "Back Extra"] as const;

/** Written into the templates so the tool can tell which version a user's note type has. */
export const VERSION_MARKER = `<!-- quercus-mcp note type v${NOTE_TYPE_VERSION} -->`;

const HIGHLIGHT_SCRIPT = String.raw`<script>
/* quercus-mcp: code highlighting at display time. */
(function () {
  var C_KW = "auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while NULL true false bool";
  var LANGS = {
    java: { kw: "abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new package private protected public record return short static super switch synchronized this throw throws transient try var void volatile while yield true false null", line: "//", block: true, at: true, types: true },
    python: { kw: "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self", line: "#", at: true, types: true },
    c: { kw: C_KW, line: "//", block: true, types: false },
    cpp: { kw: C_KW + " class namespace template typename public private protected virtual override new delete this using nullptr try catch throw operator friend std", line: "//", block: true, types: true },
    javascript: { kw: "async await break case catch class const continue default delete do else export extends false finally for function if import in instanceof let new null return super switch this throw true try typeof undefined var void while yield of", line: "//", block: true, types: true, tick: true },
    typescript: { kw: "async await break case catch class const continue default delete do else export extends false finally for function if import in instanceof let new null return super switch this throw true try typeof undefined var void while yield of interface type implements private public protected readonly enum string number boolean any unknown never", line: "//", block: true, types: true, tick: true },
    sql: { kw: "select from where and or not insert into values update set delete create table drop alter join inner left right outer full on as group by order having limit distinct union all null is in exists between like count sum avg min max primary key foreign references", line: "--", block: true, ci: true },
    r: { kw: "if else repeat while function for in next break TRUE FALSE NULL Inf NaN NA return library", line: "#" }
  };
  var ALIAS = { py: "python", js: "javascript", ts: "typescript", "c++": "cpp", h: "c" };

  function esc(s) { return s.replace(/[.*+?^$()|[\]\\\/-]/g, "\\$&"); }

  function tokenizer(lang) {
    var parts = [];
    var comments = [];
    if (lang.line) comments.push(esc(lang.line) + "[^\\n]*");
    if (lang.block) comments.push("\\/\\*[\\s\\S]*?\\*\\/");
    parts.push(comments.length ? "(" + comments.join("|") + ")" : "(\\b\\B)");
    var strings = "\"(?:\\\\.|[^\"\\\\])*\"|'(?:\\\\.|[^'\\\\])*'";
    if (lang.tick) strings += "|\\x60(?:\\\\.|[^\\x60\\\\])*\\x60";
    parts.push("(" + strings + ")");
    parts.push(lang.at ? "(@[A-Za-z_]\\w*)" : "(\\b\\B)");
    parts.push("(\\b\\d[\\d_]*(?:\\.\\d+)?[fFdDlL]?\\b)");
    parts.push("([A-Za-z_$][\\w$]*)");
    return new RegExp(parts.join("|"), "g");
  }

  function kind(m, s, end, lang, kw) {
    if (m[1]) return "cm";
    if (m[2]) return "st";
    if (m[3]) return "an";
    if (m[4]) return "nu";
    if (kw[lang.ci ? m[5].toLowerCase() : m[5]]) return "kw";
    if (lang.types && /^[A-Z]/.test(m[5])) return "ty";
    if (/^\s*\(/.test(s.slice(end))) return "fn";
    return null;
  }

  function highlight(el, lang) {
    if (el.getAttribute("data-qm") || el.querySelector(".cloze")) return;
    el.setAttribute("data-qm", "1");
    var kw = {};
    lang.kw.split(" ").forEach(function (w) { kw[lang.ci ? w.toLowerCase() : w] = true; });
    var re = tokenizer(lang);
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), texts = [], t;
    while ((t = walker.nextNode())) texts.push(t);
    texts.forEach(function (node) {
      var s = node.nodeValue, frag = document.createDocumentFragment(), last = 0, m;
      re.lastIndex = 0;
      while ((m = re.exec(s))) {
        if (m[0] === "") { re.lastIndex++; continue; }
        var k = kind(m, s, re.lastIndex, lang, kw);
        if (!k) continue;
        if (m.index > last) frag.appendChild(document.createTextNode(s.slice(last, m.index)));
        var span = document.createElement("span");
        span.className = "qm-" + k;
        span.textContent = m[0];
        frag.appendChild(span);
        last = re.lastIndex;
      }
      if (last === 0) return;
      if (last < s.length) frag.appendChild(document.createTextNode(s.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
  }

  var els = document.querySelectorAll("code[class*='language-']");
  for (var i = 0; i < els.length; i++) {
    var match = /(?:^|\s)language-([\w+#-]+)/.exec(els[i].className);
    if (!match) continue;
    var name = match[1].toLowerCase();
    var lang = LANGS[ALIAS[name] || name];
    if (lang) highlight(els[i], lang);
  }
})();
</script>`;

export const NOTE_TYPE_CSS = `/* quercus-mcp note type v${NOTE_TYPE_VERSION} */
.card {
  font-family: arial;
  font-size: 20px;
  line-height: 1.5;
  text-align: center;
  color: black;
  background-color: white;
}
.cloze { font-weight: bold; color: blue; }
.nightMode .cloze { color: lightblue; }

code { font-family: Menlo, Consolas, "Courier New", monospace; font-size: 0.88em; }
:not(pre) > code { background: #f2f4f7; padding: 1px 5px; border-radius: 4px; }
pre { display: table; text-align: left; max-width: 100%; overflow-x: auto; margin: 10px auto; }
pre > code { display: block; background: #f6f8fa; border: 1px solid #d8dee4; padding: 10px 14px; border-radius: 6px; line-height: 1.45; }
.qm-kw { color: #cf222e; font-weight: 600; }
.qm-ty { color: #953800; }
.qm-fn { color: #8250df; }
.qm-st { color: #0a3069; }
.qm-nu { color: #0550ae; }
.qm-cm { color: #6e7781; font-style: italic; }
.qm-an { color: #116329; }
.nightMode :not(pre) > code { background: #2d333b; color: #e6edf3; }
.nightMode pre > code { background: #161b22; border-color: #30363d; color: #e6edf3; }
.nightMode .qm-kw { color: #ff7b72; }
.nightMode .qm-ty { color: #ffa657; }
.nightMode .qm-fn { color: #d2a8ff; }
.nightMode .qm-st { color: #a5d6ff; }
.nightMode .qm-nu { color: #79c0ff; }
.nightMode .qm-cm { color: #8b949e; }
.nightMode .qm-an { color: #7ee787; }
`;

export const NOTE_TYPE_TEMPLATES = {
  Cloze: {
    Front: `{{cloze:Text}}\n${VERSION_MARKER}\n${HIGHLIGHT_SCRIPT}`,
    Back: `{{cloze:Text}}<br>\n{{Back Extra}}\n${VERSION_MARKER}\n${HIGHLIGHT_SCRIPT}`,
  },
};
