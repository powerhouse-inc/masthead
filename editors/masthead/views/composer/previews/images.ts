/**
 * Images from other servers in a preview. While somebody writes they load when
 * somebody asks. From the review on, the preview has what goes out: the copies.
 */
import type { OutsideImage } from "../../../lib/newsroom.js";
import { hostOf, unescaped } from "../../../lib/outside.js";

/** Masthead's copies, by the address in the text, as far as they are there. */
export interface Copies {
  images: readonly OutsideImage[];
  addresses: ReadonlyMap<string, string>;
}

/** As `renderMarkdown` writes it, with `&quot;` for each quote in a value. */
const IMAGE = /<img src="([^"]*)" alt="([^"]*)"[^>]*>/g;

const escaped = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * The HTML with a button for each image, unless its address is in `wanted`. What
 * is put in was escaped by `renderMarkdown`, and a host has no signs of HTML.
 */
export const withLoadButtons = (
  html: string,
  wanted: ReadonlySet<string>,
  { images, addresses }: Copies = { images: [], addresses: new Map() },
): string =>
  html.replace(IMAGE, (_, src: string, alt: string) => {
    const address = unescaped(src);
    const copy = images.find(({ url }) => url === address);
    if (copy) {
      const own = addresses.get(address);
      if (own !== undefined) {
        return `<img src="${escaped(own)}" alt="${alt}">`;
      }
      const says =
        copy.state === "FAILED"
          ? `The image from ${hostOf(address)} can’t be had. ${copy.why ?? ""}`
          : `Copying the image from ${hostOf(address)}`;
      return `<span class="mh-pv-load" data-bad="${copy.state === "FAILED"}">${escaped(says)}</span>`;
    }
    if (wanted.has(address)) {
      return `<img src="${src}" alt="${alt}" referrerpolicy="no-referrer" tabindex="-1">`;
    }
    const host = hostOf(address);
    const about = alt ? `<small>${alt}</small>` : "";
    return `<button type="button" class="mh-pv-load" data-src="${src}" data-alt="${alt}"><span>Load image from ${host}</span>${about}</button>`;
  });
