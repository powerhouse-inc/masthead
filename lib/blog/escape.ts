/** Text from outside, made safe for the place it goes to. */

/** What XML can't hold, and HTML shouldn't. */
const UNFIT =
  // oxlint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/**
 * Without control characters and halves of characters. For a text of several
 * lines, such as the Markdown of an article that is being sealed.
 */
export const cleanText = (text: string): string =>
  text
    .toWellFormed()
    // A form feed or vertical tab stands between words.
    .replace(/[\f\v]/g, " ")
    .replace(UNFIT, "");

/**
 * For what is one line, such as a title or a name: clean, and without the
 * overrides that turn around what comes after them. Isolates stay, as they end
 * where they should.
 */
export const cleanLine = (text: string): string =>
  cleanText(text)
    .replace(/[\u202D\u202E]/g, "")
    .replace(/[\t\n\r\u2028\u2029]+/g, " ");

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** For the text and the quoted attributes of HTML and XML. */
export const escape = (text: string): string =>
  cleanText(text).replace(/[&<>"']/g, (char) => ENTITIES[char]);

/** For JSON. */
export const json = (value: unknown): string =>
  JSON.stringify(value, (_key, part: unknown) =>
    typeof part === "string" ? cleanText(part) : part,
  );

/** For JSON inside a `<script>`, which `</script` or `<!--` would end. */
export const scriptJson = (value: unknown): string =>
  json(value).replace(
    /[<>&\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
