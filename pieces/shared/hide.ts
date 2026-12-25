/**
 * Keeps credentials and the post's text out of error messages. Platforms like
 * to quote what they were sent, sometimes cut short, so parts are found too.
 */

export interface Hidden {
  secrets: readonly string[];
  /** The post's title, text and so on. */
  content: readonly string[];
}

const MAX_LENGTH = 400;

/** So many characters in a row are no coincidence. */
const PART_OF_SECRET = 8;
const PART_OF_CONTENT = 12;
/** Shorter values, such as "a", would only garble the message. */
const SHORTEST = 3;

/** The time to wait, which Masthead reads from the end of a message. */
const WAIT = /\s*retry after \d+ s$/;

/** A secret address keeps its host, which says where something went wrong. */
function withoutOrigin(secret: string): string {
  const url = URL.parse(secret);
  return url?.protocol === "https:" || url?.protocol === "http:"
    ? url.href.slice(url.origin.length)
    : secret;
}

/** Hides each run of at least `shortest` characters that a value has too. */
function hideParts(text: string, values: readonly string[], shortest: number) {
  const known = (from: number, to: number) =>
    values.some((value) => value.includes(text.slice(from, to)));
  let left = "";
  let at = 0;
  while (at < text.length) {
    let end = at + shortest;
    if (end > text.length || !known(at, end)) {
      left += text[at];
      at++;
      continue;
    }
    while (end < text.length && known(at, end + 1)) end++;
    left += "…";
    at = end;
  }
  return left;
}

function hideAll(text: string, values: readonly string[], shortest: number) {
  const forms = values
    .map((value) => value.trim())
    .filter((value) => value.length >= SHORTEST)
    .flatMap((value) => [value, JSON.stringify(value).slice(1, -1)]);
  let left = hideParts(text, forms, shortest);
  // A value too short to have parts is hidden as a word of its own.
  for (const form of forms) {
    if (form.length >= shortest) continue;
    left = left.replace(
      new RegExp(
        `(?<![\\p{L}\\p{N}])${RegExp.escape(form)}(?![\\p{L}\\p{N}])`,
        "gu",
      ),
      "…",
    );
  }
  return left;
}

/** The message without secrets and content, and short enough to read. */
export function hide(message: string, { secrets, content }: Hidden): string {
  const wait = WAIT.exec(message)?.[0] ?? "";
  // Several times the final length is plenty, and keeps the search quick.
  const said = message.slice(0, message.length - wait.length).slice(0, 2000);
  const paths = secrets.map(withoutOrigin);
  const encoded = paths.map((path) => encodeURIComponent(path.toWellFormed()));
  const open = hideAll(
    hideAll(said, [...paths, ...encoded], PART_OF_SECRET),
    content,
    PART_OF_CONTENT,
  );
  const cut = open.length > MAX_LENGTH ? `${open.slice(0, MAX_LENGTH)}…` : open;
  return cut + wait;
}
