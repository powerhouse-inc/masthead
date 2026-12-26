/** The address of a channel where people publish by hand. */
import type { Channel } from "./newsroom.js";

/** As it is stored, with `https://`. Null where the channel has none. */
export const addressOf = ({ settings }: Pick<Channel, "settings">) =>
  settings.find(({ key }) => key === "address")?.value ?? null;

/** As people read it. */
export const shortAddress = (address: string): string =>
  address.replace(/^https:\/\//, "");

/** Belongs wherever the address is shown, or somebody will look for a way. */
export const ADDRESS_STAYS =
  "A channel keeps its address. For another one, an admin adds another channel.";
