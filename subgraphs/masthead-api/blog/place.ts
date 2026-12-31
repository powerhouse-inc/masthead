/**
 * The blog as a place for posts. Nothing is sent anywhere: the ledger has said
 * that the article may be out, so this puts it where readers find it, and looks
 * whether they do. With a site of one's own, that has to show it, too, before
 * teasers link to it.
 */
import { Publication } from "../../../document-models/publication/index.js";
import { articleUrl } from "../../../lib/blog/links.js";
import type { Blog } from "../../../lib/blog/types.js";
import { pointsToMain } from "../../../document-models/shared/checks.js";
import { within } from "../../../processors/post-index/patience.js";
import type { SendResult } from "../engine/results.js";
import { logFailure } from "../errors.js";
import { madeFor } from "../permissions/create.js";
import {
  driveOf,
  findPublication,
  type DriveId,
  type PublicationDocument,
} from "../permissions/find.js";
import { switchboard } from "../permissions/switchboard.js";
import type { BlogPlace } from "../publishing/blog.js";
import type { Copy } from "../publishing/copies.js";
import type { Ledger, Row, SealedRow } from "../publishing/ledger.js";
import type { Known } from "../publishing/results.js";
import type { BlogArticles } from "./articles.js";
import { isSwitchedOn, type Directory } from "./directory.js";
import { BLOG, type Shelf } from "./shelf.js";

/** How long an article may take to show, before a person is asked. */
export const PATIENCE = 10 * 60_000;

/** What the place needs of a site of one's own: see `calls.ts`. */
export interface SiteParts {
  /** Tells the site what has become of the post's article, if there is news. */
  tell: (postId: string) => Promise<void>;
  /** Whether the site has been called about it, in vain or not. */
  hasCalled: (postId: string) => Promise<boolean>;
  /** Why the address doesn't answer, in words for people, if it doesn't. */
  troubleAt: (address: string) => Promise<string | undefined>;
}

export interface PlaceParts {
  ledger: Pick<Ledger, "rowsOf" | "copiesOf">;
  shelf: Shelf;
  directory: Pick<Directory, "add" | "forget">;
  articles: BlogArticles;
  site: SiteParts;
  /** Where the built-in blogs live. */
  base: () => string;
  limits?: typeof LIMITS;
}

/** How long each part may take, in milliseconds. */
const LIMITS = {
  /** Reading and writing in the Switchboard. */
  step: 30_000,
  /** The site's answer to the call, and then its page. */
  look: 30_000,
};

const refused = (reason: string): SendResult => ({ kind: "refused", reason });

const TAKEN_OFF = "The article was taken off the blog. Leave this place out.";
const OFF =
  "The blog is switched off, so nobody can read the article. Switch it on in the settings and send it again, or leave it out.";
const NO_ADDRESS =
  "The article has no address on the blog, so nothing was posted. Leave this place out, and copy the text into a new post.";
const TAKEN =
  "Another article has this address already, so nothing was posted. Leave this place out, and copy the text into a new post.";

/** Asked again soon, and a person once that has gone on for too long. */
const late = (since: Date, reason: string): SendResult =>
  Date.now() - since.getTime() < PATIENCE
    ? { kind: "running" }
    : { kind: "unclear", reason };

/** The publication, as Masthead has made it. */
async function publicationOf(
  id: string,
): Promise<PublicationDocument | undefined> {
  const [document] = await switchboard().client.read.getMany([id]);
  if (!Publication.utils.isDocumentOfType(document)) return undefined;
  const driveId = madeFor(document) as DriveId | undefined;
  const found = driveId && (await findPublication(driveId));
  return found?.header.id === id ? found : undefined;
}

/** The link of the main post, for a copy that points to it. */
function linkOfMain(
  { role }: Copy,
  rows: readonly Row[],
  copies: readonly SealedRow[],
): string | null {
  if (!pointsToMain(role)) return null;
  const named = new Map(copies.map((one) => [one.id, one]));
  const row = rows.find((one) => {
    const sealed = named.get(one.copy_id ?? "");
    return sealed && (JSON.parse(sealed.copy) as Copy).role === "MAIN";
  });
  if (row?.state !== "known" || row.result === null) return null;
  const result = JSON.parse(row.result) as Known;
  return (result.kind === "sent" && result.url) || null;
}

const SLOW =
  "Masthead couldn't put the article on the blog. Ask whoever looks after your workspace to look at Masthead's log, and then send it again.";
const HIDDEN =
  "The blog doesn't show the article yet. Ask whoever looks after your workspace to look at Masthead's log, and then send it again.";

type Article = Parameters<BlogPlace["publish"]>[0];

export function createBlogPlace(parts: PlaceParts): BlogPlace {
  const { ledger, shelf, directory, articles, site, base } = parts;
  const { limits = LIMITS } = parts;

  /** Puts the article where readers find it, and gives the blog that has it. */
  async function show(article: Article): Promise<SendResult | { blog: Blog }> {
    const { postId, publicationId, copy, since } = article;
    const rows = await ledger.rowsOf(postId);
    const row = rows.find(({ channel_id }) => channel_id === BLOG);
    if (!row || row.off_at !== null) return refused(TAKEN_OFF);
    const publication = await publicationOf(publicationId);
    // Maybe only for a moment, so it is no answer.
    if (!publication) throw new Error("The publication can't be found");
    if (!isSwitchedOn(publication)) {
      // Only what readers never had is certainly not out.
      const placed = await shelf.ofPost(postId);
      return placed?.copy_id === row.copy_id
        ? { kind: "unclear", reason: OFF }
        : refused(OFF);
    }
    const { slug } = copy.facts;
    const blogSlug = publication.state.global.slug;
    if (!slug || !blogSlug || row.copy_id === null) {
      return refused(NO_ADDRESS);
    }
    const there = await shelf.bySlug(publicationId, slug);
    if (there && there.post_id !== postId) return refused(TAKEN);

    const { round, copy_id } = row;
    await shelf.put({
      ...{ post_id: postId, publication_id: publicationId, copy },
      ...{ drive_id: driveOf(publication), round, copy_id, slug },
      blog_slug: blogSlug,
      main_url: linkOfMain(copy, rows, await ledger.copiesOf(postId, round)),
      out_at: since.toISOString(),
    });
    await directory.add(publicationId, driveOf(publication));
    directory.forget(publicationId);
    // As a reader would come to it.
    const blog = await articles.blog(blogSlug);
    const found = blog && (await articles.one(blog, slug));
    return blog && found?.title === copy.title ? { blog } : late(since, HIDDEN);
  }

  /** Why a site of one's own doesn't show the article, if it doesn't. */
  async function troubleAtSite(
    postId: string,
    url: string,
  ): Promise<string | undefined> {
    // Loaded before the call, it could keep "not found" for a while.
    if (!(await site.hasCalled(postId))) {
      return "Masthead hasn't reached it yet.";
    }
    return site.troubleAt(url);
  }

  return {
    async publish(article) {
      const { postId, copy, since } = article;
      let shown: Awaited<ReturnType<typeof show>>;
      try {
        shown = await within(show(article), limits.step);
      } catch (error) {
        // The publisher asks again, but not for ever.
        if (late(since, SLOW).kind === "running") throw error;
        logFailure(`Article ${postId} can't be put on the blog`, error);
        return late(since, SLOW);
      }
      if ("kind" in shown) return shown;
      const { blog } = shown;
      const url = articleUrl(blog, copy.facts.slug ?? "", base());
      try {
        await within(site.tell(postId), limits.step);
      } catch (error) {
        logFailure(`Article ${postId}: its site isn't told`, error);
      }
      if (blog.siteAddress === null) {
        // Readers have it since then, whenever somebody asks.
        return { kind: "sent", url, at: since.toISOString() };
      }
      const trouble = await within(
        troubleAtSite(postId, url),
        limits.look,
      ).catch(() => "It doesn't answer.");
      if (trouble === undefined) return { kind: "sent", url };
      return late(
        since,
        `The article is out, but your site doesn't show it at ${url}. ${trouble} See to the site and send it again, or say that it is there.`,
      );
    },
  };
}
