/**
 * The addresses in what AI wrote. A text that AI read can talk it into adding
 * one, so a person has to see each that nobody gave it, whatever it looks like
 * in the text.
 */
import twitterText from "twitter-text";
import { renderMarkdown } from "../../../lib/markdown.js";
import { addressesIn } from "../../../lib/text.js";

type Range = [start: number, end: number];

const NAME = String.raw`(?<![\p{L}\p{N}@.\-])(?:[\p{L}\p{N}][\p{L}\p{N}\-]{0,62}\.)+\p{L}[\p{L}\p{N}\-]{1,62}`;
const REST = String.raw`[^\s<>"“”„«»]`;

/** What isn't a web address to twitter-text, but may still lead somewhere. */
const OTHERS = [
  // Any scheme, such as ftp://.
  new RegExp(
    String.raw`(?<![\p{L}\p{N}])\p{L}[\p{L}\p{N}+.\-]{1,20}:\/\/${REST}+`,
    "giu",
  ),
  // Without a scheme, by a path or port: evil.example/login or 192.0.2.1/login.
  new RegExp(String.raw`${NAME}(?:(?::\d{1,5})?[/?#]${REST}*|:\d{1,5})`, "giu"),
  /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\/[^\s<>"]*/g,
  new RegExp(String.raw`(?<![\p{L}\p{N}@.\-])www\.${REST}+`, "giu"),
  // An e-mail address.
  /(?<![\w.+-])[\w.+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63})+/gu,
];

const LONGEST_WORD = 1_000;

/**
 * Addresses by the names that exist, such as booking.com. twitter-text takes
 * far too long for a long text full of dots, so it gets one word at a time. A
 * word that is too long even so counts as an address, to be safe.
 */
const byName = (text: string): Range[] =>
  [...text.matchAll(/\S+/g)].flatMap(({ index, 0: word }): Range[] => {
    if (!/[^.]\.[^.]/.test(word)) return [];
    if (word.length > LONGEST_WORD) return [[index, index + word.length]];
    return twitterText
      .extractUrlsWithIndices(word)
      .map(({ indices: [start, end] }) => [index + start, index + end]);
  });

/** Where addresses stand in a plain text, in order and without overlaps. */
function rangesIn(text: string): Range[] {
  const ranges = [...byName(text), ...addressesIn(text)];
  for (const pattern of OTHERS) {
    for (const { index, 0: match } of text.matchAll(pattern)) {
      const address = match.replace(/[.,;:!?'"’…)\]}*_]+$/u, "");
      ranges.push([index, index + address.length]);
    }
  }
  const merged: Range[] = [];
  for (const [start, end] of ranges.toSorted(([a], [b]) => a - b)) {
    const last = merged.at(-1);
    if (last && start < last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** A link in Markdown, except one to `{link}`, and an image. */
const MARKDOWN_LINK = /!?\[([^\]\n]{0,300})\]\((?!\{link\})[^()\n]{0,2000}\)/g;

const NO_NAMES: ReadonlySet<string> = new Set();

/** Where the addresses of a text stand, except for these names. */
const rangesBut = (text: string, names: ReadonlySet<string>) =>
  rangesIn(text).filter(([start, end]) => !names.has(text.slice(start, end)));

/**
 * The bare names in some texts that look like addresses, such as Booking.com:
 * without a scheme, a path or anything else, and not as a part of an address.
 */
export const namesIn = (...texts: string[]): ReadonlySet<string> =>
  new Set(
    texts.flatMap((text) =>
      rangesIn(text)
        .map(([start, end]) => text.slice(start, end))
        .filter((address) => /^[\p{L}\p{N}.-]+$/u.test(address)),
    ),
  );

/** Whether there is an address in a text, other than these names. */
export const hasAddress = (text: string, names = NO_NAMES): boolean =>
  text.search(MARKDOWN_LINK) !== -1 || rangesBut(text, names).length > 0;

/** A plain text without its addresses, and without the holes they leave. */
export function withoutAddresses(text: string, names = NO_NAMES): string {
  if (!hasAddress(text, names)) return text;
  const words = text.replace(MARKDOWN_LINK, "$1");
  let left = "";
  let from = 0;
  for (const [start, end] of rangesBut(words, names)) {
    left += words.slice(from, start);
    from = end;
  }
  return (left + words.slice(from))
    .replace(/[([]\s*[)\]]/g, "")
    .replace(/[ \t]+(?=[.,;:!?\n]|$)/g, "")
    .replace(/(?<=[:;,])[.,;]/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

interface Link {
  target: string;
  /** What a reader sees of it, or null for an address that stands there. */
  shown: string | null;
}

const ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&amp;": "&",
};
const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:lt|gt|quot|amp);/g, (entity) => ENTITIES[entity]);

const ANCHOR = /<a\s[^>]*?href="([^"]*)"[^>]*>(.*?)<\/a>/gs;
const IMAGE = /<img\s[^>]*?src="([^"]*)"[^>]*>/g;

/** Every way out of a Markdown text, as a reader's browser would see it. */
function linksIn(markdown: string): Link[] {
  const { html } = renderMarkdown(markdown);
  const anchors = [...html.matchAll(ANCHOR)].map(([, href, shown]) => ({
    target: plain(href),
    shown: plain(shown).trim(),
  }));
  const images = [...html.matchAll(IMAGE)].map(([, source]) => ({
    target: plain(source),
    shown: null,
  }));
  const rest = plain(html.replace(ANCHOR, " "));
  const others = rangesIn(rest).map(([start, end]) => ({
    target: rest.slice(start, end),
    shown: null,
  }));
  return [...anchors, ...images, ...others];
}

/** The same for each way to write an address. */
function sameFor(address: string): { host: string; all: string } {
  const bare = address.replace(/^mailto:/i, "").trim();
  if (/^[^/:]+@[^/]+$/.test(bare)) {
    return { host: "", all: bare.toLowerCase() };
  }
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(bare) ? bare : `https://${bare}`;
  if (!URL.canParse(full)) return { host: "", all: bare };
  const { protocol, username, host, pathname, search, hash } = new URL(full);
  const scheme = /^https?:$/.test(protocol) ? "" : protocol;
  const path = `${pathname.replace(/\/$/, "")}${search}${hash}`;
  return {
    host: host + path === host ? host : "",
    all: `${scheme}${username && `${username}@`}${host}${path}`,
  };
}

/** Whether the text of a link shows another address than it leads to. */
function isDisguised({ target, shown }: Link): boolean {
  if (shown === null) return false;
  const leadsTo = sameFor(target).all;
  return rangesIn(shown).some(([start, end]) => {
    const { host, all } = sameFor(shown.slice(start, end));
    // The name of the site alone is a fair text for a page on it.
    const isSite = host !== "" && leadsTo.startsWith(`${host}/`);
    return all !== leadsTo && !isSite;
  });
}

/**
 * The addresses in what AI wrote that a person has to look at: those that
 * aren't in what it was given, those behind the text of another link of it,
 * and those behind a text that shows another address.
 */
export function newLinks(written: string[], given: string[]): string[] {
  const known = new Set<string>();
  /** Where each text of a link led. */
  const led = new Map<string, Set<string>>();
  for (const { target, shown } of given.flatMap(linksIn)) {
    const { all } = sameFor(target);
    known.add(all);
    if (shown) led.set(shown, (led.get(shown) ?? new Set()).add(all));
  }
  const found = written.flatMap(linksIn).filter((link) => {
    const { all } = sameFor(link.target);
    if (!known.has(all)) return true;
    const before = link.shown ? led.get(link.shown) : undefined;
    return before ? !before.has(all) : isDisguised(link);
  });
  return [
    ...new Set(found.map(({ target }) => target.replace(/^mailto:/i, ""))),
  ];
}
