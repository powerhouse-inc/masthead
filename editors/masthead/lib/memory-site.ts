/** The website of one's own in memory. A site that is down doesn't answer. */
import { fail } from "./memory-actions.js";
import type { SavedSite, Site, SiteChoice } from "./newsroom.js";

const BASE = "https://switchboard.example/blog";
const SLUG = "{slug}";
/** In an address, it pretends that the site doesn't answer. */
const DOWN = /down/;
/** And that it leads somewhere where the Switchboard can't look. */
const INSIDE = /intern/;

/** As the server checks them, in short. */
function checked(
  code: "SITE_ADDRESS" | "REFRESH_URL",
  typed: string | null,
): string | null {
  const address = typed?.trim() ?? "";
  if (address === "") return null;
  if (code === "SITE_ADDRESS" && address.split(SLUG).length !== 2) {
    throw fail(
      code,
      "Write {slug} once where the article’s own part goes, such as https://blog.example.com/{slug}",
    );
  }
  if (URL.parse(address)?.protocol !== "https:") {
    throw fail(code, "The address has to start with https://");
  }
  return address;
}

export function createSite(iso: () => string) {
  let site: SiteChoice = { address: null, refreshUrl: null };
  let secret: string | null = null;
  let lastCall: Site["lastCall"] = null;
  let made = 0;

  const of = (slug: string, isAdmin: boolean): Site => ({
    blogAddress: `${BASE}/${slug}`,
    feedAddress: `${BASE}/${slug}/feed.xml`,
    address: site.address,
    refreshUrl: isAdmin ? site.refreshUrl : null,
    hasSecret: isAdmin ? secret !== null : null,
    lastCall,
  });

  return {
    of,
    /** Where readers find the blog. */
    blogAt: (slug: string) =>
      site.address?.replace(/\{slug\}.*$/s, "") ?? `${BASE}/${slug}`,
    set(slug: string, choice: SiteChoice, newSecret: boolean): SavedSite {
      const next = {
        address: checked("SITE_ADDRESS", choice.address),
        refreshUrl: checked("REFRESH_URL", choice.refreshUrl),
      };
      const isNew = next.refreshUrl !== null && (secret === null || newSecret);
      if (next.refreshUrl === null) secret = null;
      else if (isNew) secret = `pretended-secret-${++made}`;
      site = next;
      const isDown = DOWN.test(next.refreshUrl ?? "");
      lastCall = next.refreshUrl
        ? {
            ...{ event: "blog.changed", at: iso(), tries: 1 },
            ok: isDown ? null : true,
            problem: isDown ? "It doesn’t answer." : null,
          }
        : null;
      const warning = INSIDE.test(next.address ?? "")
        ? "Masthead can’t open your site from here, so it asks a person each time whether it shows an article, after ten minutes, and teasers wait for that."
        : null;
      return { ...of(slug, true), secret: isNew ? secret : null, warning };
    },
  };
}
