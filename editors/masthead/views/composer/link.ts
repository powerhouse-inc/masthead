/** What takes the place of `{link}`, as far as anybody knows it by now. */
import type { PostState } from "../../lib/newsroom.js";
import { addressOf, shortAddress } from "../../lib/page-address.js";
import type { Room } from "../../lib/room.js";

export interface MainLink {
  /** As it is shown in a preview. */
  text: string;
  /** The site it leads to, for the card below a post. */
  site: string;
  /** For a hint in a sentence. */
  says: string;
}

export function mainLink(state: PostState, room: Room): MainLink | null {
  const main = state.destinations.find(({ role }) => role === "MAIN");
  if (!main) return null;
  const { channelId } = main;
  const channel = room.channel(channelId);
  const name = room.channelName(channelId);
  const url = state.deliveries.find((one) => one.channelId === channelId)?.url;
  if (url && URL.canParse(url)) {
    const text = shortAddress(url);
    return { text, site: new URL(url).hostname, says: text };
  }
  if (room.moduleOf(channelId)?.delivery.kind === "blog") {
    const blog = room.publication.slug ?? "blog";
    const text = `…/${blog}/${state.slug ?? "…"}`;
    return { text, site: room.publication.name ?? name, says: text };
  }
  const address = channel && addressOf(channel);
  if (address) {
    const site = shortAddress(address);
    const text = `${site}/…`;
    return { text, site, says: `the link that ${name} gives it, ${text}` };
  }
  return {
    text: `the link on ${name}`,
    site: name,
    says: `the link that ${name} gives it`,
  };
}
