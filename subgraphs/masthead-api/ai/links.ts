/**
 * The addresses in what AI wrote. A text that AI read can talk it into adding
 * one, so a person has to see each that nobody gave it, whatever it looks like
 * in the text. The text itself is never changed for it.
 */
import { renderMarkdown } from "../../../lib/markdown.js";
import { allIn, hasPlain } from "./addresses.js";

/** A link in Markdown, except one to `{link}`, and an image. */
const MARKDOWN_LINK = /!?\[[^\]\n]{0,300}\]\((?!\{link\})[^()\n]{0,2000}\)/;

const MARKDOWN_LINKS = new RegExp(MARKDOWN_LINK, "g");

/** Whether there is a link in a text, or what an app would make one of. */
export const hasAddress = (text: string): boolean =>
  MARKDOWN_LINK.test(text) || hasPlain(text);

interface Link {
  /** The same for each way to write an address. */
  key: string;
  /** What to show a person. */
  address: string;
  /** What a reader sees of it, or null for an address that stands there. */
  text: string | null;
}

/** The same for each way to write an address, and its site if that is all. */
function sameFor(address: string): { key: string; site: string | null } {
  const bare = address
    .replace(/^mailto:/i, "")
    // Emphasis around it, as in **https://example.com**.
    .replace(/[*_~`]+$/, "")
    .trim();
  if (/^[^/:]+@[^/]+$/.test(bare))
    return { key: bare.toLowerCase(), site: null };
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(bare) ? bare : `https://${bare}`;
  if (!URL.canParse(full)) return { key: bare.toLowerCase(), site: null };
  const { protocol, username, host, pathname, search, hash } = new URL(full);
  const scheme = /^https?:$/.test(protocol) ? "" : protocol;
  const path = `${pathname.replace(/\/$/, "")}${search}${hash}`;
  return {
    key: `${scheme}${username && `${username}@`}${host}${path}`,
    site: path === "" ? host : null,
  };
}

const standing = (plain: string): Link[] =>
  allIn(plain).map(({ raw, shown, isDisguised }) => ({
    // In disguise it is only the same as in the same disguise.
    key: isDisguised ? `in disguise: ${raw}` : sameFor(raw).key,
    address: shown,
    text: null,
  }));

const ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&amp;": "&",
};
const plainOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:lt|gt|quot|amp);/g, (entity) => ENTITIES[entity]);

const ANCHOR = /<a\s[^>]*?href="([^"]*)"[^>]*>(.*?)<\/a>/gs;
const IMAGE = /<img\s[^>]*?src="([^"]*)"[^>]*>/g;

const linkTo = (target: string, text: string | null): Link => {
  const address = plainOf(target).replace(/^mailto:/i, "");
  return { key: sameFor(address).key, address, text };
};

/** Every address in a text, as it is written and as Markdown shows it. */
function linksIn(markdown: string): Link[] {
  const { html } = renderMarkdown(markdown);
  return [
    ...[...html.matchAll(ANCHOR)].map(([, href, text]) =>
      linkTo(href, plainOf(text).trim()),
    ),
    ...[...html.matchAll(IMAGE)].map(([, source]) => linkTo(source, null)),
    ...standing(plainOf(html.replace(ANCHOR, " "))),
    // What Markdown doesn't show, such as where an unused name would lead, but
    // a place without formatting does. The links in it are listed already.
    ...standing(markdown.replace(MARKDOWN_LINKS, " ")),
  ];
}

/** Whether the text of a link shows another address than it leads to. */
const isMisleading = ({ key, text }: Link): boolean =>
  text !== null &&
  allIn(text).some(({ raw }) => {
    const shown = sameFor(raw);
    // The name of the site alone is a fair text for a page on it.
    const isSite = shown.site !== null && key.startsWith(`${shown.site}/`);
    return shown.key !== key && !isSite;
  });

/** What is in the texts that AI was given. */
export interface KnownLinks {
  keys: ReadonlySet<string>;
  /** Where each text of a link led. */
  led: ReadonlyMap<string, ReadonlySet<string>>;
}

export function linksOf(...given: string[]): KnownLinks {
  const links = given.flatMap(linksIn);
  const led = new Map<string, Set<string>>();
  for (const { key, text } of links) {
    if (text) led.set(text, (led.get(text) ?? new Set()).add(key));
  }
  return { keys: new Set(links.map(({ key }) => key)), led };
}

/**
 * The addresses in what AI wrote that a person has to look at: those that
 * aren't in what it was given, those behind the text of another link of it,
 * and those behind a text that shows another address.
 */
export function newLinks(written: string[], known: KnownLinks): string[] {
  const found = written.flatMap(linksIn).filter((link) => {
    if (!known.keys.has(link.key)) return true;
    const before = link.text ? known.led.get(link.text) : undefined;
    return before ? !before.has(link.key) : isMisleading(link);
  });
  // One way to write each is enough.
  const byKey = new Map(found.map(({ key, address }) => [key, address]));
  return [...new Set(byKey.values())];
}
