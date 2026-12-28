/**
 * For the tests of the index: posts and publications built with their reducers,
 * and a Switchboard that holds them, their places and their marks.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { testOperation } from "@powerhousedao/shared/processors/testing";
import type { Action, PHDocument } from "document-model";
import type { KyselyPlugin } from "kysely";
import { fingerprint } from "../../document-models/post/fingerprint.js";
import { Post } from "../../document-models/post/index.js";
import { Publication } from "../../document-models/publication/index.js";
import { introduce } from "../../subgraphs/masthead-api/permissions/switchboard.js";
import { Permissions } from "../../subgraphs/masthead-api/testing-permissions.js";
import { PostIndex } from "./processor.js";
import type { DB } from "./schema.js";
import { createDatabase } from "./testing-database.js";

export const AUTHOR = `0x${"b3".repeat(20)}`;
export const EDITOR = `0x${"e2".repeat(20)}`;
export const RULES = {
  requiredApprovals: 1,
  allowSelfApproval: false,
  reviewers: [EDITOR],
};
const at = (time = "2027-01-01T08:00:00.000Z") => ({
  by: { id: AUTHOR },
  at: time,
});

const DRIVE = "powerhouse/document-drive";

type AnyReducer = (document: any, action: Action) => any;

/** Runs the actions, and fails on one that the reducer refuses. */
export function apply<TDocument extends PHDocument>(
  reducer: AnyReducer,
  document: TDocument,
  ...actions: Action[]
): TDocument {
  return actions.reduce((current, action) => {
    const next = reducer(current, action) as TDocument;
    const error = next.operations[action.scope]?.at(-1)?.error;
    if (error) throw new Error(`${action.type}: ${error}`);
    return next;
  }, document);
}

/** A real P-256 key: the factory reads it. Nobody signs with it. */
export const KEY = "did:key:zDnaej5Nuck99wEyTeGWpjz56MtYj4XLQW3X3DSDyPQUcjRXB";

/** A database that answers each query a little late. */
const answersLate: KyselyPlugin = {
  transformQuery: ({ node }) => node,
  transformResult: async ({ result }) => {
    await new Promise((go) => setTimeout(go, Math.random() * 3));
    return result;
  },
};

export async function createIndex({
  isSignedIn = true,
  driveId = "system-drive",
  sweepEvery = 60 * 60_000,
  waits = [1, 2, 3],
  soon = 20,
  limit = 5_000,
  late = false,
} = {}) {
  const permissions = new Permissions();
  const documents = new Map<string, PHDocument>();
  const links = new Set<string>();
  /** What was taken out of its drive, as the drive's log says. */
  const unlinked = new Set<string>();
  const read = {
    getOperations: (driveId: string) =>
      Promise.resolve({
        results: [...unlinked]
          .map((link) => link.split(">"))
          .filter(([from]) => from === driveId)
          .map(([, targetId]) => ({
            action: {
              type: "REMOVE_RELATIONSHIP",
              input: { targetId, relationshipType: "child" },
            },
          })),
      }),
  };
  const introduceAll = () =>
    introduce({
      host: { key: KEY, address: null },
      client: { read } as never,
      authorization: {} as never,
      permissions,
    });
  if (isSignedIn) introduceAll();
  else introduce({ authorization: undefined, permissions: undefined });

  const db: IRelationalDb = createDatabase();
  const namespace = PostIndex.getNamespace(driveId);
  const store = await db.createNamespace<DB>(namespace);
  /** What is deleted, as the reactor says. */
  const gone = new Set<string>();
  /** What the reactor can't find at the moment, and doesn't say why. */
  const hidden = new Set<string>();
  const reactor = {
    documents: {
      getMany: <TDocument extends PHDocument>(ids: string[]) =>
        Promise.resolve(
          ids.flatMap((id) =>
            hidden.has(id) || gone.has(id) ? [] : (documents.get(id) ?? []),
          ) as TDocument[],
        ),
      exists: (ids: string[], existence: string) =>
        Promise.resolve(
          ids.map(
            (id) =>
              existence === "IncludingDeleted" ||
              !(hidden.has(id) || gone.has(id)),
          ),
        ),
      get: <TDocument extends PHDocument>(id: string) =>
        hidden.has(id)
          ? Promise.reject(new Error(`Document not found: ${id}`))
          : Promise.resolve({
              state: { document: { isDeleted: gone.has(id) } },
            } as unknown as TDocument),
    },
    relations: {
      hasRelationship: (source: string, target: string) =>
        Promise.resolve(links.has(`${source}>${target}`)),
    },
  };
  const answered = late
    ? (store.withPlugin(answersLate) as typeof store)
    : store;
  const processor = new PostIndex(namespace, {}, answered, driveId, reactor, {
    sweepEvery,
    waits,
    soon,
    limit,
  });
  await processor.initAndUpgrade();

  let ordinal = 0;
  /** An operation on a document, as the host delivers it. */
  function operation(
    documentId: string,
    type: string,
    { scope = "global", input = {} }: { scope?: string; input?: object } = {},
  ) {
    const documentType =
      documents.get(documentId)?.header.documentType ?? DRIVE;
    ordinal += 1;
    return testOperation({
      documentId,
      documentType,
      type,
      scope,
      input,
      index: ordinal,
    });
  }
  const created = (id: string) =>
    operation(id, "UPGRADE_DOCUMENT", { scope: "document" });
  const linked = (driveId: string, id: string) =>
    operation(driveId, "ADD_RELATIONSHIP", {
      scope: "document",
      input: { sourceId: driveId, targetId: id, relationshipType: "child" },
    });

  /** As the API leaves a document it has made. */
  async function close(id: string) {
    await permissions.setDocumentProtection(id, true);
    await permissions.setDocumentOwner(id, KEY);
    await permissions.grantPermission(id, KEY, "READ", KEY);
  }

  /** Makes a document known, as the API does: marked, then put in its drive. */
  async function add(
    document: PHDocument,
    {
      marked = true,
      parent,
    }: { marked?: boolean; parent?: string | null } = {},
  ) {
    const { id } = document.header;
    documents.set(id, document);
    if (marked) await close(id);
    const driveId =
      parent === undefined
        ? (document.state as unknown as { global: { driveId: string } }).global
            .driveId
        : parent;
    if (driveId) links.add(`${driveId}>${id}`);
    await processor.onOperations([created(id)]);
  }

  /** Changes a document, and delivers what changed. */
  async function change(id: string, ...actions: Action[]) {
    const before = documents.get(id)!;
    const reducer = (
      before.header.documentType === Post.documentModel.global.id
        ? Post.reducer
        : Publication.reducer
    ) as AnyReducer;
    documents.set(id, apply(reducer, before, ...actions));
    await processor.onOperations(
      actions.map((action) => operation(id, action.type)),
    );
  }

  return {
    db,
    store,
    processor,
    reactor,
    permissions,
    documents,
    links,
    unlinked,
    gone,
    hidden,
    introduceAll,
    close,
    operation,
    created,
    linked,
    add,
    change,
    posts: () => store.selectFrom("posts").selectAll().orderBy("id").execute(),
  };
}

export function newPublication(
  id: string,
  driveId: string,
  { name = "The Daily", slug = "the-daily" } = {},
) {
  const document = Publication.utils.createDocument();
  document.header.id = id;
  Object.assign(document.state.global, { driveId, name, slug });
  return document;
}

export function newPost(
  id: string,
  { publicationId = "pub-1", driveId = "drive-1", title = "Hello" } = {},
) {
  const document = apply(
    Post.reducer as AnyReducer,
    Post.utils.createDocument(),
    Post.actions.setUp({
      publicationId,
      driveId,
      title,
      status: "DRAFT",
      ...at(),
    }),
  );
  document.header.id = id;
  return document;
}

/** A text, a main place on the blog and a teaser five minutes after it. */
export const written = (slug = "hello") => [
  Post.actions.editContent({ body: "Text.", slug, ...at() }),
  Post.actions.setDestinations({
    destinations: [
      { channelId: "blog", role: "MAIN", delayMinutes: 0 },
      {
        channelId: "mastodon",
        role: "TEASER",
        text: "Read {link}",
        delayMinutes: 5,
      },
    ],
    ...at(),
  }),
];

export const scheduled = (slotAt: string, slotId?: string) =>
  Post.actions.schedule({ slotAt, slotId, ...at() });

/** Submit and approve the post as it is in `document`, after `written`. */
export function approval(document: PHDocument, when?: string) {
  const after = apply(
    Post.reducer as AnyReducer,
    document,
    Post.actions.submit(at()),
  );
  const contentHash = fingerprint(
    (after as ReturnType<typeof newPost>).state.global,
  );
  return [
    Post.actions.submit(at()),
    Post.actions.review({
      id: "review-1",
      verdict: "APPROVE",
      contentHash,
      rules: RULES,
      by: { id: EDITOR },
      at: when ?? "2027-01-01T08:00:00.000Z",
    }),
  ];
}

export const contentHashOf = (document: PHDocument) =>
  fingerprint((document as ReturnType<typeof newPost>).state.global);
