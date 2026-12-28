/** Markdown from the usual keys, as one change that the browser can undo. */
export interface Typed {
  /** What is replaced. */
  from: number;
  to: number;
  text: string;
  /** What is selected afterwards, from the start of `text`. */
  select: [from: number, to: number];
}

/** The selection without the spaces around it, which would break the marks. */
function core(text: string, from: number, to: number): [number, number] {
  const part = text.slice(from, to);
  const start = from + (part.length - part.trimStart().length);
  const end = to - (part.length - part.trimEnd().length);
  return start < end ? [start, end] : [from, from];
}

/** Puts marks around the words, or takes them away if they are there. */
export function marked(
  text: string,
  from: number,
  to: number,
  mark: string,
): Typed {
  const [start, end] = core(text, from, to);
  const { length } = mark;
  const words = text.slice(start, end);
  const isInside =
    words.length > 2 * length && words.startsWith(mark) && words.endsWith(mark);
  if (isInside) {
    const plain = words.slice(length, -length);
    return { from: start, to: end, text: plain, select: [0, plain.length] };
  }
  const isAround =
    text.slice(start - length, start) === mark &&
    text.slice(end, end + length) === mark &&
    // One star of two isn't italic.
    (length > 1 || text[start - 2] !== mark || text[end + 1] !== mark);
  if (isAround) {
    const select: Typed["select"] = [0, words.length];
    return { from: start - length, to: end + length, text: words, select };
  }
  const select: Typed["select"] = [length, length + words.length];
  return { from: start, to: end, text: `${mark}${words}${mark}`, select };
}

/** What a line can begin with, and only one of them. */
const BEGINNINGS = { "## ": /^#{1,6} +/, "- ": /^[-*+] +/ } as const;

/** Lets each of the selected lines begin with this, or takes it away again. */
export function begun(
  text: string,
  from: number,
  to: number,
  mark: keyof typeof BEGINNINGS,
): Typed {
  // A selection that ends where a line begins doesn't mean that line.
  const last = to > from && text[to - 1] === "\n" ? to - 1 : to;
  const start = text.lastIndexOf("\n", from - 1) + 1;
  const next = text.indexOf("\n", last);
  const end = next === -1 ? text.length : next;
  const before = text.slice(start, end);
  const lines = before.split("\n");
  if (before.trim() === "") return begunAnew(text, start, end, mark);
  const isOn = lines.every(
    (line) => line.trim() === "" || line.startsWith(mark),
  );
  const after = lines
    .map((line) => {
      if (isOn) return line.replace(BEGINNINGS[mark], "");
      if (line.trim() === "") return line;
      const plain = Object.values(BEGINNINGS).reduce(
        (rest, beginning) => rest.replace(beginning, ""),
        line,
      );
      return mark + plain;
    })
    .join("\n");
  // The cursor stays with its words. Several lines stay selected.
  const at = Math.max(0, from - start + after.length - before.length);
  const select: Typed["select"] =
    lines.length > 1 ? [0, after.length] : [at, at + last - from];
  return { from: start, to: end, text: after, select };
}

/**
 * On an empty line. Right below a paragraph a lone `-` would make a heading of
 * it, so there is an empty line in between.
 */
function begunAnew(
  text: string,
  from: number,
  to: number,
  mark: keyof typeof BEGINNINGS,
): Typed {
  const above = text.slice(0, from).split("\n").at(-2) ?? "";
  const below = text.slice(to + 1).split("\n")[0];
  const isApart = (line: string) => line.trim() === "" || line.startsWith(mark);
  const start = (isApart(above) ? "" : "\n") + mark;
  const at = start.length;
  return {
    ...{ from, to, text: start + (isApart(below) ? "" : "\n") },
    select: [at, at],
  };
}

const ADDRESS = /^(https?:\/\/|mailto:)[^\s<>]+$/i;

export const isAddress = (text: string) => ADDRESS.test(text.trim());

/** The selected words as a link. Without an address, the cursor waits for it. */
export function linked(
  text: string,
  from: number,
  to: number,
  address = "",
): Typed {
  const [start, end] = core(text, from, to);
  const words = text.slice(start, end);
  const url = address.trim().replaceAll("(", "%28").replaceAll(")", "%29");
  const link = `[${words}](${url})`;
  const at = url ? link.length : words ? words.length + 3 : 1;
  return { from: start, to: end, text: link, select: [at, at] };
}

/** `{link}` where the cursor is, with the space it needs. */
export function withLink(text: string, at: number): Typed {
  const before = text.slice(0, at);
  const isNew = before === "" || /\s$/.test(before);
  const start = isNew ? "" : at === text.length ? "\n\n" : " ";
  const end = at < text.length && !/\s/.test(text[at]) ? " " : "";
  const link = `${start}{link}${end}`;
  return { from: at, to: at, text: link, select: [link.length, link.length] };
}

/** Types it into the field. The browser's own undo takes it back. */
export function typeInto(field: HTMLTextAreaElement, typed: Typed) {
  const { from, to, text, select } = typed;
  field.focus();
  field.setSelectionRange(from, to);
  // Old, but the only way that keeps the field's undo. Every browser has it.
  if (!document.execCommand("insertText", false, text)) {
    field.setRangeText(text, from, to, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  field.setSelectionRange(from + select[0], from + select[1]);
}
