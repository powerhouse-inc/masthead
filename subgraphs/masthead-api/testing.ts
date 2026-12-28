/**
 * A Switchboard in memory, for the tests of the API. The subgraph, its GraphQL
 * schema, the reducers and what a policy lets people read are the real ones.
 * Documents and grants live in maps, and the caller is the last argument of
 * `run`:
 *
 *     const api = createTestApi();
 *     const { driveId } = await api.create(PEOPLE.admin);
 *     api.publication(driveId).slug;
 *
 * `createNewsroom` goes one step further: a publication with a member in every
 * role. To make the permission service fail, spy on `api.permissions`; to make a
 * write fail or race with another one, use `api.beforeNextWrite`. What somebody
 * does past the API is in `api.doors`.
 *
 * It lets every write through, whoever signs it. What the reactor would refuse
 * is a matter for the other base, `testing-reactor.ts`.
 */
import type { IReactorClient } from "@powerhousedao/reactor";
import {
  createSchema,
  type AuthorizationPolicy,
  type SubgraphArgs,
} from "@powerhousedao/reactor-api";
import { documentModels as groupModels } from "@powerhousedao/reactor-group";
import {
  ConnectionV1,
  WorkflowV1,
} from "@powerhousedao/workflow/document-models";
import {
  driveDocumentModelModule,
  driveDocumentType,
  type DocumentDriveDocument,
} from "@powerhousedao/shared/document-drive";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import {
  createAction,
  decide,
  documentFromCreation,
  headNewDocument,
  referencedGroupIds,
  type Action,
  type AuthSubject,
  type CreateDocumentAction,
  type DocumentModelModule,
  type GlobalStateOf,
  type PHDocument,
  type PHGroupState,
} from "document-model";
import type * as GraphQL from "graphql";
import { createRequire } from "node:module";
import { documentModels } from "../../document-models/document-models.js";
import type { Publication } from "../../document-models/publication/index.js";
import { keepAcceptedIn } from "./accepted.js";
import { MastheadApiSubgraph } from "./index.js";
import { madeFor } from "./permissions/create.js";
import { testPermissions } from "./permissions/enforcement.js";
import { introduce, type Switchboard } from "./permissions/switchboard.js";
import {
  authorization,
  doorsOf,
  moment,
  Permissions,
} from "./testing-permissions.js";

/** The copy that built the schema. Vitest gives `import` another one. */
const { getNamedType, graphql, isObjectType } = createRequire(import.meta.url)(
  "graphql",
) as typeof GraphQL;

/** Wallet addresses. The first three are members in a newsroom. */
export const PEOPLE = {
  admin: `0x${"a1".repeat(20)}`,
  editor: `0x${"e2".repeat(20)}`,
  author: `0x${"b3".repeat(20)}`,
  /** May open the drive, and isn't a member. */
  reader: `0x${"c4".repeat(20)}`,
  /** Signed in, with no access to the drive. */
  stranger: `0x${"d5".repeat(20)}`,
} as const;

/** What creating a publication takes, besides something random. */
export const NEW = {
  name: "The Daily",
  timezone: "Europe/Berlin",
  language: "en",
  me: { name: "Ada" },
};

/** What comes back. */
export interface Created {
  driveId: string;
  address: string;
  publicationId: string;
}

/** Pages are short, so code that reads only the first one fails its test. */
const PAGE = 2;

type Database = ReturnType<typeof createTestRelationalDb>;
let database: Database | undefined;

/**
 * The Switchboard's database, for the API's own tables. All tests of a file
 * share one, which starts once it is needed: each publication has rows of its
 * own.
 */
export const testDatabase = {
  createNamespace: (name: string) =>
    (database ??= createTestRelationalDb()).createNamespace(name),
} as unknown as Database;

const databases = new WeakMap<object, Database>();
let count = 0;

/**
 * The same, but with tables that only this Switchboard has. Two in one file
 * would share the addresses otherwise. One that starts again has the same
 * permission tables, and goes on with these.
 */
export function databaseOf(permissions: Permissions): Database {
  const known = databases.get(permissions);
  if (known) return known;
  const suffix = `_${++count}`;
  const own = {
    createNamespace: (name: string) =>
      testDatabase.createNamespace(`${name}${suffix}`),
  } as unknown as Database;
  databases.set(permissions, own);
  return own;
}

const MODELS = [
  driveDocumentModelModule,
  ...groupModels,
  ConnectionV1,
  WorkflowV1,
  ...documentModels,
] as unknown as DocumentModelModule[];

const modelFor = (type: string) => {
  const model = MODELS.find(
    ({ documentModel }) => documentModel.global.id === type,
  );
  if (!model) throw new Error(`No document model ${type}`);
  return model;
};

/** Documents, and the client halves that a resolver gets. */
class Store {
  /** What the next write builds on. */
  private readonly written = new Map<string, PHDocument>();
  /** How many operations each has in each scope. */
  private readonly revisions = new Map<string, Record<string, number>>();
  /** What reads see, a moment after the write. */
  readonly documents = new Map<string, PHDocument>();
  private readonly deleted = new Map<string, PHDocument>();
  /** Under how many documents each one hangs, and which. */
  readonly parents = new Map<string, Set<string>>();
  /** What hangs under each document, the oldest first. */
  private readonly children = new Map<string, Set<string>>();
  /** Documents whose own policy hides them from the Switchboard. */
  readonly hidden = new Set<string>();
  /** Runs once, just before the next write. */
  interrupt?: (documentId: string) => unknown;
  /** Runs just before every write. */
  watch?: (documentId: string) => unknown;

  /** Puts a document in place, as someone who may write to the drive could. */
  add(document: PHDocument, parentId?: string) {
    const { id } = document.header;
    this.written.set(id, document);
    this.documents.set(id, document);
    if (parentId !== undefined) this.link(parentId, id);
  }

  link(parentId: string, id: string) {
    this.parents.set(id, (this.parents.get(id) ?? new Set()).add(parentId));
    this.children.set(
      parentId,
      (this.children.get(parentId) ?? new Set()).add(id),
    );
  }

  unlink(parentId: string, id: string) {
    this.parents.get(id)?.delete(parentId);
    this.children.get(parentId)?.delete(id);
  }

  isIn = (id: string, parentId: string) =>
    this.parents.get(id)?.has(parentId) ?? false;

  readonly read = {
    get: async (id: string, view?: { subject?: AuthSubject }) => {
      await moment();
      return this.seenBy(this.deleted.get(id) ?? this.known(id), view?.subject);
    },
    getMany: async (ids: string[], view?: { subject?: AuthSubject }) => {
      await moment();
      return ids
        .flatMap((id) => this.documents.get(id) ?? [])
        .map((document) => this.seenBy(document, view?.subject));
    },
    resolveIdOrSlug: async (id: string) => {
      await moment();
      return this.known(id).header.id;
    },
    find: async (
      search: { ids?: string[]; parentId?: string; type?: string },
      _view?: unknown,
      paging?: { limit: number },
    ) => {
      await moment();
      const { ids, parentId, type } = search;
      const isOfType = ({ header }: PHDocument) =>
        type === undefined || header.documentType === type;
      if (ids) {
        // Not by `getMany`: a test that counts or stops calls has this one.
        const found = ids.flatMap((id) => this.documents.get(id) ?? []);
        return {
          results: found
            .map((document) => this.seenBy(document, undefined))
            .filter(isOfType),
        };
      }
      if (parentId !== undefined) {
        // As the reactor does: it takes the first so many children, whatever
        // their type, and doesn't say that there are more.
        const children = [...(this.children.get(parentId) ?? [])]
          .slice(0, paging?.limit ?? PAGE)
          .map((id) => this.known(id));
        return { results: children.filter(isOfType) };
      }
      const all = [...this.documents.values()].filter(isOfType);
      const page = (from: number): object => ({
        results: all.slice(from, from + PAGE),
        ...(from + PAGE < all.length && {
          next: () => Promise.resolve(page(from + PAGE)),
        }),
      });
      return page(0);
    },
    getIncomingRelationships: async (id: string) => {
      await moment();
      const parents = [...(this.parents.get(id) ?? [])];
      return {
        // A parent can hide, but it counts.
        results: parents
          .filter((parent) => !this.hidden.has(parent))
          .map((parent) => this.known(parent)),
        options: { cursor: "0", limit: parents.length },
      };
    },
    /** Nobody signs anything here, so there is nothing to tell from a log. */
    getOperations: async (
      id: string,
      { scopes: [scope] = [] }: { scopes?: string[] } = {},
      {
        sinceRevision,
        actionTypes: filtered,
      }: { sinceRevision?: number; actionTypes?: string[] } = {},
    ) => {
      await moment();
      const written = this.revisions.get(id)?.[scope] ?? 0;
      // But it does say whether there is more.
      const isLate = sinceRevision !== undefined && written > sinceRevision;
      const creation = {
        index: 0,
        action: { type: "CREATE_DOCUMENT", input: {} },
      };
      const isWhole = !filtered && sinceRevision === undefined;
      if (isWhole && scope === "document" && this.documents.has(id)) {
        return { results: [creation] };
      }
      return { results: isLate ? [{}] : [] };
    },
    newDocument: async (type: string, options?: { name?: string }) => {
      await moment();
      return headNewDocument(modelFor(type), options, "v2-required", {
        "base-reducer": 3,
      });
    },
  };

  /** The reactor's own look at the documents. */
  readonly view = { get: (id: string) => this.read.get(id) };

  /** The index of what hangs under what. */
  readonly relations = {
    getIncoming: async (id: string) => {
      await moment();
      const parents = [...(this.parents.get(id) ?? [])];
      return {
        results: parents.map((sourceId) => ({ sourceId, targetId: id })),
      };
    },
    getOutgoing: async (
      id: string,
      _types: string[],
      { cursor }: { cursor: string },
    ) => {
      await moment();
      const from = Number(cursor);
      const all = [...(this.children.get(id) ?? [])];
      return {
        results: all
          .slice(from, from + PAGE)
          .map((targetId) => ({ sourceId: id, targetId })),
        ...(from + PAGE < all.length && { nextCursor: String(from + PAGE) }),
      };
    },
  };

  readonly write = {
    execute: async (id: string, _branch: string, actions: Action[]) => {
      const { interrupt } = this;
      this.interrupt = undefined;
      await interrupt?.(id);
      await this.watch?.(id);
      return this.run(id, actions);
    },
    executeBatch: async ({
      jobs,
    }: {
      jobs: { key: string; documentId: string; actions: Action[] }[];
    }) => {
      const receipts: Record<string, object> = {};
      for (const { key, documentId, actions } of jobs) {
        const handle = await this.write.execute(documentId, "main", actions);
        receipts[key] = await handle.readable;
      }
      return { readable: Promise.resolve(receipts) };
    },
    isDocumentIdTaken: async (id: string) => {
      await moment();
      return this.written.has(id);
    },
    deleteDocument: (id: string) => {
      const type = "DELETE_DOCUMENT";
      const action = createAction(
        type,
        { documentId: id },
        undefined,
        undefined,
        "document",
      );
      return Promise.resolve(this.run(id, [action]));
    },
    create: (document: PHDocument) => {
      this.written.set(document.header.id, document);
      return Promise.resolve(this.handle(document, []));
    },
    addRelationship: (parentId: string, id: string) => {
      this.link(parentId, id);
      return Promise.resolve(this.handle(this.known(parentId), []));
    },
    evaluateActions: (
      id: string,
      _branch: string,
      candidates: { scope: string; type: string; input: unknown }[],
      subject: AuthSubject,
    ) =>
      Promise.resolve({
        evaluations: candidates.map(({ scope, type, input }) => ({
          decision: this.decides(this.known(id), subject, {
            verb: "execute",
            scope,
            operation: type,
            input,
          }),
        })),
      }),
  };

  /** Applies the actions as a reactor does that lets everybody do anything. */
  private run(id: string, actions: Action[]) {
    const outcomes: object[] = [];
    for (const action of actions) {
      if (action.type === "CREATE_DOCUMENT") {
        this.written.set(
          id,
          documentFromCreation(action as CreateDocumentAction),
        );
        outcomes.push({ kind: "applied" });
        continue;
      }
      const document = this.written.get(id);
      if (!document) throw new Error(`No document ${id}`);
      if (action.type === "UPGRADE_DOCUMENT") {
        const { initialState } = action.input as {
          initialState: PHDocument["state"];
        };
        this.written.set(id, {
          ...document,
          state: initialState,
          initialState,
        });
        outcomes.push({ kind: "applied" });
        continue;
      }
      if (action.type === "DELETE_DOCUMENT") {
        const about = { ...document.state.document, isDeleted: true };
        const state = { ...document.state, document: about };
        this.written.set(id, { ...document, state });
        outcomes.push({ kind: "applied" });
        continue;
      }
      const { reducer } = modelFor(document.header.documentType);
      const next = reducer(document, action);
      const error = next.operations[action.scope]?.at(-1)?.error;
      // As in a reactor: a rejected action changes nothing, and its outcome
      // has the message only, without the declared error's name.
      if (error) outcomes.push({ kind: "reducer-error", message: error });
      else {
        this.written.set(id, next);
        outcomes.push({ kind: "applied" });
      }
    }
    const document = this.written.get(id) as PHDocument;
    const revision = { ...this.revisions.get(id) };
    for (const { scope } of actions) {
      revision[scope] = (revision[scope] ?? 0) + 1;
    }
    this.revisions.set(id, revision);
    const counted = { ...document, header: { ...document.header, revision } };
    this.written.set(id, counted);
    return this.handle(counted, outcomes);
  }

  /** Without the content, if its policy doesn't let them read that. */
  private seenBy(document: PHDocument, subject?: AuthSubject) {
    if (!subject || this.lets(document, subject)) return document;
    const { auth, document: about } = document.state;
    return { ...document, state: { auth, document: about } };
  }

  private lets = (document: PHDocument, subject: AuthSubject) =>
    this.decides(document, subject, { verb: "read", scope: "global" }) ===
    "allow";

  /** What the document's policy says, with the reactor's own evaluation. */
  private decides(
    document: PHDocument,
    subject: AuthSubject,
    request: {
      verb: "read" | "execute";
      scope: string;
      operation?: string;
      input?: unknown;
    },
  ) {
    const { auth } = document.state;
    const groups = Object.fromEntries(
      referencedGroupIds(auth.grants).map((id) => [
        id,
        (this.known(id).state as unknown as { global: PHGroupState }).global,
      ]),
    );
    const { global } = document.state as { global?: unknown };
    return decide(auth, subject, request, groups, {
      scopeState: global,
      actionInput: request.input,
    });
  }

  private known(id: string): PHDocument {
    const document = this.documents.get(id);
    if (!document) throw new Error(`No document ${id}`);
    return document;
  }

  /** Puts it where reads see it. Only `get` still finds a deleted one. */
  private publish(document: PHDocument) {
    const { id } = document.header;
    const [to, from] = document.state.document.isDeleted
      ? [this.deleted, this.documents]
      : [this.documents, this.deleted];
    from.delete(id);
    to.set(id, document);
  }

  private handle(document: PHDocument, actions: object[]) {
    const { id } = document.header;
    const allApplied = actions.every(
      (outcome) => (outcome as { kind: string }).kind === "applied",
    );
    const readable = moment().then(() => {
      this.publish(document);
      return { documentId: id, job: { result: { actions, allApplied } } };
    });
    return { documentId: id, readable };
  }
}

/** Calls the API of a subgraph as GraphQL would. Both test bases use it. */
export function callerOf(
  subgraph: MastheadApiSubgraph,
  clients: { read: object; write: object },
) {
  const schema = createSchema([], subgraph.resolvers, subgraph.typeDefs);
  const mutations = schema.getMutationType()?.getFields() ?? {};
  const queries = schema.getQueryType()?.getFields() ?? {};

  const select = (type: GraphQL.GraphQLOutputType): string => {
    const named = getNamedType(type);
    if (!isObjectType(named)) return "";
    const fields = Object.values(named.getFields());
    return `{ ${fields.map((f) => `${f.name} ${select(f.type)}`).join(" ")} }`;
  };
  const list = (items: string[]) =>
    items.length > 0 ? `(${items.join(", ")})` : "";
  const execute = (
    source: string,
    variableValues: Record<string, unknown>,
    caller?: string,
  ) =>
    graphql({
      ...{ schema, source, variableValues },
      contextValue: {
        headers: { host: "switchboard.example" },
        user: caller && {
          address: caller,
          chainId: 1,
          networkId: "eip155",
          appKey: "did:key:test",
        },
        clients: /^\s*mutation\b/.test(source)
          ? clients
          : { read: clients.read },
      },
    });

  return {
    /** Answers a whole query, as a page sends it. */
    execute,
    /** The names of every mutation the API has. */
    mutations: Object.keys(mutations),
    /** The names of the arguments that a query or mutation takes. */
    argumentsOf: (name: string) =>
      (queries[name] ?? mutations[name]).args.map((arg) => arg.name),

    /**
     * Calls a query or mutation and returns its result, or throws the error the
     * caller gets. `caller` is the signed-in address; without one, nobody is
     * signed in.
     */
    run: async <T = unknown>(
      name: string,
      args: Record<string, unknown> = {},
      caller?: string,
    ): Promise<T> => {
      const kind = name in mutations ? "mutation" : "query";
      const field = { ...queries, ...mutations }[name];
      const used = field.args.filter((arg) => args[arg.name] !== undefined);
      const { data, errors } = await execute(
        `${kind} ${list(used.map((arg) => `$${arg.name}: ${String(arg.type)}`))} ` +
          `{ ${name} ${list(used.map((arg) => `${arg.name}: $${arg.name}`))} ` +
          `${select(field.type)} }`,
        args,
        caller,
      );
      if (errors) throw errors[0];
      return data?.[name] as T;
    },
  };
}

/** The key of the Switchboard in memory. Nobody signs with it. */
const SWITCHBOARD = "did:key:zDnaej5Nuck99wEyTeGWpjz56MtYj4XLQW3X3DSDyPQUcjRXB";

export type TestApi = ReturnType<typeof createTestApi>;

export function createTestApi({
  policy = "DOCUMENT_PERMISSIONS",
  admins = [],
  signedIn = true,
  founders = "*",
  graphqlManager = {
    hasSubgraphHandler: () => false,
  } as unknown as SubgraphArgs["graphqlManager"],
  relationalDb: givenDb,
}: {
  /** Where it has its own tables, for tests that look into them. */
  relationalDb?: Database;
  policy?: AuthorizationPolicy;
  /** Who administers the Switchboard, as in `ADMINS`. */
  admins?: string[];
  /** Whether somebody ran `ph login` on the Switchboard. */
  signedIn?: boolean;
  /** Who may create a publication, as in `MASTHEAD_FOUNDERS`. */
  founders?: string;
  /** Has the workflow engine, for example of `engine/testing.ts`. */
  graphqlManager?: SubgraphArgs["graphqlManager"];
} = {}) {
  const store = new Store();
  const permissions = new Permissions();
  const relationalDb = givenDb ?? databaseOf(permissions);
  const client = store as unknown as IReactorClient;
  const rules = authorization(policy, admins, permissions, client.read);
  const args = {
    graphqlManager,
    readClient: store.read,
    authorizationService: rules,
    relationalDb,
    http: { baseUrl: "https://switchboard.example/api/@froid1911/masthead" },
    documentPermissionService:
      policy === "DOCUMENT_PERMISSIONS" ? permissions : undefined,
  } as unknown as SubgraphArgs;
  const caller = callerOf(new MastheadApiSubgraph(args), store);
  const host: { key: string; address: string | null } = {
    key: SWITCHBOARD,
    address: null,
  };
  const signIn = () => {
    host.address = `0x${"0".repeat(40)}`;
  };
  if (signedIn) signIn();
  /** The last one that was created would count otherwise. */
  const introduceThis = () => {
    process.env.MASTHEAD_FOUNDERS = founders;
    keepAcceptedIn(relationalDb);
    introduce({
      host,
      client,
      relations: store.relations as unknown as Switchboard["relations"],
      view: store.view as unknown as Switchboard["view"],
      authorization: rules,
      permissions: args.documentPermissionService,
    });
  };
  introduceThis();
  // What the start does. Each call waits for it.
  void testPermissions();

  /** The API's own drive, and what was made for it, belong to no test. */
  const isOwn = (id: string) => {
    const document = store.documents.get(id);
    const drive = document && store.documents.get(madeFor(document) ?? "");
    const state = drive?.state as { global?: { name?: string } } | undefined;
    return state?.global?.name === "masthead-system";
  };
  const filesOf = (driveId: string) =>
    (store.documents.get(driveId) as DocumentDriveDocument).state.global.nodes;

  return {
    permissions,
    /** What people do past the API, as the Switchboard lets them. */
    doors: doorsOf(rules, permissions, client),
    /** Signs the Switchboard in, as `ph login` does. */
    signIn,
    /** Hides a document from the Switchboard, as its own policy can. */
    hide: (id: string) => store.hidden.add(id),
    mutations: caller.mutations,
    argumentsOf: caller.argumentsOf,

    /** A new publication, "The Daily" unless the arguments say otherwise. */
    create: (person: string, args: object = {}): Promise<Created> => {
      introduceThis();
      const origin = crypto.randomUUID();
      const input = { origin, ...NEW, ...args };
      return caller.run<Created>("mastheadCreatePublication", input, person);
    },

    /** Somebody's own drive, as the Switchboard creates it: open to everyone. */
    addDrive(options: { owner?: string; protected?: boolean } = {}): string {
      const drive = modelFor(driveDocumentType).utils.createDocument();
      const { id } = drive.header;
      store.add(drive);
      if (options.owner) {
        permissions.owners.set(id, options.owner);
        permissions.of(id).set(options.owner, "ADMIN");
      }
      if (options.protected) permissions.protected.add(id);
      return id;
    },

    /** Puts a document in a drive, past the API. */
    addDocument: (driveId: string, document: PHDocument) =>
      store.add(document, driveId),

    /** Links two documents as a job does that waited since both were open. */
    linkLate: (parentId: string, id: string) => store.link(parentId, id),
    unlink: (parentId: string, id: string) => store.unlink(parentId, id),

    /** The files that a drive lists. */
    listed: (driveId: string) =>
      filesOf(driveId).map(({ id, name }) => ({ id, name })),

    /** Changes a document past the API, as someone with write on it could. */
    write: async (documentId: string, ...actions: Action[]) => {
      const handle = await store.write.execute(documentId, "main", actions);
      await handle.readable;
    },

    /** Runs before the API's next write. If it throws, that write fails. */
    beforeNextWrite: (task: (documentId: string) => unknown) => {
      store.interrupt = task;
    },

    /** The half of the client that writes, for tests that replace a part. */
    writes: store.write,

    /** Runs before each of the API's writes. */
    beforeEveryWrite: (task: (documentId: string) => unknown) => {
      store.watch = task;
    },

    /**
     * Stops whatever changes something at its nth step, with nothing done yet or
     * just after it, and so does every step after that, as if the process were
     * gone. The result starts it again.
     */
    stopAt(step: number, isDone: boolean): () => void {
      let count = 0;
      const stopping = <TArgs extends unknown[], TResult>(
        run: (...args: TArgs) => Promise<TResult>,
      ) =>
        async function (...args: TArgs): Promise<TResult> {
          count++;
          if (count > step || (count === step && !isDone)) {
            throw new Error("the process is gone");
          }
          const result = await run(...args);
          if (count < step) return result;
          const { readable } = Object(result) as { readable?: unknown };
          await readable;
          throw new Error("the process is gone");
        };
      const { write } = store;
      const kept = { ...write };
      write.execute = stopping(write.execute);
      write.executeBatch = stopping(write.executeBatch);
      write.addRelationship = stopping(write.addRelationship);
      write.deleteDocument = stopping(write.deleteDocument);
      permissions.setDocumentProtection = stopping(
        permissions.setDocumentProtection.bind(permissions),
      );
      permissions.setDocumentOwner = stopping(
        permissions.setDocumentOwner.bind(permissions),
      );
      permissions.grantPermission = stopping(
        permissions.grantPermission.bind(permissions),
      );
      permissions.revokePermission = stopping(
        permissions.revokePermission.bind(permissions),
      );
      return () => {
        Object.assign(write, kept);
        for (const name of [
          "setDocumentProtection",
          "setDocumentOwner",
          "grantPermission",
          "revokePermission",
        ] as const) {
          // Back to the methods of its class.
          delete (permissions as Partial<Permissions>)[name];
        }
      };
    },

    /** The documents of a type in a drive, or on the whole Switchboard. */
    documents: (type: string, driveId?: string) =>
      [...store.documents.values()].filter(
        ({ header }) =>
          header.documentType === type &&
          !isOwn(header.id) &&
          (driveId === undefined || store.isIn(header.id, driveId)),
      ),

    /** The state of the drive's only publication. */
    publication(driveId: string) {
      const found = this.documents("masthead/publication", driveId);
      if (found.length !== 1) throw new Error(`${found.length} publications`);
      return (
        found[0].state as unknown as {
          global: GlobalStateOf<typeof Publication>;
        }
      ).global;
    },

    /** Everything a refused call must leave as it was. */
    snapshot() {
      const mine = <T>(map: Map<string, T>) =>
        [...map].filter(([id]) => !isOwn(id));
      return structuredClone({
        documents: mine(store.documents).map(([id, { state }]) => [id, state]),
        protected: [...permissions.protected].filter((id) => !isOwn(id)),
        owners: mine(permissions.owners),
        grants: mine(permissions.grants),
      });
    },

    run: <T = unknown>(
      ...call: Parameters<typeof caller.run<T>>
    ): Promise<T> => {
      introduceThis();
      return caller.run<T>(...call);
    },
  };
}

/**
 * A publication, "The Daily", with an admin, an editor and an author. The
 * reader may open the drive and isn't a member.
 */
export async function createNewsroom(
  options?: Parameters<typeof createTestApi>[0],
) {
  const api = createTestApi(options);
  const { driveId } = await api.create(PEOPLE.admin);
  for (const [id, name, role] of [
    [PEOPLE.editor, "Eli", "EDITOR"],
    [PEOPLE.author, "Bo", "AUTHOR"],
  ]) {
    await api.run(
      "mastheadAddMember",
      { driveId, id, name, role },
      PEOPLE.admin,
    );
  }
  await api.permissions.grantPermission(
    driveId,
    PEOPLE.reader,
    "READ",
    PEOPLE.admin,
  );
  return { api, driveId };
}

/** A newsroom with a slot, a preset and a hand-off channel. */
export async function furnished(options?: Parameters<typeof createTestApi>[0]) {
  const { api, driveId } = await createNewsroom(options);
  const run = (name: string, args: object) =>
    api.run<string>(name, { driveId, ...args }, PEOPLE.admin);
  const channelId = await run("mastheadAddChannel", {
    moduleId: "substack",
    name: "Letter",
    address: "https://daily.substack.com",
  });
  const presetId = await run("mastheadSavePreset", {
    name: "Everywhere",
    destinations: [
      { channelId: "blog", role: "MAIN", delayMinutes: 0 },
      { channelId, role: "COPY", delayMinutes: 0 },
    ],
  });
  const slotId = await run("mastheadSaveSlot", { weekday: 1, time: "09:00" });
  return { api, driveId, channelId, presetId, slotId };
}

/** Makes the API's next write fail. */
export const breakNextWrite = (api: TestApi) =>
  api.beforeNextWrite(() => {
    throw new Error("database is gone");
  });

/** What the caller of a refused call gets. */
export const refusal = (code: string, message: RegExp) => ({
  extensions: { code },
  message: expect.stringMatching(message) as string,
});
