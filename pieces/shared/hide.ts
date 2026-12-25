/**
 * Keeps credentials and the post out of what a piece says. Platforms like to
 * quote what they were sent: cut short, on one line, or encoded in some way.
 */
import { isCertain, PieceError } from "./errors.js";

export interface Hidden {
  secrets: readonly string[];
  /** The post's title, text, tags and so on. */
  content: readonly string[];
}

/** Longer than any useful reason. It keeps the search quick. */
const LONGEST_REASON = 2000;
const LONGEST_MESSAGE = 400;

// --- Reading a text the way a person would ---------------------------------

const ENTITIES: Partial<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  szlig: "ß",
};

/** `uml` in `&uuml;`, as the mark that is combined with the letter. */
const MARKS: Partial<Record<string, string>> = {
  grave: "\u0300",
  acute: "\u0301",
  circ: "\u0302",
  tilde: "\u0303",
  uml: "\u0308",
  ring: "\u030a",
  caron: "\u030c",
  cedil: "\u0327",
};

const character = (code: number) =>
  code <= 0x10ffff ? String.fromCodePoint(code) : " ";

function decodeOnce(text: string): string {
  return text
    .replace(/(?:%[\da-f]{2})+/gi, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return " ";
      }
    })
    .replace(/\\{1,8}u([\da-f]{4})/gi, (_, hex: string) =>
      character(Number.parseInt(hex, 16)),
    )
    .replace(/\\{1,8}[nrtbfv]/g, " ")
    .replace(/\\{1,8}(?=["'/])/g, "")
    .replace(/&#(\d{1,7});/g, (_, code: string) => character(Number(code)))
    .replace(/&#x([\da-f]{1,6});/gi, (_, hex: string) =>
      character(Number.parseInt(hex, 16)),
    )
    .replace(
      /&([a-z])(grave|acute|circ|tilde|uml|ring|caron|cedil);/gi,
      (_, letter: string, mark: string) =>
        letter + (MARKS[mark.toLowerCase()] ?? ""),
    )
    .replace(/&([a-z]{2,5});/g, (all, name: string) => ENTITIES[name] ?? all)
    .normalize("NFC");
}

/** Undoes the encodings of addresses, JSON and HTML, also one in another. */
function decode(text: string): string {
  let decoded = text;
  for (let layer = 0; layer < 3; layer++) decoded = decodeOnce(decoded);
  return decoded;
}

const withoutTags = (text: string) => text.replace(/<[^<>]*>/g, " ");

/** On one line, and without invisible characters. */
const collapse = (text: string) =>
  text.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();

// --- The post --------------------------------------------------------------

/** So many words in a row are no coincidence. */
const RUN = 3;
/**
 * The same for our own words. They may name a host such as `www.example.com`,
 * and a post may well have a link to it.
 */
const RUN_IN_OUR_WORDS = 5;

/**
 * The words, however they are written. A character of a script that puts no
 * spaces between words counts as a word.
 */
const WORD =
  /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]|[[\p{L}\p{N}]--[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]]+/gv;

const wordsOf = (text: string): string[] =>
  text
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .toLowerCase()
    .replaceAll("ß", "ss")
    .match(WORD) ?? [];

/** Each run of so many words, with what looks like a tag read both ways. */
function runsOf(text: string, length: number): string[] {
  const decoded = decode(text);
  return [decoded, withoutTags(decoded)].flatMap((form) => {
    const words = wordsOf(form);
    return words
      .slice(0, Math.max(0, words.length - length + 1))
      .map((_, at) => words.slice(at, at + length).join(" "));
  });
}

/** Whether a text shares so many words in a row with the post. */
function quotesPost(
  text: string,
  content: readonly string[],
  length = RUN,
): boolean {
  const runs = new Set(runsOf(text, length));
  return (
    runs.size > 0 &&
    content.some((field) => runsOf(field, length).some((run) => runs.has(run)))
  );
}

/** Finds a field that is too short to have a run, such as a tag. */
function shortFields(content: readonly string[]): RegExp[] {
  return content.flatMap((field) => {
    const words: string[] = field.normalize("NFC").match(WORD) ?? [];
    const letters = words.join("").length;
    if (words.length === 0 || words.length >= RUN || letters < 2) return [];
    const pattern = words.map((word) => RegExp.escape(word));
    // Only whole words, unless the script has no spaces to go by.
    const spaced = !words.every((word) => /^\P{ASCII}$/u.test(word));
    const [before, after] = spaced
      ? ["(?<![\\p{L}\\p{N}])", "(?![\\p{L}\\p{N}])"]
      : ["", ""];
    return new RegExp(
      `${before}${pattern.join("[^\\p{L}\\p{N}]*")}${after}`,
      "giu",
    );
  });
}

// --- Credentials -----------------------------------------------------------

const NAMED_LIKE_A_SECRET = /token|secret|password/i;

/**
 * Every credential of a connection: its secret fields, by the `props` of the
 * piece's `auth`, and whatever is called a token, a secret or a password.
 */
export function secretsOf(
  props: Record<string, { type: string }>,
  auth: unknown,
): string[] {
  // A sign-in with one secret is that secret itself.
  if (typeof auth === "string") return [auth];
  const found: string[] = [];
  const search = (value: unknown, isSecret: boolean) => {
    if (typeof value === "string") {
      if (isSecret) found.push(value);
    } else if (typeof value === "object" && value !== null) {
      for (const [name, entry] of Object.entries(value)) {
        const declared =
          Object.hasOwn(props, name) && props[name].type === "SECRET_TEXT";
        search(entry, isSecret || declared || NAMED_LIKE_A_SECRET.test(name));
      }
    }
  };
  search(auth, false);
  return found;
}

/** A secret address: what of it lets others in. The host doesn't. */
function secretsInAddress(secret: string): string[] | undefined {
  const url = URL.parse(secret);
  if (url?.protocol !== "https:" && url?.protocol !== "http:") return undefined;
  const { username, password, pathname, search, searchParams } = url;
  return [
    username,
    password,
    username && password ? `${username}:${password}` : "",
    pathname.replace(/\/+$/, "") + search,
    pathname.replace(/\/+$/, ""),
    ...searchParams.values(),
    // A part such as `B4xT9kQ2`, unlike `webhooks`.
    ...pathname.split("/").filter((part) => /^(?=.*\d).{8,}$/.test(part)),
  ];
}

/** The Base64 of a text, also from the middle of a longer one. */
const base64Of = (text: string) =>
  [0, 1, 2].map((before) => {
    const bytes = Buffer.concat([Buffer.alloc(before), Buffer.from(text)]);
    return bytes
      .toString("base64")
      .slice(Math.ceil((before * 8) / 6), Math.floor((bytes.length * 8) / 6));
  });

/** So many characters of a secret in a row are no coincidence. */
const PART = 8;

/** A secret in every way in which it may be written. */
function formsOf(secret: string): string[] {
  const plain = [secret, collapse(secret), decode(secret)];
  return [
    ...plain,
    ...plain.map((form) => encodeURIComponent(form.toWellFormed())),
    ...plain.map((form) => JSON.stringify(form).slice(1, -1)),
    ...plain.flatMap(base64Of).filter((form) => form.length >= PART),
  ].filter((form) => form.length >= 2);
}

const allForms = (secrets: readonly string[]) => [
  ...new Set(
    secrets
      .map((secret) => secret.trim())
      .flatMap((secret) => secretsInAddress(secret) ?? [secret])
      .flatMap(formsOf),
  ),
];

const wholeWord = (form: string) =>
  new RegExp(
    `(?<![\\p{L}\\p{N}])${RegExp.escape(form)}(?![\\p{L}\\p{N}])`,
    "gu",
  );

/** Hides each secret, and each part of one with at least 8 characters. */
function hideSecrets(text: string, secrets: readonly string[]): string {
  const forms = allForms(secrets);
  const known = (from: number, to: number) =>
    forms.some((form) => form.includes(text.slice(from, to)));
  let left = "";
  let at = 0;
  while (at < text.length) {
    let end = at + PART;
    if (end > text.length || !known(at, end)) {
      left += text[at];
      at++;
      continue;
    }
    while (end < text.length && known(at, end + 1)) end++;
    left += "…";
    at = end;
  }
  // A shorter one is hidden as a word of its own.
  for (const form of forms) {
    if (form.length < PART) left = left.replace(wholeWord(form), "…");
  }
  return left;
}

/** Whether an address has a credential in it, whatever way it is written. */
export function hasSecret(address: string, secrets: readonly string[]) {
  const forms = allForms(secrets);
  return [address, decode(address)].some((text) =>
    forms.some((form) =>
      form.length < PART || form.startsWith("/")
        ? new RegExp(`${RegExp.escape(form)}(?![\\p{L}\\p{N}])`, "u").test(text)
        : text.includes(form),
    ),
  );
}

// --- What people get to read -----------------------------------------------

/** Someone else's words, or an empty text if they quote the post. */
function harmless(said: string, { secrets, content }: Hidden): string {
  const start = said.slice(0, LONGEST_REASON);
  if (quotesPost(start, content)) return "";
  const text = collapse(withoutTags(decode(start)));
  if (text === "") return "";
  let left = hideSecrets(/[.!?…]$/.test(text) ? text : `${text}.`, secrets);
  for (const field of shortFields(content)) left = left.replace(field, "…");
  return left.length > LONGEST_MESSAGE
    ? `${left.slice(0, LONGEST_MESSAGE)}…`
    : left;
}

const LONGEST_LABEL = 200;

/**
 * An id or a name on one short line, or an empty text if it has a credential
 * or the post in it.
 */
export function labelOf(text: string, { secrets, content }: Hidden): string {
  const label = collapse(text).slice(0, LONGEST_LABEL);
  const isHarmless =
    hideSecrets(label, secrets) === label &&
    !quotesPost(label, content) &&
    !shortFields(content).some((field) => field.test(label));
  return isHarmless ? label : "";
}

/** The time to wait, which Masthead reads from the end of a message. */
const WAIT = /\s*retry after \d+ s$/;

/**
 * An error's message, without credentials and without the post. The platform's
 * own words follow ours, unless they quote the post: losing a reason is better
 * than leaking a text.
 */
export function safeMessage(error: unknown, hidden: Hidden): string {
  const vague = isCertain(error)
    ? "The platform refused this."
    : "Something went wrong, and it isn't known what.";
  if (!(error instanceof PieceError)) {
    const { message } = (error ?? {}) as Partial<Error>;
    return (
      harmless(typeof message === "string" ? message : "", hidden) || vague
    );
  }
  const wait = WAIT.exec(error.message)?.[0] ?? "";
  const ours = error.message.slice(0, error.message.length - wait.length);
  // Our own words shouldn't quote anyone, but a mistake must not leak.
  const message = quotesPost(ours, hidden.content, RUN_IN_OUR_WORDS)
    ? vague
    : hideSecrets(ours, hidden.secrets);
  const said = harmless(error.said, hidden);
  return `${message}${said && ` It said: ${said}`}${wait}`;
}
