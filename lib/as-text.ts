/**
 * The Markdown of a post for a platform that would run some of it, for the
 * pieces and for what counts the text as they send it. The approved
 * page shows HTML and templates as the text they are, so here they are written
 * in a way that stays text. markdown-it, which makes that page, says where code
 * and addresses are; those are left as they are.
 */
import markdownit, { type Token } from "markdown-it";
import { cleanText } from "./blog/escape.js";

/** A post for which the rewriting can't be done. */
export class Unwritable extends Error {}

interface Options {
  /** Whether the platform runs Liquid templates, as DEV does. */
  liquid?: boolean;
}

type Range = [start: number, end: number];

/** Where the parser found, in one block's text, what isn't prose. */
interface Found {
  src: string;
  code: Range[];
  addresses: Range[];
  labels: Range[];
  alts: Range[];
}

const parser = markdownit({ html: false, linkify: true });
let found: Found | undefined;

/** Lets a rule of the parser tell what it matched. */
function watch(
  name: string,
  record: (
    into: Found,
    state: { src: string; tokens: Token[] },
    range: Range,
  ) => void,
) {
  const { ruler } = parser.inline;
  const rule = ruler.__rules__[ruler.__find__(name)].fn;
  ruler.at(name, (state, silent) => {
    const start = state.pos;
    const matched = rule(state, silent);
    // An image's label is parsed on its own, with its own positions.
    if (matched && !silent && state.src === found?.src) {
      record(found, state, [start, state.pos]);
    }
    return matched;
  });
}

watch("backticks", (into, { tokens }, range) => {
  if (tokens.at(-1)?.type === "code_inline") into.code.push(range);
});
watch("autolink", (into, _, range) => into.addresses.push(range));
for (const name of ["link", "image"]) {
  watch(name, (into, state, [start, end]) => {
    const label = start + (name === "image" ? 1 : 0);
    const closing = parser.helpers.parseLinkLabel(state as never, label);
    if (closing < 0) return;
    if (state.src[closing + 1] === "(") {
      into.addresses.push([closing + 2, end - 1]);
    }
    (name === "image" ? into.alts : into.labels).push([label + 1, closing]);
  });
}

/** A change to the source: what stands from `from` to `to` becomes `text`. */
interface Edit {
  from: number;
  to: number;
  text: string;
}

const raw = (text: string) => `{% raw %}${text}{% endraw %}`;

/** One character as it will be read, and where it is written. */
interface Unit {
  char: string;
  from: number;
  to: number;
  /** Written as it is, without `\` or `&…;`. */
  plain: boolean;
}

const ESCAPE = /^\\([!-/:-@[-`{-~])/;
const BRACE = /^&(?:#0*123|#x0*7b|lbrace|lcub);/i;

function unitAt(text: string, from: number): Unit {
  const rest = text.slice(from, from + 12);
  const brace = BRACE.exec(rest)?.[0];
  if (brace) {
    return { char: "{", from, to: from + brace.length, plain: false };
  }
  const escape = ESCAPE.exec(rest);
  if (escape) return { char: escape[1], from, to: from + 2, plain: false };
  return { char: text[from], from, to: from + 1, plain: true };
}

/**
 * Which of the ranges stands at a place, the first of them in the list. Looked
 * up once for each character, so it mustn't go through the list every time.
 */
function lookup(ranges: Range[]) {
  const at = new Map<number, Range>();
  for (let index = ranges.length - 1; index >= 0; index--) {
    const [start, end] = ranges[index];
    for (let place = start; place < end; place++) at.set(place, ranges[index]);
  }
  return (place: number) => at.get(place);
}

/** A span of three backticks or more, which DEV moves to its own line. */
function shorterSpan(src: string, [start, end]: Range): Edit[] {
  const marker = /^`+/.exec(src.slice(start, end))![0].length;
  if (marker < 3) return [];
  const inner = src.slice(start + marker, end - marker);
  const runs = new Set(inner.match(/`+/g)?.map((run) => run.length));
  // Longer than every run inside, or the platform ends the span too early.
  const length = [1, 2].find((short) => Math.max(0, ...runs) < short);
  if (length === undefined) return [];
  const text = "`".repeat(length);
  return [
    { from: start, to: start + marker, text },
    { from: end - marker, to: end, text },
  ];
}

const NUMBERED: Partial<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
};

/**
 * DEV ends a table's cell at a `|`, also one in code. As HTML the code holds
 * `&#124;`, and no sign that Markdown would read.
 */
function cellCode(span: string): string {
  const [, , inner] = /^(`+)([^]*)\1$/.exec(span)!;
  const code = /^ [^]*[^ ][^]* $/.test(inner) ? inner.slice(1, -1) : inner;
  const written = code
    .replace(/[&<>]/g, (sign) => NUMBERED[sign]!)
    .replace(/[|*_~`[\]\\]/g, (sign) => `&#${sign.charCodeAt(0)};`)
    .replace(/\{[{%]/g, raw);
  return `<code>${written}</code>`;
}

/**
 * Plain addresses that need other writing: one with a template in it goes into
 * backticks, as raw tags would break it apart; one before a `<` is bracketed,
 * so that the `&lt;` isn't read as part of it.
 */
function addressEdits({ src, code, addresses, labels, alts }: Found) {
  const edits: Edit[] = [];
  for (const [from, to] of addresses) {
    // An address in `<…>` of its own is its own text, unlike a link's.
    if (src[from] !== "<" || src[from - 1] === "(") continue;
    const address = src.slice(from + 1, to - 1);
    if (/\{[{%]/.test(address) && !address.includes("`")) {
      edits.push({ from, to, text: `\`${address}\`` });
    }
  }
  const taken = lookup([...code, ...addresses, ...labels, ...alts]);
  for (const { index, raw: match } of parser.linkify.match(src) ?? []) {
    if (!/^https?:/i.test(match) || taken(index)) continue;
    const address = /^[^\s<>`]*/
      .exec(src.slice(index))![0]
      // It starts only where a run of them does, or a long one is slow.
      .replace(/(?<![.,;:!?'")\]])[.,;:!?'")\]]+$/, "");
    const to = index + address.length;
    if (/\{[{%]/.test(address)) {
      edits.push({ from: index, to, text: `\`${address}\`` });
    } else if (src[to] === "<") {
      edits.push({ from: index, to, text: `<${address}>` });
    }
  }
  return edits;
}

/** What DEV drops from a link's target, written as an address may. */
const IN_ADDRESS: Partial<Record<string, string>> = {
  "<": "%3C",
  ">": "%3E",
  "\\": "%5C",
};

/** The changes to one block's text, in its own positions. */
function proseEdits(into: Found, liquid: boolean, isCell: boolean) {
  const { src, addresses, alts } = into;
  const inAlt = lookup(alts);
  // An alt text is plain to the platform, so its code is read as prose.
  const code = liquid
    ? into.code.filter(([start]) => !inAlt(start))
    : into.code;
  const inCode = lookup(code);
  const inAddress = lookup(addresses);
  const codeStarts = new Set(code.map(([start]) => start));
  /** Where the first white space from each address on stands. */
  const spaces = new Map<Range, number>();
  const firstSpace = (address: Range) => {
    let found = spaces.get(address);
    if (found === undefined) {
      const after = /\s/g;
      after.lastIndex = address[0];
      spaces.set(address, (found = after.exec(src)?.index ?? src.length));
    }
    return found;
  };
  const edits: Edit[] = liquid ? addressEdits(into) : [];
  const rewritten = edits.map(({ from, to }): Range => [from, to]);
  const change = ({ from }: Unit, { to }: Unit, text: string) =>
    edits.push({ from, to, text });
  const inRewritten = lookup(rewritten);
  for (let at = 0; at < src.length;) {
    const done = inRewritten(at);
    if (done) {
      at = done[1];
      continue;
    }
    const skip = inCode(at);
    if (skip) {
      // In a cell, a `|` in code was written `\|`.
      if (liquid && isCell && src.slice(...skip).includes("|")) {
        const text = cellCode(src.slice(...skip));
        edits.push({ from: skip[0], to: skip[1], text });
      } else if (liquid) {
        edits.push(...shorterSpan(src, skip));
      }
      at = skip[1];
      continue;
    }
    const unit = unitAt(src, at);
    at = unit.to;
    const { char } = unit;
    const address = inAddress(unit.from);
    if (address) {
      if (!liquid) continue;
      // Braces that would start a template are written encoded.
      const isTemplate = (sign = "") => sign === "{" || sign === "%";
      if (char === "{" && [src[unit.from - 1], src[unit.to]].some(isTemplate)) {
        change(unit, unit, "%7B");
      }
      // A target without `<…>` around it, up to a title after it.
      const isTarget = src[address[0]] !== "<";
      const written = IN_ADDRESS[char];
      if (
        written &&
        unit.plain &&
        isTarget &&
        firstSpace(address) >= unit.from
      ) {
        change(unit, unit, written);
      }
      continue;
    }
    // DEV escapes an alt text itself, and would show the marks of code.
    const isAlt = liquid && inAlt(unit.from) !== undefined;
    if (isAlt && char === "`") {
      change(unit, unit, "");
      continue;
    }
    if (char === "<" && src[unit.from] !== "&" && !isAlt) {
      change(unit, unit, "&lt;");
    }
    if (!liquid) continue;
    const next = at < src.length ? unitAt(src, at) : undefined;
    if (char === "{" && (next?.char === "{" || next?.char === "%")) {
      const opener = `{${next.char}`;
      // The platform takes `{%` out of an alt text, so it can't be raw there.
      const text = inAlt(unit.from) ? `{\u200b${next.char}` : raw(opener);
      change(unit, next, text);
      at = next.to;
    } else if (char === "{" && codeStarts.has(at)) {
      // The platform wraps code in `{% raw %}`, which must not follow a `{`.
      change(unit, unit, raw("{"));
    } else if (char === "`") {
      // A backtick of its own would pair with one of a real code span.
      change(unit, unit, "&#96;");
    } else if (char === "~" && unit.plain && src.startsWith("~~", at)) {
      change(unit, { ...unit, to: at + 2 }, "&#126;&#126;&#126;");
      at += 2;
    }
  }
  return edits;
}

/** A text, and for each of its characters where that is in the source. */
interface View {
  text: string;
  at: (index: number) => number;
}

/** A table's cells are read with `\|` as `|`. */
function cellView(source: string): View {
  const at: number[] = [];
  let text = "";
  for (let index = 0; index < source.length; index++) {
    if (source.startsWith("\\|", index)) index++;
    at.push(index);
    text += source[index];
  }
  return { text, at: (index) => at[index] };
}

const lengthOfRun = (text: string, char: string) =>
  Math.max(
    0,
    ...text.split(new RegExp(`[^${char}]+`)).map((run) => run.length),
  );

/** A list's marker stands only on its first line. */
const continued = (prefix: string) =>
  prefix.replace(/[-+*]|\d{1,9}[.)]/g, (marker) => " ".repeat(marker.length));

/** DEV makes a fence of a line that is just this, even within code. */
const guarded = (line: string) => line.replace(/^(<\/?code>)$/, "$1 ");

/**
 * The lines of a code block, fenced so that the platform sees where it starts
 * and ends: it protects only code between two fences of the same length.
 */
function fenced(lines: string[], { type, markup, content }: Token): string[] {
  const [first] = lines;
  const code = content.replace(/\n$/, "").split("\n");
  if (type === "code_block") {
    const indented = first.slice(0, first.length - code[0].length);
    const prefix = indented.replace(/(?: {4}|\t)$/, "");
    const marker = "`".repeat(Math.max(3, lengthOfRun(content, "`") + 1));
    const next = continued(prefix);
    return [
      prefix + marker,
      ...code.map((line) => guarded(line ? next + line : next.trimEnd())),
      next + marker,
    ];
  }
  // Backticks whatever it was: the platform breaks a post with `~~~`.
  const marker = "`".repeat(
    Math.max(markup.length, lengthOfRun(content, "`") + 1),
  );
  const prefix = first.slice(0, first.indexOf(markup));
  // The language's name; the other signs would break the platform's steps.
  const [info] = first
    .slice(prefix.length + markup.length)
    .replace(/[`{<]/g, "")
    .trim()
    .split(/\s/);
  const last = lines.length > 1 ? lines.at(-1)! : "";
  const [char] = markup;
  const closing = new RegExp(`^([>\\s]*)${char}{${markup.length},}\\s*$`);
  const closed = closing.exec(last);
  return [
    prefix + marker + info,
    ...lines.slice(1, closed ? -1 : undefined).map(guarded),
    (closed ? closed[1] : continued(prefix)) + marker,
  ];
}

/**
 * Rewrites a post's Markdown so that `<` outside code, and with `liquid` also
 * the start of a template, is shown as written. Refuses a post for which that
 * can't be done.
 */
export function asText(markdown: string, { liquid = false }: Options = {}) {
  // Cleaned as `renderMarkdown` does, so that both read the same lines.
  const source = cleanText(markdown).replace(/\r\n?/g, "\n");
  const lines = source.split("\n");
  const starts = [0];
  for (const line of lines) starts.push(starts.at(-1)! + line.length + 1);
  const whole: View = { text: source, at: (index) => index };
  const cells = cellView(source);
  const env = {};
  // The blocks only: each one's text is read below, where it needs it.
  const blocks: Token[] = [];
  parser.block.parse(source, parser, env, blocks as never);
  // As a full parse does: they stand for no part of the page.
  const tokens = blocks.filter(({ type }) => type !== "reference_definition");

  const edits: Edit[] = [];
  /** Lines that belong to a block; others define a link's address. */
  const used = new Set<number>();
  let cursor = 0;
  for (const [index, token] of tokens.entries()) {
    const [first, end] = token.map ?? [0, 0];
    if (token.nesting === 0 || token.type === "table_open") {
      for (let line = first; line < end; line++) used.add(line);
    }
    cursor = Math.max(cursor, starts[first]);
    if (liquid && (token.type === "fence" || token.type === "code_block")) {
      let last = end;
      while (last > first + 1 && lines[last - 1].trim() === "") last--;
      edits.push({
        from: starts[first],
        to: starts[last] - 1,
        text: fenced(lines.slice(first, last), token).join("\n"),
      });
    }
    if (token.type !== "inline") continue;
    // Without templates, only a `<` is ever rewritten.
    if (!liquid && !token.content.includes("<")) continue;

    const isCell = index > 0 && /^t[hd]_open$/.test(tokens[index - 1].type);
    const view = isCell ? cells : whole;
    /** Where each character of the block's text is in the source. */
    const positions: number[] = [];
    // The first place of the view that stands at the cursor or after it.
    let from = 0;
    for (let high = view.text.length; from < high;) {
      const middle = (from + high) >> 1;
      if (view.at(middle) < cursor) from = middle + 1;
      else high = middle;
    }
    for (const line of token.content.split("\n")) {
      // Of a tab, the parser can leave spaces at the start of a line, which
      // the source doesn't have. A later line may have them.
      const rest = line.trimStart();
      let found = view.text.indexOf(rest, from);
      // Looked for only as far as that line goes, as the text may be long.
      const end = view.text.indexOf("\n", found);
      const upTo = view.text.slice(from, end < 0 ? view.text.length : end);
      const exact = found < 0 ? -1 : upTo.indexOf(line);
      let added = line.length - rest.length;
      if (exact >= 0) {
        found = from + exact;
        added = 0;
      }
      if (found < 0) {
        throw new Unwritable(
          "Part of this text can't be sent to this platform as it is. Nothing was posted. Simplify the formatting and try again.",
        );
      }
      for (let at = 0; at <= line.length; at++) {
        positions.push(view.at(found + Math.max(0, at - added)));
      }
      from = found + line.length - added;
      cursor = from < view.text.length ? view.at(from) : source.length;
    }

    const into: Found = {
      src: token.content,
      code: [],
      addresses: [],
      labels: [],
      alts: [],
    };
    found = into;
    parser.inline.parse(token.content, parser, env, []);
    found = undefined;
    for (const { from, to, text } of proseEdits(into, liquid, isCell)) {
      edits.push({ from: positions[from], to: positions[to - 1] + 1, text });
    }
  }

  if (liquid) {
    for (const [index, line] of lines.entries()) {
      if (used.has(index)) continue;
      for (const { index: at } of line.matchAll(/\{/g)) {
        const from = starts[index] + at;
        edits.push({ from, to: from + 1, text: "%7B" });
      }
    }
  }

  let result = "";
  let done = 0;
  for (const { from, to, text } of edits.sort((a, b) => a.from - b.from)) {
    result += source.slice(done, from) + text;
    done = to;
  }
  return result + source.slice(done);
}
