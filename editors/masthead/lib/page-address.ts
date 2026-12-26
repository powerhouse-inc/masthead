/** The address of a channel where people publish by hand, and of a post. */
import type { Channel, Delivery, PostState } from "./newsroom.js";

/** As it is stored, with `https://`. Null where the channel has none. */
export const addressOf = ({ settings }: Pick<Channel, "settings">) =>
  settings.find(({ key }) => key === "address")?.value ?? null;

/** As people read it. */
export const shortAddress = (address: string): string =>
  address.replace(/^https:\/\//, "");

/** Belongs wherever the address is shown, or somebody will look for a way. */
export const ADDRESS_STAYS =
  "A channel keeps its address. For another one, an admin adds another channel.";

/**
 * Where the post can be seen, or null. Off the blog, its page is gone. What other
 * places have stays there.
 */
export const liveLink = (
  { offBlogAt }: Pick<PostState, "offBlogAt">,
  { channelId, url }: Pick<Delivery, "channelId" | "url">,
): string | null =>
  channelId === "blog" && offBlogAt !== null ? null : (url ?? null);
