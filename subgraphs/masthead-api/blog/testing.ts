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
import { up } from "../../../processors/post-index/migrations.js";
import { shareIndex } from "../../../processors/post-index/queries.js";
import type { DB } from "../../../processors/post-index/schema.js";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { testDatabase } from "../testing.js";
import { createWorld } from "../publishing/testing.js";
import { createArticles } from "./articles.js";
import { createBlogPlace, type SiteParts } from "./place.js";
import { createShelf } from "./shelf.js";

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

  const index = (await testDatabase.createNamespace(
    `index_${publicationId}`,
  )) as unknown as IRelationalDb<DB>;
  await up(index);
  shareIndex(index);
  /** What the processor does after every change of the publication. */
  const reindex = async () => {
    const { slug, name } = world.api.publication(driveId);
    const row = { slug, name, updated_at: new Date().toISOString() };
    await index
      .insertInto("publications")
      .values({ id: publicationId, drive_id: driveId, ...row })
      .onConflict((clash) => clash.column("id").doUpdateSet(row))
      .execute();
  };
  await reindex();

  /** The site of one's own, if the test sets one. */
  const own: { address: string | null; site: SiteParts } = {
    address: null,
    site: NO_SITE,
  };
  const shelf = createShelf(testDatabase);
  const articles = createArticles({
    shelf,
    siteAddressOf: () => Promise.resolve(own.address),
    mediaBase: () => MEDIA,
  });
  const place = createBlogPlace({
    limits: { step: 2000, look: 50 },
    ...{ ledger: world.ledger, shelf, articles, base: () => BLOGS },
    site: {
      tell: (id) => own.site.tell(id),
      hasCalled: (id) => own.site.hasCalled(id),
      troubleAt: (address) => own.site.troubleAt(address),
    },
  });
  world.parts.blog = () => place;

  return {
    ...world,
    ...{ index, reindex, own, shelf, articles, place },
    /** Those of the world that change what they return. */
    get publisher() {
      return world.publisher;
    },
    restart: () => world.restart(),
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
