/**
 * Where each blog is, and whether it is on, in memory. Finding that out takes
 * most of the time of a reader's request, and it seldom changes. Whoever changes
 * it says so with `forget`. Whether an article is out isn't kept here or
 * anywhere: the ledger is asked each time.
 *
 * Only publications that have published something are in it. So for readers, one
 * that hasn't is the same as none, also by the time that the answer takes.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { allAddresses, type Holders } from "../addresses.js";
import { logFailure } from "../errors.js";
import {
  findPublication,
  type DriveId,
  type PublicationDocument,
} from "../permissions/find.js";
import { BLOG } from "./shelf.js";
import type { Sites } from "./sites.js";
import { blogTables } from "./tables.js";

export interface Where {
  publicationId: string;
  slug: string;
  isOn: boolean;
  siteAddress: string | null;
}

/** Whether readers can open the blog, as an admin has switched it. */
export const isSwitchedOn = ({ state }: PublicationDocument): boolean =>
  state.global.channels.some(({ id, enabled }) => id === BLOG && enabled);

/** After that, it is looked at again, in case that nobody has told of a change. */
const OLD_MS = 60_000;

interface Entry {
  driveId: string;
  /** Undefined if the publication isn't there any more. */
  where?: Promise<Where | undefined>;
  since: number;
}

export type Directory = ReturnType<typeof createDirectory>;

export function createDirectory({
  relationalDb,
  sites,
}: {
  relationalDb: IRelationalDb;
  sites: Sites;
}) {
  let entries: Promise<Map<string, Entry>> | undefined;
  /** Whose each address is, or was last. */
  let addresses:
    | { all: Promise<Map<string, Holders>>; since: number }
    | undefined;

  /** The task's result for all who ask, and again after a failure. */
  const all = () =>
    (entries ??= (async () => {
      const db = await blogTables(relationalDb);
      const found = await db
        .selectFrom("articles")
        .select(["publication_id", "drive_id"])
        .distinct()
        .execute();
      return new Map(
        found.map(({ publication_id, drive_id }): [string, Entry] => [
          publication_id,
          { driveId: drive_id, since: 0 },
        ]),
      );
    })().catch((error: unknown) => {
      entries = undefined;
      throw error;
    }));

  /**
   * All of them at once: so nobody can tell an address that nobody has from that
   * of a blog without articles, and a flood of made-up ones costs nothing.
   */
  function whose(): Promise<Map<string, Holders>> {
    if (addresses && performance.now() - addresses.since < OLD_MS) {
      return addresses.all;
    }
    const all = allAddresses({ relationalDb });
    const mine = { all, since: performance.now() };
    addresses = mine;
    all.catch(() => {
      if (addresses === mine) addresses = undefined;
    });
    return all;
  }

  async function look(
    publicationId: string,
    { driveId }: Entry,
  ): Promise<Where | undefined> {
    const publication = await findPublication(driveId as DriveId);
    const slug = publication?.state.global.slug;
    if (!slug || publication.header.id !== publicationId) return undefined;
    const site = await sites.of(publicationId);
    return {
      publicationId,
      slug,
      isOn: isSwitchedOn(publication),
      siteAddress: site?.address ?? null,
    };
  }

  function whereIs(id: string, entry: Entry): Promise<Where | undefined> {
    if (entry.where && performance.now() - entry.since < OLD_MS) {
      return entry.where;
    }
    const before = entry.where;
    const next = look(id, entry).catch((error: unknown) => {
      if (entry.where === next) entry.where = before;
      if (!before) throw error;
      logFailure(`Where blog ${id} is couldn't be looked up`, error);
      return before;
    });
    entry.where = next;
    entry.since = performance.now();
    // Nobody waits for what most likely hasn't changed.
    return before ?? next;
  }

  async function of(publicationId: string): Promise<Where | undefined> {
    const entry = (await all()).get(publicationId);
    return entry && whereIs(publicationId, entry);
  }

  return {
    of,

    /**
     * The blog at an address, or the one that had it last. The table says whose
     * it is, so that no two publications can ever answer at one.
     */
    async at(slug: string): Promise<Where | undefined> {
      // Both, or the first question would tell the two apart.
      const [addresses, blogs] = await Promise.all([whose(), all()]);
      // Until something is out there, old links go on leading to whoever had it.
      const holder = addresses.get(slug)?.find((id) => blogs.has(id));
      return holder === undefined ? undefined : of(holder);
    },

    /** For a publication whose first article may have just gone out. */
    async add(publicationId: string, driveId: string): Promise<void> {
      const found = await all();
      if (!found.has(publicationId)) {
        found.set(publicationId, { driveId, since: 0 });
      }
    },

    /** After any change of the publication or its site: the next one looks. */
    forget: (publicationId: string): void => {
      addresses = undefined;
      void entries?.then(
        (found) => {
          const entry = found.get(publicationId);
          if (entry) entry.where = undefined;
        },
        () => {},
      );
    },
  };
}
