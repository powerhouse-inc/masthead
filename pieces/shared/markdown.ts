/**
 * The Markdown of a post for a platform that would run some of it. The approved
 * page shows HTML and templates as the text they are, so here they are written
 * in a way that stays text. markdown-it, which makes that page, says where code
 * and addresses are; those are left as they are.
 */
import markdownit, { type Token } from "markdown-it";
import { PostRefused } from "./errors.js";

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
  /** The backticks around code in an image's alt text. */
  ticks: Range[];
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
/** The marks around each code span of an alt text that starts at `from`. */
function ticksIn(label: string, from: number): Range[] {
  const outer = found;
  const inner: Found = {
    src: label,
    code: [],
    addresses: [],
    labels: [],
    alts: [],
    ticks: [],
  };
  found = inner;
  parser.inline.parse(label, parser, {}, []);
  found = outer;
  return inner.code.flatMap(([start, end]): Range[] => {
    const marker = /^`+/.exec(label.slice(start, end))![0].length;
    return [
      [from + start, from + start + marker],
      [from + end - marker, from + end],
    ];
  });
}

for (const name of ["link", "image"]) {
  watch(name, (into, state, [start, end]) => {
    const label = start + (name === "image" ? 1 : 0);
    const closing = parser.helpers.parseLinkLabel(state as never, label);
    if (closing < 0) return;
    if (state.src[closing + 1] === "(") {
      into.addresses.push([closing + 2, end - 1]);
    }
    (name === "image" ? into.alts : into.labels).push([label + 1, closing]);
    if (name === "image") {
      const alt = state.src.slice(label + 1, closing);
      into.ticks.push(...ticksIn(alt, label + 1));
    }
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

const within = (ranges: Range[], at: number) =>
  ranges.find(([start, end]) => at >= start && at < end);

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
  const taken = [...code, ...addresses, ...labels, ...alts];
  for (const { index, raw: match } of parser.linkify.match(src) ?? []) {
    if (!/^https?:/i.test(match) || within(taken, index)) continue;
    const address = /^[^\s<>`]*/
      .exec(src.slice(index))![0]
      .replace(/[.,;:!?'")\]]+$/, "");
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
  const { src, addresses, alts, ticks } = into;
  // An alt text is plain to the platform, so its code is read as prose.
  const code = liquid
    ? into.code.filter(([start]) => !within(alts, start))
    : into.code;
  const edits: Edit[] = liquid ? addressEdits(into) : [];
  const rewritten = edits.map(({ from, to }): Range => [from, to]);
  const change = ({ from }: Unit, { to }: Unit, text: string) =>
    edits.push({ from, to, text });
  for (let at = 0; at < src.length;) {
    const tick = liquid ? within(ticks, at) : undefined;
    if (tick) {
      edits.push({ from: at, to: tick[1], text: "" });
      at = tick[1];
      continue;
    }
    const done = within(rewritten, at);
    if (done) {
      at = done[1];
      continue;
    }
    const skip = within(code, at);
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
    const address = within(addresses, unit.from);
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
        !/\s/.test(src.slice(address[0], unit.from))
      ) {
        change(unit, unit, written);
      }
      continue;
    }
    if (char === "<" && src[unit.from] !== "&") change(unit, unit, "&lt;");
    if (!liquid) continue;
    const next = at < src.length ? unitAt(src, at) : undefined;
    if (char === "{" && (next?.char === "{" || next?.char === "%")) {
      const opener = `{${next.char}`;
      // The platform takes `{%` out of an alt text, so it can't be raw there.
      const text = within(alts, unit.from)
        ? `{\u200b${next.char}`
        : raw(opener);
      change(unit, next, text);
      at = next.to;
    } else if (char === "{" && code.some(([start]) => start === at)) {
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
  const source = markdown.replace(/\r\n?/g, "\n");
  const lines = source.split("\n");
  const starts = lines.reduce<number[]>(
    (all, line) => [...all, all.at(-1)! + line.length + 1],
    [0],
  );
  const whole: View = { text: source, at: (index) => index };
  const cells = cellView(source);
  const env = {};
  const tokens = parser.parse(source, env);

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

    const isCell = index > 0 && /^t[hd]_open$/.test(tokens[index - 1].type);
    const view = isCell ? cells : whole;
    /** Where each character of the block's text is in the source. */
    const positions: number[] = [];
    let from = 0;
    while (view.at(from) < cursor) from++;
    for (const line of token.content.split("\n")) {
      const found = view.text.indexOf(line, from);
      if (found < 0) {
        throw new PostRefused(
          "Part of this text can't be sent to this platform as it is. Nothing was posted. Simplify the formatting and try again.",
        );
      }
      for (let at = 0; at <= line.length; at++) {
        positions.push(view.at(found + at));
      }
      from = found + line.length;
      cursor = from < view.text.length ? view.at(from) : source.length;
    }

    const into: Found = {
      src: token.content,
      code: [],
      addresses: [],
      labels: [],
      alts: [],
      ticks: [],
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
