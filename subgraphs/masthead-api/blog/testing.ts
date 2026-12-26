/**
 * A newsroom whose blog is the real one: the real tables, source, place and
 * routes, on the publisher's world of `../publishing/testing.ts`.
 */
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { Publication } from "../../../document-models/publication/index.js";
import { testDatabase } from "../testing.js";
import { createWorld } from "../publishing/testing.js";
import { createArticles } from "./articles.js";
import { createDirectory } from "./directory.js";
import { createNames } from "./names.js";
import { createBlogPlace, type SiteParts } from "./place.js";
import { createShelf } from "./shelf.js";
import { createSites } from "./sites.js";

export const SWITCHBOARD =
  "https://switchboard.example/api/@froid1911/masthead";
export const BLOGS = `${SWITCHBOARD}/blog`;
export const MEDIA = `${SWITCHBOARD}/media`;

export type BlogWorld = Awaited<ReturnType<typeof createBlogWorld>>;

/** A site that isn't there: articles live on the built-in pages. */
export const NO_SITE: SiteParts = {
  tell: () => Promise.resolve(),
  hasCalled: () => Promise.resolve(false),
  troubleAt: () => Promise.resolve(undefined),
};

export async function createBlogWorld() {
  const world = await createWorld();
  const { publicationId, driveId } = world;

  /** The site of one's own, if the test sets one. */
  const own: { address: string | null; site: SiteParts } = {
    address: null,
    site: NO_SITE,
  };
  const shelf = createShelf(testDatabase);
  const sites = createSites(testDatabase);
  const directory = createDirectory({
    relationalDb: testDatabase,
    names: createNames(testDatabase),
    sites: {
      ...sites,
      of: async (id) => {
        const site = await sites.of(id);
        const none = { publication_id: id, refresh_url: null, secret: null };
        return { ...none, ...site, address: own.address };
      },
    },
  });
  const articles = createArticles({ shelf, directory, mediaBase: () => MEDIA });
  const place = createBlogPlace({
    limits: { step: 2000, look: 50 },
    ...{ ledger: world.ledger, shelf, directory, articles, base: () => BLOGS },
    site: {
      tell: (id) => own.site.tell(id),
      hasCalled: (id) => own.site.hasCalled(id),
      troubleAt: (address) => own.site.troubleAt(address),
    },
  });
  world.parts.blog = () => place;

  return {
    ...world,
    ...{ own, shelf, directory, articles, place },
    /** Those of the world that change what they return. */
    get publisher() {
      return world.publisher;
    },
    restart: () => world.restart(),
    /** As after a write of the API's, which the tests' own writes aren't. */
    enable: async (id: string, enabled: boolean) => {
      await world.enable(id, enabled);
      directory.forget(publicationId);
    },
    change: async (update: { slug?: string; name?: string }) => {
      const { slug } = world.api.publication(driveId);
      if (update.slug) {
        await createNames(testDatabase).leave(publicationId, slug);
      }
      const action = Publication.actions.updateSettings(update);
      await world.api.write(publicationId, action);
      directory.forget(publicationId);
    },
    /** The blog as a reader finds it. */
    async blog() {
      const { slug } = world.api.publication(driveId);
      return articles.blog(slug ?? "");
    },
  };
}

/**
 * Serves node routes on a port of this computer, as the Switchboard does, and
 * asks for an address of its. The name in the path is the route's last part.
 */
export async function serve(
  handler: (
    request: IncomingMessage,
    response: ServerResponse,
    name: string,
  ) => Promise<void>,
) {
  const failures: unknown[] = [];
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    const name = decodeURIComponent(pathname.split("/").at(-1) ?? "");
    handler(request, response, name).catch((error: unknown) => {
      failures.push(error);
      response.destroy();
    });
  });
  await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    failures,
    /** How many are connected. */
    connected: () =>
      new Promise<number>((go) => {
        server.getConnections((_, count) => go(count));
      }),
    /** What a stranger gets for the public address. */
    get: (address: string, options: RequestInit = {}) =>
      fetch(
        `http://127.0.0.1:${port}/${encodeURIComponent(address.split("/").at(-1) ?? "")}`,
        options,
      ),
    stop() {
      server.closeAllConnections();
      return new Promise((go) => server.close(go));
    },
  };
}
