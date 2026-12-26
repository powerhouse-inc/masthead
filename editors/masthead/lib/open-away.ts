/** Leads to another site in a tab of its own, and stays here. */

/** Only what a browser shows as a page. An address can be code as well. */
export function pageAddress(address: string): string | null {
  const url = URL.parse(address);
  return url?.protocol === "https:" || url?.protocol === "http:"
    ? url.href
    : null;
}

/**
 * Opens an address that has to be asked for first. The tab opens at once,
 * because browsers only allow it while the person presses, and goes there when
 * the address has come. Ends in whether it did.
 */
export async function openAway(
  ask: () => Promise<string | null>,
): Promise<"opened" | "blocked" | "refused"> {
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  const address = await ask();
  const page = address === null ? null : pageAddress(address);
  if (page === null) {
    tab?.close();
    return "refused";
  }
  if (!tab) return "blocked";
  // The person has closed it meanwhile.
  if (tab.closed) return "refused";
  tab.location.replace(page);
  return "opened";
}
