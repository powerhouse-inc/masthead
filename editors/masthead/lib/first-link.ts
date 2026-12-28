/**
 * Links to a post have it after `#`. Connect 6.3.9 drops that part when it puts
 * the drive's name into the address, and whenever somebody comes back from
 * signing in. The browser still knows with which address the page began.
 */

/** The address with that part in it again, or null if nothing was lost. */
export function lostLink(
  first: string | undefined,
  now: string,
  drive: { id: string; slug: string },
): string | null {
  const here = new URL(now);
  if (first === undefined || here.hash !== "") return null;
  const { pathname, hash } = new URL(first);
  if (!hash.startsWith("#/")) return null;
  const name = decodeURIComponent(pathname.split("/").at(-1) ?? "");
  const isThere = [drive.id, drive.slug].includes(name);
  if (!isThere && !name.endsWith(`-${drive.id}`)) return null;
  here.hash = hash;
  return here.href;
}

let isDone = false;

/** Once after each load of the page, before the app reads the address. */
export function bringBackLink(drive: { id: string; slug: string }) {
  if (isDone) return;
  isDone = true;
  const first = performance.getEntriesByType("navigation").at(0)?.name;
  const address = lostLink(first, window.location.href, drive);
  if (address) window.history.replaceState(window.history.state, "", address);
}
