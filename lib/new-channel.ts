/**
 * What a new channel starts with. The API and the browser app share it.
 *
 * A hand-off needs the address of the page where people publish by hand, since
 * the links that they paste later are compared with it. It can't be changed
 * later, on purpose: another address is another channel.
 */
import type { IntegrationModule } from "../integrations/types.js";

export type NewChannel =
  | {
      settings: { key: string; value: string }[];
      /** There is nothing to connect. */
      isReady: boolean;
    }
  | {
      code: "INVALID_ADDRESS" | "ADDRESS_NOT_USED";
      /** For people. */
      message: string;
    };

const refused = (message: string) =>
  ({ code: "INVALID_ADDRESS", message }) as const;

export function newChannel(
  { name, delivery }: Pick<IntegrationModule, "name" | "delivery">,
  address?: string | null,
): NewChannel {
  if (delivery.kind !== "handoff") {
    if (address == null) return { settings: [], isReady: false };
    const message = `${name} takes no address. Leave it out.`;
    return { code: "ADDRESS_NOT_USED", message };
  }
  const url = URL.parse((address ?? "").trim());
  if (url?.protocol !== "https:") {
    return refused(
      "Enter the full address of your page there, starting with https://.",
    );
  }
  if (url.username || url.password) {
    return refused(
      "The address contains a user name or password. Take it out and try again.",
    );
  }
  if (delivery.ownPage && !delivery.ownPage.fits(url)) {
    return refused(
      `Enter the address of your own page or publication there, such as ${delivery.ownPage.example}.`,
    );
  }
  // What follows ? or # isn't part of the place, and can hold a token.
  const value = url.origin + url.pathname.replace(/\/+$/, "");
  return { settings: [{ key: "address", value }], isReady: true };
}

/** WordPress names a post like this at the start page if it is set so. */
const NAMES_A_POST = ["p", "page_id"];

/** Whether a link leads to something on the page, to the page itself, or away. */
export function whereLeads(
  link: string,
  address: string,
): "there" | "start" | "elsewhere" {
  const [url, page] = [URL.parse(link), URL.parse(address)];
  if (!url || !page || url.origin !== page.origin) return "elsewhere";
  const folder = (path: string) => path.replace(/\/*$/, "/");
  const start = folder(page.pathname);
  if (folder(url.pathname) === start) {
    const isPost = NAMES_A_POST.some((name) =>
      /^\d+$/.test(url.searchParams.get(name) ?? ""),
    );
    return isPost ? "there" : "start";
  }
  return url.pathname.startsWith(start) ? "there" : "elsewhere";
}
