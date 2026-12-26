/**
 * Puts the blog together, once for the Switchboard: its routes, the source of
 * the public subgraph, the publisher's place, and the calls to sites.
 */
import type { BaseSubgraph } from "@powerhousedao/reactor-api";
import { articleUrl } from "../../../lib/blog/links.js";
import { setArticlesSource } from "../../../lib/blog/source.js";
import { shareLookAgain } from "../../../processors/post-index/queries.js";
import { logFailure } from "../errors.js";
import { findPublication, type DriveId } from "../permissions/find.js";
import { setBlogPlace } from "../publishing/blog.js";
import { ledgerOf, mediaBaseOf } from "../publishing/runtime.js";
import { createArticles } from "./articles.js";
import { createCalls, type Calls, type CallsParts } from "./calls.js";
import { createDirectory } from "./directory.js";
import { mediaHandler } from "./media.js";
import { createNames } from "./names.js";
import { pageRoutes } from "./pages.js";
import { createBlogPlace } from "./place.js";
import { createShelf } from "./shelf.js";
import { createSites } from "./sites.js";

type Host = Pick<BaseSubgraph, "relationalDb" | "http">;

/** Where the built-in blogs live, without a slash at the end. */
export const blogBaseOf = ({ http }: Pick<Host, "http">): string =>
  `${http.baseUrl}/blog`;

interface Running {
  calls: Calls;
  forget: (publicationId: string) => void;
  end: () => Promise<void>;
}
const KEY = Symbol.for("masthead.blog");
/** Kept on `globalThis`, so that a reload of the code ends the old one. */
const holder = globalThis as { [KEY]?: Running };

/** Opens the blog to readers. What was out before is there at once. */
export async function startBlog(
  host: Host,
  parts: Pick<CallsParts, "send" | "look"> = {},
): Promise<void> {
  await stopBlog();
  const { relationalDb, http } = host;
  const base = () => blogBaseOf(host);
  const shelf = createShelf(relationalDb);
  const sites = createSites(relationalDb);
  const names = createNames(relationalDb);
  const directory = createDirectory({ relationalDb, sites, names });
  const ledger = ledgerOf(host);
  const calls = createCalls({
    ...{ relationalDb, shelf, directory, sites, base, ...parts },
  });
  const mediaBase = () => mediaBaseOf(host);
  const articles = createArticles({ shelf, directory, mediaBase });
  setArticlesSource(articles);
  setBlogPlace(
    createBlogPlace({ ledger, shelf, directory, articles, site: calls, base }),
  );
  // After each write of the API's, and each operation that the index sees.
  const forgetNoMore = shareLookAgain(directory.forget);

  const method = ["GET", "HEAD"] as const;
  const file = mediaHandler({ shelf, directory, ledger });
  const routes = [
    // By itself, so that a video that nobody watches to its end is no error.
    http.nodeRoute({
      ...{ method: [...method], path: "media/:name", auth: "public" },
      handler: (request, response, { params }) =>
        file(request, response, params.name),
    }),
    // The first that fits counts, so an article's address comes after the feeds.
    ...pageRoutes({ articles, base }).map(({ path, handler }) =>
      http.route({
        ...{ method: [...method], path, auth: "public", body: "none" },
        handler,
      }),
    ),
  ];
  holder[KEY] = {
    calls,
    forget: directory.forget,
    end: async () => {
      forgetNoMore();
      for (const route of routes) route.dispose();
      setArticlesSource(null);
      setBlogPlace(undefined);
      await calls.stop();
    },
  };
}

export async function stopBlog(): Promise<void> {
  const running = holder[KEY];
  holder[KEY] = undefined;
  await running?.end();
}

// ── telling a site ────────────────────────────────────────────────────────

/** Nobody waits for a site, and its trouble is no trouble of the caller's. */
const aside = (tell: (calls: Calls) => Promise<void>): void => {
  const calls = holder[KEY]?.calls;
  if (!calls) return;
  tell(calls).catch((error: unknown) =>
    logFailure("A site isn't told of a change", error),
  );
};

/** After something has happened to a post's article. Hold no lock. */
export const tellSite = (postId: string): void =>
  aside((calls) => calls.tell(postId));

/** After the blog or its site has moved, or the blog was switched on or off. */
export function tellSiteOfBlog(publicationId: string): void {
  holder[KEY]?.forget(publicationId);
  aside((calls) => calls.changed(publicationId));
}

/** What sites have missed while the Switchboard was down. */
export const settleSites = (): void => aside((calls) => calls.settle());

// ── for the API ───────────────────────────────────────────────────────────

/** The address of a post's article, if readers see it. */
export async function addressOnBlog(
  host: Host,
  postId: string,
): Promise<string | undefined> {
  const placed = await createShelf(host.relationalDb).outOfPost(postId);
  const publication =
    placed && (await findPublication(placed.drive_id as DriveId));
  const slug = publication?.state.global.slug;
  if (!placed || !slug) return undefined;
  const site = await createSites(host.relationalDb).of(placed.publication_id);
  const blog = { slug, siteAddress: site?.address ?? null };
  return articleUrl(blog, placed.slug, blogBaseOf(host));
}
