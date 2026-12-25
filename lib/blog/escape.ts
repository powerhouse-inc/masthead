/** Text from outside, made safe for the place it goes to. */

/** What XML can't hold, and HTML shouldn't. */
const UNFIT =
  // oxlint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/** Without control characters and halves of characters. */
export const clean = (text: string): string =>
  text.toWellFormed().replace(UNFIT, "");

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** For the text and the quoted attributes of HTML and XML. */
export const escape = (text: string): string =>
  clean(text).replace(/[&<>"']/g, (char) => ENTITIES[char]);

/** For JSON. */
export const json = (value: unknown): string =>
  JSON.stringify(value, (_key, part: unknown) =>
    typeof part === "string" ? clean(part) : part,
  );

/** For JSON inside a `<script>`, which `</script` or `<!--` would end. */
export const scriptJson = (value: unknown): string =>
  json(value).replace(
    /[<>&\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
