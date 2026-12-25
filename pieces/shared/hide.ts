/**
 * Keeps credentials and the post out of what a piece says. Platforms like to
 * quote what they were sent: cut short, on one line, or encoded in some way.
 */
import { isCertain, PieceError } from "./errors.js";

export interface Hidden {
  secrets: readonly string[];
  /** The post's title, text, tags and so on. */
  content: readonly string[];
  /** The post's text. If it is very short, nothing is quoted at all. */
  text?: string;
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

/** Scripts that put no spaces between words. Each character counts as one. */
const UNSPACED =
  /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/v;

const WORD = new RegExp(
  `${UNSPACED.source}|[[\\p{L}\\p{N}]--${UNSPACED.source}]+`,
  "gv",
);

const wordsOf = (text: string): string[] =>
  text
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .toLowerCase()
    .replaceAll("ß", "ss")
    .match(WORD) ?? [];

/** Scripts whose words are mostly short: one alone doesn't say much. */
const LIGHT = /^[\p{sc=Latin}\p{sc=Greek}\p{sc=Cyrillic}\p{N}]+$/u;
const LONG_PAIR = 20;

/** Whether two words say as much as three others, as they do in Korean. */
const isHeavy = (one: string, two: string) =>
  !UNSPACED.test(one + two) &&
  (!LIGHT.test(one + two) || one.length + two.length >= LONG_PAIR);

/** Each run of so many words, with what looks like a tag read both ways. */
function runsOf(text: string, length: number): string[] {
  const decoded = decode(text);
  return [decoded, withoutTags(decoded)].flatMap((form) => {
    const words = wordsOf(form);
    return words.flatMap((word, at) => {
      const next = words.slice(at, at + length);
      const runs = next.length === length ? [next.join(" ")] : [];
      if (length === RUN && next.length > 1 && isHeavy(word, next[1])) {
        runs.push(`${word} ${next[1]}`);
      }
      return runs;
    });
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
    // Longer than any reason, so none can have it in full.
    if (field.length > LONGEST_REASON) return [];
    const words: string[] = field.normalize("NFC").match(WORD) ?? [];
    const letters = words.join("").length;
    if (words.length === 0 || words.length >= RUN || letters < 2) return [];
    const pattern = words.map((word) => RegExp.escape(word));
    // Only whole words, unless the script has no spaces to go by.
    const spaced = !words.every((word) => UNSPACED.test(word));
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

/** A word that people choose, unlike `B4xT9kQ2` or `qwertzuiopasdfgh`. */
const PLAIN = "[a-z]{2,12}(?:[-_][a-z]{2,12})*";
const PLAIN_WORD = new RegExp(`^${PLAIN}$`);
/** Such as `/api/v1/articles`. Links below it are no secret. */
const PLAIN_PATH = new RegExp(`^(?:/(?:v\\d{1,2}|${PLAIN}))+$`);

/** A query value with a name like this is a secret, however short it is. */
const NAMED_LIKE_A_KEY =
  /(?:key|token|secret|sig|signature|auth|password)(?:[^a-z]|$)/i;

/**
 * The host of a secret address, to call a connection by. Some services give
 * everybody a host name of their own; then its first part is left out.
 */
export function nameOfHost({ host }: URL): string {
  const [first, ...rest] = host.split(".");
  const isAddress = host.startsWith("[") || /^[\d.:]+$/.test(host);
  return isAddress || rest.length < 2 || PLAIN_WORD.test(first)
    ? host
    : rest.join(".");
}

/** So many characters of a secret in a row are no coincidence. */
const PART = 8;

/** A secret address: what of it lets others in. */
function secretsInAddress(secret: string): string[] | undefined {
  const url = URL.parse(secret);
  if (url?.protocol !== "https:" && url?.protocol !== "http:") return undefined;
  const { username, password, host, search, searchParams } = url;
  const path = url.pathname.replace(/\/+$/, "");
  const ownName = nameOfHost(url) === host ? "" : host.split(".")[0];
  return [
    username,
    username && `${username}:`,
    password,
    username && password && `${username}:${password}`,
    ownName.length >= PART ? ownName : "",
    path + search,
    path,
    ...[...searchParams].flatMap(([name, value]) =>
      value.length >= PART || NAMED_LIKE_A_KEY.test(name) ? [value] : [],
    ),
    // A part such as `B4xT9kQ2`, unlike `webhooks`.
    ...path.split("/").filter((part) => part.length >= PART && /\d/.test(part)),
  ];
}

/** The Base64 of a text, whole or from the middle of a longer one. */
function base64Of(text: string): string[] {
  const middles = [0, 1, 2].map((before) => {
    const bytes = Buffer.concat([Buffer.alloc(before), Buffer.from(text)]);
    return bytes
      .toString("base64")
      .slice(Math.ceil((before * 8) / 6), Math.floor((bytes.length * 8) / 6));
  });
  const whole = Buffer.from(text).toString("base64");
  return [
    ...middles.filter((middle) => middle.length >= PART),
    whole,
    whole.replace(/=+$/, ""),
  ].flatMap((code) => [code, code.replaceAll("+", "-").replaceAll("/", "_")]);
}

/** A secret in every way in which it may be written. */
function formsOf(secret: string): string[] {
  const plain = [secret, collapse(secret), decode(secret)];
  return [
    ...plain,
    ...plain.map((form) => encodeURIComponent(form.toWellFormed())),
    ...plain.map((form) => JSON.stringify(form).slice(1, -1)),
    ...plain.flatMap(base64Of),
  ].filter((form) => form.length >= 2);
}

/** The longest first, so that nothing of it is left beside a shorter one. */
const allForms = (secrets: readonly string[]) =>
  [
    ...new Set(
      secrets
        .map((secret) => secret.trim())
        .flatMap((secret) => secretsInAddress(secret) ?? [secret])
        .flatMap(formsOf),
    ),
  ].sort((a, b) => b.length - a.length);

/** Finds a form that isn't just a piece of a longer word. */
function wholeWord(form: string): RegExp {
  const before = /^[\p{L}\p{N}]/u.test(form) ? "(?<![\\p{L}\\p{N}])" : "";
  const after = /[\p{L}\p{N}]$/u.test(form) ? "(?![\\p{L}\\p{N}])" : "";
  return new RegExp(before + RegExp.escape(form) + after, "gu");
}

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

/** In lower case and with single slashes, as servers often read a path. */
const loose = (text: string) => text.toLowerCase().replace(/\/{2,}/g, "/");

/** Whether a form is in a text, and not only the start of a longer word. */
function contains(text: string, form: string): boolean {
  const goesOn = PLAIN_PATH.test(form) ? /^\/?[\p{L}\p{N}]/u : /^[\p{L}\p{N}]/u;
  const isPart = form.length < PART || form.startsWith("/");
  const wanted = loose(form);
  let at = text.indexOf(wanted);
  while (at !== -1) {
    const end = at + wanted.length;
    if (!isPart || !goesOn.test(text.slice(end, end + 3))) return true;
    at = text.indexOf(wanted, at + 1);
  }
  return false;
}

/** Whether an address has a credential in it, whatever way it is written. */
export function hasSecret(address: string, secrets: readonly string[]) {
  const written = loose(address);
  const decoded = loose(decode(address));
  return allForms(secrets).some(
    (form) =>
      contains(decoded, form) ||
      // `%C3%A4` after a path is a letter, which only `decoded` shows.
      (!form.startsWith("/") && contains(written, form)),
  );
}

// --- What people get to read -----------------------------------------------

/** With so few words, any of them may say it all. */
const isVeryShort = (text: string) =>
  text.trim() !== "" && wordsOf(decode(text)).length < RUN;

/** Someone else's words, or an empty text if they may quote the post. */
function harmless(said: string, hidden: Hidden): string {
  const { secrets, content, text: posted = "" } = hidden;
  const start = said.slice(0, LONGEST_REASON);
  if (isVeryShort(posted) || quotesPost(start, content)) return "";
  const text = collapse(withoutTags(decode(start)));
  if (text === "") return "";
  let left = hideSecrets(/[.!?…]$/.test(text) ? text : `${text}.`, secrets);
  for (const field of shortFields(content)) left = left.replace(field, "…");
  return left.length > LONGEST_MESSAGE
    ? `${left.slice(0, LONGEST_MESSAGE)}…`
    : left;
}

const LONGEST_LABEL = 200;
/** An id in brackets and a number of readers, which `withReaders` writes. */
const LABEL_END = /(?: \([^()]{1,80}\))?(?: · [^·]{1,40})?$/;

/** Cut to its length, but never in what stands behind the names. */
function shortLabel(label: string): string {
  if (label.length <= LONGEST_LABEL) return label;
  const [end] = LABEL_END.exec(label.slice(-LONGEST_LABEL)) ?? [""];
  const room = LONGEST_LABEL - (end ? end.length + 1 : 0);
  // Half an emoji is no character.
  const names = label.slice(0, room).replace(/[\ud800-\udbff]$/, "");
  return end ? `${names.trimEnd()}…${end}` : names;
}

/**
 * An id or a name on one short line, or an empty text if it has a credential
 * or the post in it.
 */
export function labelOf(text: string, { secrets, content }: Hidden): string {
  const label = shortLabel(collapse(text));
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
