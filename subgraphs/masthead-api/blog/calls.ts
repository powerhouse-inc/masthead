/**
 * Tells a site of one's own what has changed, so that it can show it at once.
 * A call has only what readers see anyway, and the site then asks the public
 * subgraph for the rest. Nobody waits for it: three tries, and that is it.
 *
 * What a site has to hear is worked out from what it heard last. So a crash
 * between an article's end and the call loses nothing.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createHmac } from "node:crypto";
import type { Selectable } from "kysely";
import { articleUrl } from "../../../lib/blog/links.js";
import { safeFetch, UnsafeAddress } from "../../../lib/safe-fetch.js";
import { logFailure } from "../errors.js";
import { fetchPublic, Unusable } from "../publishing/files.js";
import type { Directory } from "./directory.js";
import { OFF, versionOf, type Placed, type Shelf } from "./shelf.js";
import type { Sites } from "./sites.js";
import { blogTables, type BlogDB } from "./tables.js";

export type Call = Selectable<BlogDB["calls"]>;
export type Calls = ReturnType<typeof createCalls>;

const SECOND = 1000;
/** How long a site gets for one answer. */
const ANSWER_MS = 10 * SECOND;
const HOUR = 3600 * SECOND;
/** Between the tries. */
const WAITS = [10 * SECOND, 60 * SECOND];
/**
 * After those, for an article that is gone. Its site may show it for as long as it
 * hasn't heard.
 */
const REPEATS = Array.from({ length: 24 }, () => HOUR);
/** So many calls are on their way at once: one to a site, never more. */
const TOGETHER = 32;
/** What is older says nothing that the site doesn't know by now. */
const OLD_MS = 26 * HOUR;
const FORGOTTEN_MS = 30 * 24 * HOUR;

/** Sends a signed call, and gives the status of the answer. */
export async function sendCall(
  url: string,
  body: string,
  signature: string,
): Promise<number> {
  const answer = await safeFetch(url, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-masthead-signature": signature,
    },
    signal: AbortSignal.timeout(ANSWER_MS),
  });
  await answer.body?.cancel();
  return answer.status;
}

/** Why the address doesn't answer with a page, or nothing if it does. */
export async function lookAtPage(address: string): Promise<string | undefined> {
  try {
    const { answer } = await fetchPublic(address);
    await answer.body?.cancel();
    if (answer.ok) return undefined;
    logFailure("A page doesn't open", `status ${answer.status}`);
    return answer.status === 404 || answer.status === 410
      ? "There is nothing at this address."
      : "It doesn't open for Masthead.";
  } catch (error) {
    return error instanceof UnsafeAddress || error instanceof Unusable
      ? error.message
      : "It doesn't answer.";
  }
}

/** The last call to a publication's site, or the last about one post. */
export async function lastCall(
  relationalDb: IRelationalDb,
  publicationId: string,
  postId?: string,
): Promise<Call | undefined> {
  const db = await blogTables(relationalDb);
  let query = db
    .selectFrom("calls")
    .selectAll()
    .where("publication_id", "=", publicationId);
  if (postId !== undefined) query = query.where("post_id", "=", postId);
  return query.orderBy("made_at", "desc").limit(1).executeTakeFirst();
}

function troubleIn(status: number): string | null {
  if (status >= 200 && status < 300) return null;
  logFailure("A site didn't take a call", `status ${status}`);
  if (status >= 300 && status < 400) {
    return "It leads to another address, which Masthead doesn't follow here. Enter that one.";
  }
  if (status === 401 || status === 403) {
    return "It refuses the call. Check that the site has the right secret.";
  }
  return "Something went wrong there.";
}

const GONE = "article.removed";

export interface CallsParts {
  relationalDb: IRelationalDb;
  shelf: Shelf;
  directory: Pick<Directory, "of">;
  sites: Sites;
  /** Where the built-in blogs live. */
  base: () => string;
  send?: typeof sendCall;
  look?: typeof lookAtPage;
  waits?: readonly number[];
  repeats?: readonly number[];
}

export function createCalls({
  relationalDb,
  shelf,
  directory,
  sites,
  base,
  send = sendCall,
  look = lookAtPage,
  waits = WAITS,
  repeats = REPEATS,
}: CallsParts) {
  const tables = () => blogTables(relationalDb);
  /** The calls that are on their way, by publication. */
  const flying = new Map<string, Promise<void>>();
  /** Those of them that a post's article waits for. */
  const byPost = new Map<string, Promise<void>>();
  let timer: NodeJS.Timeout | undefined;
  let isStopped = false;

  // ── what there is to tell ───────────────────────────────────────────────

  async function tellOf(placed: Placed, isOut: boolean): Promise<void> {
    const { publication_id, slug } = placed;
    const now = isOut ? versionOf(placed) : OFF;
    const before = placed.told ?? OFF;
    if (now === before) return;
    const site = await sites.of(publication_id);
    if (!site?.refresh_url) return;
    const event =
      now === OFF
        ? GONE
        : before === OFF
          ? "article.published"
          : "article.changed";
    const where = await directory.of(publication_id);
    const blogSlug = where?.slug ?? placed.blog_slug;
    const url = articleUrl(
      { slug: blogSlug, siteAddress: site.address },
      slug,
      base(),
    );
    await note({ ...placed, event, body: { blog: blogSlug, slug, url } }, now);
    await pump();
  }

  /** Notes a call, and with it what the site knows then. */
  async function note(
    {
      publication_id,
      post_id,
      told = null,
      event,
      body,
    }: {
      publication_id: string;
      post_id: string | null;
      told?: string | null;
      event: string;
      body: object;
    },
    now?: string,
  ): Promise<void> {
    const db = await tables();
    const at = new Date();
    const id = crypto.randomUUID();
    await db.transaction().execute(async (all) => {
      if (post_id !== null && now !== undefined) {
        const query = all
          .updateTable("articles")
          .set({ told: now })
          .where("post_id", "=", post_id);
        const changed = await (
          told === null
            ? query.where("told", "is", null)
            : query.where("told", "=", told)
        )
          .returning("post_id")
          .executeTakeFirst();
        // Somebody else has just told it.
        if (!changed) return;
      }
      await all
        .insertInto("calls")
        .values({
          ...{ id, publication_id, post_id, event },
          body: JSON.stringify({ id, event, ...body, at: at.toISOString() }),
          ...{ made_at: at.toISOString(), tries: 0 },
          next_at: at.toISOString(),
          ...{ tried_at: null, problem: null },
        })
        .execute();
    });
  }

  // ── the calls ───────────────────────────────────────────────────────────

  /**
   * Begins the next call to each site that has none on its way, and comes back
   * for the rest. A site that is slow holds up its own calls only.
   */
  async function pump(): Promise<void> {
    if (isStopped) return;
    const db = await tables();
    const waiting = db.selectFrom("calls").where("next_at", "is not", null);
    const now = new Date().toISOString();
    const due = await waiting
      .where("next_at", "<=", now)
      .distinctOn("publication_id")
      .selectAll()
      .orderBy("publication_id")
      // News first, and then what the site hasn't taken.
      .orderBy("tries")
      .orderBy("made_at")
      .execute();
    const later = await waiting
      .where("next_at", ">", now)
      .select("next_at")
      .orderBy("next_at")
      .limit(1)
      .executeTakeFirst();
    clearTimeout(timer);
    for (const call of due.toSorted((a, b) =>
      a.made_at < b.made_at ? -1 : 1,
    )) {
      // Whichever ends first looks for the next one.
      if (flying.size >= TOGETHER) break;
      if (!flying.has(call.publication_id)) begin(call);
    }
    if (later?.next_at) again(Date.parse(later.next_at) - Date.now());
  }

  const again = (wait: number) => {
    timer = setTimeout(() => void pumpSafely(), Math.max(wait, 0));
    timer.unref();
  };
  const pumpSafely = () =>
    pump().catch((error: unknown) => {
      logFailure("Calls to sites wait", error);
      if (!isStopped) again(60 * SECOND);
    });

  function begin(call: Call): void {
    const work = attempt(call)
      .catch((error: unknown) => logFailure("A call to a site", error))
      .then(() => {
        flying.delete(call.publication_id);
        if (byPost.get(call.post_id ?? "") === work) {
          byPost.delete(call.post_id ?? "");
        }
        return pumpSafely();
      });
    flying.set(call.publication_id, work);
    if (call.post_id !== null) byPost.set(call.post_id, work);
  }

  async function attempt(call: Call): Promise<void> {
    const site = await sites.of(call.publication_id);
    const isOld = Date.now() - Date.parse(call.made_at) > OLD_MS;
    let problem: string | null;
    const all = call.event === GONE ? [...waits, ...repeats] : waits;
    let tries = call.tries + 1;
    if (!site?.refresh_url || !site.secret || isOld) {
      problem = "It wasn't called: this is too old, or nobody wants it.";
      tries = all.length + 1;
    } else {
      try {
        const hmac = createHmac("sha256", site.secret).update(call.body);
        const signature = `sha256=${hmac.digest("hex")}`;
        problem = troubleIn(await send(site.refresh_url, call.body, signature));
      } catch (error) {
        problem =
          error instanceof UnsafeAddress ? error.message : "It doesn't answer.";
      }
    }
    const wait = all.at(tries - 1);
    const isOver = problem === null || wait === undefined;
    if (problem !== null && (isOver || tries === waits.length + 1)) {
      logFailure(`A site hasn't taken ${call.event}`, problem);
    }
    const db = await tables();
    await db
      .updateTable("calls")
      .set({
        ...{ tries, problem, tried_at: new Date().toISOString() },
        next_at: isOver ? null : new Date(Date.now() + wait).toISOString(),
      })
      .where("id", "=", call.id)
      .execute();
  }

  return {
    troubleAt: look,

    /** Tells the site what has become of a post's article, if there is news. */
    async tell(postId: string): Promise<void> {
      const placed = await shelf.ofPost(postId);
      const isOut = (await shelf.outOfPost(postId)) !== undefined;
      if (placed) await tellOf(placed, isOut);
    },

    /** Whether the site was called about the article, if it wants to be. */
    async hasCalled(postId: string): Promise<boolean> {
      const placed = await shelf.ofPost(postId);
      const site = placed && (await sites.of(placed.publication_id));
      if (!placed || !site?.refresh_url) return true;
      await byPost.get(postId);
      const { publication_id: id } = placed;
      const call = await lastCall(relationalDb, id, postId);
      return call === undefined || call.tries > 0;
    },

    /** Tells the site that the blog itself has changed, and so all of it. */
    async changed(publicationId: string): Promise<void> {
      const site = await sites.of(publicationId);
      if (!site?.refresh_url) return;
      // It asks for everything anew, so it needs no call for each.
      await shelf.allTold(publicationId);
      // Before the first article, readers don't know that there is a blog.
      const blog = (await directory.of(publicationId))?.slug;
      if (!blog) return;
      await note({
        ...{ publication_id: publicationId, post_id: null },
        ...{ event: "blog.changed", body: { blog } },
      });
      await pump();
    },

    /** For the start: whatever a crash has left untold. */
    async settle(): Promise<void> {
      const db = await tables();
      const old = new Date(Date.now() - FORGOTTEN_MS).toISOString();
      await db.deleteFrom("calls").where("made_at", "<", old).execute();
      for (const publicationId of await sites.called()) {
        for (const { placed, isOut } of await shelf.everOut(publicationId)) {
          await tellOf(placed, isOut);
        }
      }
      await pump();
    },

    /** Resolves once nothing is on its way or waits for another try. */
    async idle(): Promise<void> {
      for (;;) {
        await Promise.all(flying.values());
        const db = await tables();
        const left = await db
          .selectFrom("calls")
          .select("id")
          .where("next_at", "is not", null)
          .limit(1)
          .execute();
        if (flying.size === 0 && (left.length === 0 || isStopped)) return;
        await new Promise((go) => setTimeout(go, 5));
      }
    },

    async stop(): Promise<void> {
      isStopped = true;
      clearTimeout(timer);
      await Promise.all(flying.values());
    },
  };
}
