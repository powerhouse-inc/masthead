/**
 * The main post's link in the Markdown of a place that points to it.
 *
 * The address of a post isn't known before it is out, and people approve the
 * text before that. So it must never change what the text means: the Markdown is
 * parsed with an address that is always the same, and the real one takes its
 * place in the result. The preview and what is sent both come from here.
 */
import type { Token } from "markdown-it";
import {
  imagesIn,
  inMarkdown,
  normalized,
  parseMarkdown,
  renderTokens,
  shownAddress,
} from "./markdown.js";
import { fillLink } from "./text.js";

/** Needs no escaping anywhere, and no server has this name. */
const STAND_IN = "https://masthead-link.invalid/post";
/** The same inside another address. */
const ENCODED = encodeURIComponent(STAND_IN);

/** Where a text stands as it is typed. */
const CODE = new Set(["code_inline", "code_block", "fence"]);

function put(tokens: readonly Token[], url: string): void {
  const address = inMarkdown(url);
  const inside = encodeURIComponent(address);
  const as = (form: string) => (text: string) =>
    text.replaceAll(STAND_IN, () => form).replaceAll(ENCODED, () => inside);
  const [typed, shown, href] = [
    as(address),
    as(shownAddress(address)),
    as(normalized(address)),
  ];
  for (const token of tokens) {
    token.content = (CODE.has(token.type) ? typed : shown)(token.content);
    token.info = typed(token.info);
    token.attrs =
      token.attrs?.map(([name, value]) => [
        name,
        (name === "href" || name === "src" ? href : shown)(String(value)),
      ]) ?? null;
    put(token.children ?? [], url);
  }
}

/** `renderMarkdown` with the address wherever the text says `{link}`. */
export function renderWithLink(
  markdown: string,
  url: string,
): { html: string; text: string } {
  const env = {};
  const tokens = parseMarkdown(fillLink(markdown, STAND_IN), env);
  put(tokens, url);
  return renderTokens(tokens, env);
}

/** As the parser compares the names of references. */
const asName = (text: string) => text.toLowerCase().toUpperCase();
const MARKS = [STAND_IN, ENCODED].map(asName);
const isInName = (name: string) => MARKS.some((mark) => name.includes(mark));

/** Such as `[our blog][{link}]`. */
const FULL_REFERENCE = /\]\[[^\]]*\{link\}/;

/**
 * Where `{link}` stands so that the text would mean something else with one
 * address than with another, on a platform that reads the Markdown itself: as
 * the name of a reference or in its definition, or as the address of an image,
 * which would come from a server that nobody has named.
 */
export function misplacedLink(
  markdown: string,
): "reference" | "image" | undefined {
  if (!markdown.includes("{link}")) return undefined;
  const text = fillLink(markdown, STAND_IN);
  if (imagesIn(text).some(({ src }) => isInName(asName(src)))) return "image";
  const asked = new Set<string>();
  const definitions: Record<string, { href?: string; title?: string }> = {};
  const references = new Proxy(definitions, {
    get(target, name) {
      asked.add(String(name));
      return target[String(name)];
    },
  });
  parseMarkdown(text, { references });
  const defined = Object.entries(definitions);
  const isDefined = defined.some(([name, { href = "", title = "" }]) =>
    [name, href, title].some((part) => isInName(asName(part))),
  );
  // Without any definition, brackets are just brackets.
  const canMean = defined.length > 0 || FULL_REFERENCE.test(markdown);
  const isName = canMean && [...asked].some(isInName);
  return isDefined || isName ? "reference" : undefined;
}
