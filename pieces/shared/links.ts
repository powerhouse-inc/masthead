/** Which parts of a text to mark as links, for platforms that take marks. */
import { addressesIn } from "../../lib/text.js";

const HAS_HOST = /^https?:\/\/[^/?#]/i;

/** Where the addresses with a host stand. `https://` alone leads nowhere. */
export const linksIn = (text: string) =>
  addressesIn(text).filter(([from, to]) => {
    const address = text.slice(from, to);
    return HAS_HOST.test(address) && URL.canParse(address);
  });
