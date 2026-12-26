/** Images from other servers in a preview, which load when somebody asks. */

/** As `renderMarkdown` writes it, with `&quot;` for each quote in a value. */
const IMAGE = /<img src="([^"]*)" alt="([^"]*)"[^>]*>/g;

const NAMED: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
};
const plain = (value: string) =>
  value.replace(/&(?:amp|lt|gt|quot);/g, (entity) => NAMED[entity]);

/**
 * The HTML with a button for each image, unless its address is in `wanted`. What
 * is put in was escaped by `renderMarkdown`, and a host has no signs of HTML.
 */
export const withLoadButtons = (
  html: string,
  wanted: ReadonlySet<string>,
): string =>
  html.replace(IMAGE, (_, src: string, alt: string) => {
    const address = plain(src);
    if (wanted.has(address)) {
      return `<img src="${src}" alt="${alt}" referrerpolicy="no-referrer" tabindex="-1">`;
    }
    const host = URL.parse(address)?.host ?? "another server";
    const about = alt ? `<small>${alt}</small>` : "";
    return `<button type="button" class="mh-pv-load" data-src="${src}" data-alt="${alt}"><span>Load image from ${host}</span>${about}</button>`;
  });
