/**
 * Where a publication's articles live, if that is a site of one's own, and how
 * to tell it that something has changed.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import type { Selectable } from "kysely";
import { isPublicAddress } from "../../../lib/safe-fetch.js";
import { problem } from "../errors.js";
import { blogTables, type BlogDB } from "./tables.js";

export type Site = Selectable<BlogDB["sites"]>;
export type Sites = ReturnType<typeof createSites>;

export function createSites(relationalDb: IRelationalDb) {
  const tables = () => blogTables(relationalDb);

  async function of(publicationId: string): Promise<Site | undefined> {
    const db = await tables();
    return db
      .selectFrom("sites")
      .selectAll()
      .where("publication_id", "=", publicationId)
      .executeTakeFirst();
  }

  return {
    of,

    /** The sites that want to be called. */
    async called(): Promise<string[]> {
      const db = await tables();
      const found = await db
        .selectFrom("sites")
        .select("publication_id")
        .where("refresh_url", "is not", null)
        .execute();
      return found.map((one) => one.publication_id);
    },

    /**
     * Sets both, in place of what was there. The secret stays while there is an
     * address to call, unless a new one is wanted. It comes back only if it is
     * new.
     */
    async save(
      publicationId: string,
      {
        address,
        refreshUrl: refresh_url,
        newSecret = false,
      }: {
        address: string | null;
        refreshUrl: string | null;
        newSecret?: boolean;
      },
    ): Promise<{ secret: string | null }> {
      const db = await tables();
      if (address === null && refresh_url === null) {
        await db
          .deleteFrom("sites")
          .where("publication_id", "=", publicationId)
          .execute();
        return { secret: null };
      }
      const before = (await of(publicationId))?.secret ?? null;
      const isNew = refresh_url !== null && (before === null || newSecret);
      const made = isNew ? randomBytes(32).toString("base64url") : null;
      const site = {
        ...{ address, refresh_url },
        secret: refresh_url === null ? null : (made ?? before),
      };
      await db
        .insertInto("sites")
        .values({ publication_id: publicationId, ...site })
        .onConflict((clash) => clash.column("publication_id").doUpdateSet(site))
        .execute();
      return { secret: made };
    },
  };
}

// ── what somebody types ───────────────────────────────────────────────────

const LONGEST = 500;
const SLUG = "{slug}";
/** Never in what somebody types, and nothing that an address changes. */
const EXAMPLE = `x${crypto.randomUUID().replaceAll("-", "")}`;

function checkedUrl(code: string, typed: string): URL {
  const url = URL.parse(typed);
  if (url?.protocol !== "https:") {
    throw problem(code, "The address has to start with https://");
  }
  if (url.username || url.password) {
    throw problem(
      code,
      "The address contains a user name or password. Take it out.",
    );
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicAddress(host)) {
    throw problem(
      code,
      `${host} is a private address, so readers can't open it. Enter the public one.`,
    );
  }
  if (typed.length > LONGEST) {
    throw problem(code, `The address is longer than ${LONGEST} characters.`);
  }
  return url;
}

/** Where articles live, such as `https://blog.example.com/{slug}`, or none. */
export function checkedAddress(
  typed: string | null | undefined,
): string | null {
  const address = typed?.trim() ?? "";
  if (address === "") return null;
  const wrong = (message: string) => problem("SITE_ADDRESS", message);
  if (address.split(SLUG).length !== 2) {
    throw wrong(
      "Write {slug} once where the article's own part goes, such as https://blog.example.com/{slug}",
    );
  }
  const url = checkedUrl("SITE_ADDRESS", address.replace(SLUG, EXAMPLE));
  if (url.hash) {
    throw wrong(
      "The address has a # in it. What comes after it never reaches the site, so every link would lead to the same page.",
    );
  }
  if (!`${url.pathname}${url.search}`.includes(EXAMPLE)) {
    throw wrong("Put {slug} after the site's name, not into it.");
  }
  // As it will stand in every link, with nothing in it that isn't an address.
  return url.href.replace(EXAMPLE, SLUG);
}

/** The address that is called after a change, or none. */
export function checkedRefreshUrl(
  typed: string | null | undefined,
): string | null {
  const address = typed?.trim() ?? "";
  return address === "" ? null : checkedUrl("REFRESH_URL", address).href;
}
