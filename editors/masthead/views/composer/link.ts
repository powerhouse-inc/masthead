/** What takes the place of `{link}`, as far as anybody knows it by now. */
import type { PostState } from "../../lib/newsroom.js";
import { addressOf, shortAddress } from "../../lib/page-address.js";
import type { Room } from "../../lib/room.js";

export interface MainLink {
  /**
   * The address itself. As long as there is none, one that stands for it: what
   * is made of a text depends on an address being in it.
   */
  url: string;
  /** As it is shown in a preview. */
  text: string;
  /** The site it leads to, for the card below a post. */
  site: string;
  /** For a hint in a sentence. */
  says: string;
}

/** Every platform takes it as a link, and nobody types it. */
const STAND_IN = "https://example.com/the-main-post-of-masthead";
const STAND_IN_SITE = "example.com";

export const isKnown = ({ url }: MainLink): boolean => url !== STAND_IN;

export function mainLink(state: PostState, room: Room): MainLink | null {
  const main = state.destinations.find(({ role }) => role === "MAIN");
  if (!main) return null;
  const { channelId } = main;
  const channel = room.channel(channelId);
  const name = room.channelName(channelId);
  const url = state.deliveries.find((one) => one.channelId === channelId)?.url;
  if (url && URL.canParse(url)) {
    const text = shortAddress(url);
    return { url, text, site: new URL(url).hostname, says: text };
  }
  if (room.moduleOf(channelId)?.delivery.kind === "blog") {
    const blog = room.publication.slug ?? "blog";
    const text = `…/${blog}/${state.slug ?? "…"}`;
    const site = room.publication.name ?? name;
    return { url: STAND_IN, text, site, says: text };
  }
  const address = channel && addressOf(channel);
  if (address) {
    const site = shortAddress(address);
    const text = `${site}/…`;
    const says = `the link that ${name} gives it, ${text}`;
    return { url: STAND_IN, text, site, says };
  }
  return {
    url: STAND_IN,
    text: `the link on ${name}`,
    site: name,
    says: `the link that ${name} gives it`,
  };
}

/** A text for people, with the link in words where nobody knows it yet. */
export const asRead = (text: string, link: MainLink | null): string =>
  link === null
    ? text
    : text === STAND_IN_SITE && !isKnown(link)
      ? link.site
      : text.replaceAll(link.url, link.text);

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};

/** The same in HTML, where an address that is known stays as it is sent. */
export const htmlAsRead = (html: string, link: MainLink | null): string =>
  link === null || isKnown(link)
    ? html
    : html.replaceAll(
        `>${link.url}<`,
        () => `>${link.text.replace(/[&<>"]/g, (sign) => ESCAPES[sign])}<`,
      );

export const leadsNowhere = (href: string) => href.startsWith(STAND_IN);
