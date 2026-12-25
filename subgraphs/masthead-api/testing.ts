/**
 * A Switchboard in memory, for the tests of the API. The subgraph, its GraphQL
 * schema and the reducers are the real ones. Documents, grants and the policy
 * live in maps, and the caller is the last argument of `run`:
 *
 *     const api = createTestApi();
 *     const driveId = api.addDrive({ owner: PEOPLE.admin });
 *     await api.run("mastheadSetUp", { driveId, … }, PEOPLE.admin);
 *     api.publication(driveId).slug;
 *
 * `createNewsroom` goes one step further: a publication with a member in every
 * role. To make the permission service fail, spy on `api.permissions`; to make a
 * write fail or race with another one, use `api.beforeNextWrite`.
 */
import type {
  AuthorizationPolicy,
  DocumentPermissionLevel,
  SubgraphArgs,
} from "@powerhousedao/reactor-api";
import { createSchema } from "@powerhousedao/reactor-api";
import type {
  Action,
  DocumentModelModule,
  GlobalStateOf,
  PHDocument,
} from "document-model";
import type * as GraphQL from "graphql";
import { createRequire } from "node:module";
import { documentModels } from "../../document-models/document-models.js";
import type { Publication } from "../../document-models/publication/index.js";
import { MastheadApiSubgraph } from "./index.js";

/** The copy that built the schema. Vitest gives `import` another one. */
const { getNamedType, graphql, isObjectType } = createRequire(import.meta.url)(
  "graphql",
) as typeof GraphQL;

/** Wallet addresses. The first three are members in a newsroom. */
export const PEOPLE = {
  admin: `0x${"a1".repeat(20)}`,
  editor: `0x${"e2".repeat(20)}`,
  author: `0x${"b3".repeat(20)}`,
  /** May read the drive, and hasn't joined. */
  reader: `0x${"c4".repeat(20)}`,
  /** Signed in, with no access to the drive. */
  stranger: `0x${"d5".repeat(20)}`,
} as const;

/** What setting up takes, besides the drive. */
export const SET_UP = {
  name: "The Daily",
  timezone: "Europe/Berlin",
  language: "en",
  me: { name: "Ada" },
};

const LEVELS: DocumentPermissionLevel[] = ["READ", "WRITE", "ADMIN"];

/** Pages are short, so code that reads only the first one fails its test. */
const PAGE = 2;

/** Lets everything else that is waiting run first. */
const moment = () => new Promise<void>((resolve) => setImmediate(resolve));

const modelFor = (type: string) => {
  const model = (documentModels as unknown as DocumentModelModule[]).find(
    ({ documentModel }) => documentModel.global.id === type,
  );
  if (!model) throw new Error(`No document model ${type}`);
  return model;
};

/** Documents, and the client halves that a resolver gets. */
class Store {
  /** What the next write builds on. */
  private readonly written = new Map<string, PHDocument>();
  /** What reads see, a moment after the write. */
  readonly documents = new Map<string, PHDocument>();
  readonly parents = new Map<string, string>();
  /** Runs once, just before the next write. */
  interrupt?: (documentId: string) => unknown;

  /** Puts a document in place, as someone who may write to the drive could. */
  add(document: PHDocument, parentId?: string) {
    const { id } = document.header;
    this.written.set(id, document);
    this.documents.set(id, document);
    if (parentId !== undefined) this.parents.set(id, parentId);
  }

  readonly read = {
    get: async (id: string) => {
      await moment();
      return this.known(id);
    },
    resolveIdOrSlug: async (id: string) => {
      await moment();
      return this.known(id).header.id;
    },
    find: async (search: { parentId?: string; type?: string }) => {
      await moment();
      const all = [...this.documents.values()].filter(
        ({ header }) =>
          (search.type === undefined || header.documentType === search.type) &&
          (search.parentId === undefined ||
            this.parents.get(header.id) === search.parentId),
      );
      const page = (from: number): object => ({
        results: all.slice(from, from + PAGE),
        ...(from + PAGE < all.length && {
          next: () => Promise.resolve(page(from + PAGE)),
        }),
      });
      return page(0);
    },
    newDocument: async (type: string, options?: { name?: string }) => {
      await moment();
      const document = modelFor(type).utils.createDocument();
      document.header.name = options?.name ?? "";
      return document;
    },
  };

  readonly write = {
    execute: async (id: string, _branch: string, actions: Action[]) => {
      const { interrupt } = this;
      this.interrupt = undefined;
      await interrupt?.(id);
      let document = this.written.get(id);
      if (!document) throw new Error(`No document ${id}`);
      const { reducer } = modelFor(document.header.documentType);
      const outcomes: object[] = [];
      for (const action of actions) {
        const next = reducer(document, action);
        const error = next.operations[action.scope]?.at(-1)?.error;
        // As in a reactor: a rejected action changes nothing, and its outcome
        // has the message only, without the declared error's name.
        if (error) outcomes.push({ kind: "reducer-error", message: error });
        else {
          document = next;
          outcomes.push({ kind: "applied" });
        }
      }
      this.written.set(id, document);
      return this.handle(document, { result: { actions: outcomes } });
    },
    drives: {
      addFile: (driveId: string, document: PHDocument) => {
        this.known(driveId);
        this.written.set(document.header.id, document);
        this.parents.set(document.header.id, driveId);
        return Promise.resolve(this.handle(document, {}));
      },
    },
  };

  private known(id: string): PHDocument {
    const document = this.documents.get(id);
    if (!document) throw new Error(`No document ${id}`);
    return document;
  }

  private handle(document: PHDocument, job: object) {
    const { id } = document.header;
    const readable = moment().then(() => {
      this.documents.set(id, document);
      return { job };
    });
    return { documentId: id, readable };
  }
}

/** Protection and grants, with the methods of `DocumentPermissionService`. */
class Permissions {
  readonly protected = new Set<string>();
  readonly owners = new Map<string, string>();
  readonly grants = new Map<string, Map<string, DocumentPermissionLevel>>();

  /** Who holds what on a document. */
  of(id: string) {
    const grants =
      this.grants.get(id) ?? new Map<string, DocumentPermissionLevel>();
    this.grants.set(id, grants);
    return grants;
  }

  /** The person's grant, for a test to look at. */
  grant(id: string, address: string) {
    return this.grants.get(id)?.get(address.toLowerCase());
  }

  async getDocumentPermissions(documentId: string) {
    await moment();
    return [...(this.grants.get(documentId) ?? [])].map(
      ([userAddress, permission]) => ({
        documentId,
        userAddress,
        permission,
      }),
    );
  }

  async grantPermission(
    id: string,
    address: string,
    level: DocumentPermissionLevel,
    _grantedBy: string,
  ) {
    await moment();
    this.of(id).set(address.toLowerCase(), level);
  }

  async revokePermission(id: string, address: string) {
    await moment();
    this.of(id).delete(address.toLowerCase());
  }

  async setDocumentProtection(id: string, on: boolean) {
    await moment();
    if (on) this.protected.add(id);
    else this.protected.delete(id);
  }

  getDocumentOwner(id: string) {
    return Promise.resolve(this.owners.get(id) ?? null);
  }
}

/** The rules of the Switchboard's three policies, over the fake permissions. */
function authorization(
  policy: AuthorizationPolicy,
  admins: string[],
  permissions: Permissions,
  parents: Map<string, string>,
) {
  const isSupremeAdmin = (address?: string) =>
    policy === "OPEN" ||
    (address !== undefined && admins.includes(address.toLowerCase()));
  const reaches = (
    id: string,
    level: DocumentPermissionLevel,
    address?: string,
  ) => {
    const held = address && permissions.grant(id, address);
    return !!held && LEVELS.indexOf(held) >= LEVELS.indexOf(level);
  };
  const owns = (id: string, address?: string) =>
    address !== undefined &&
    permissions.owners.get(id) === address.toLowerCase();
  const may =
    (level: DocumentPermissionLevel) => (id: string, address?: string) => {
      if (isSupremeAdmin(address)) return Promise.resolve(true);
      if (policy !== "DOCUMENT_PERMISSIONS") return Promise.resolve(false);
      const chain = [id, parents.get(id) ?? id];
      return Promise.resolve(
        !chain.some((one) => permissions.protected.has(one)) ||
          owns(id, address) ||
          chain.some((one) => reaches(one, level, address)),
      );
    };
  return {
    config: { policy, admins, defaultProtection: false },
    isSupremeAdmin,
    canRead: may("READ"),
    canWrite: may("WRITE"),
    canManage: (id: string, address?: string) =>
      Promise.resolve(
        isSupremeAdmin(address) ||
          owns(id, address) ||
          reaches(id, "ADMIN", address),
      ),
  };
}

export type TestApi = ReturnType<typeof createTestApi>;

export function createTestApi({
  policy = "DOCUMENT_PERMISSIONS",
  admins = [],
}: {
  policy?: AuthorizationPolicy;
  /** Who administers the Switchboard, as in `ADMINS`. */
  admins?: string[];
} = {}) {
  const store = new Store();
  const permissions = new Permissions();
  const subgraph = new MastheadApiSubgraph({
    readClient: store.read,
    authorizationService: authorization(
      policy,
      admins,
      permissions,
      store.parents,
    ),
    documentPermissionService:
      policy === "DOCUMENT_PERMISSIONS" ? permissions : undefined,
  } as unknown as SubgraphArgs);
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

  let drives = 0;

  return {
    subgraph,
    permissions,
    /** The names of every mutation the API has. */
    mutations: Object.keys(mutations),

    /** A drive. It is protected if it has an owner, unless you say otherwise. */
    addDrive(options: { owner?: string; protected?: boolean } = {}): string {
      const id = `drive-${++drives}`;
      store.add({
        header: { id, documentType: "powerhouse/document-drive" },
        state: {},
      } as PHDocument);
      if (options.owner) {
        // As the Switchboard does for whoever creates a drive.
        permissions.owners.set(id, options.owner);
        permissions.of(id).set(options.owner, "ADMIN");
      }
      if (options.protected ?? options.owner !== undefined) {
        permissions.protected.add(id);
      }
      return id;
    },

    /** Puts a document in a drive, past the API. */
    addDocument: (driveId: string, document: PHDocument) =>
      store.add(document, driveId),

    /** Changes a document past the API, as someone with write on it could. */
    write: async (documentId: string, ...actions: Action[]) => {
      const handle = await store.write.execute(documentId, "main", actions);
      await handle.readable;
    },

    /** Runs before the API's next write. If it throws, that write fails. */
    beforeNextWrite: (task: (documentId: string) => unknown) => {
      store.interrupt = task;
    },

    /** The documents of a type in a drive, or on the whole Switchboard. */
    documents: (type: string, driveId?: string) =>
      [...store.documents.values()].filter(
        ({ header }) =>
          header.documentType === type &&
          (driveId === undefined || store.parents.get(header.id) === driveId),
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
    snapshot: () =>
      structuredClone({
        documents: [...store.documents.values()].map(({ header, state }) => [
          header.id,
          state,
        ]),
        protected: permissions.protected,
        owners: permissions.owners,
        grants: permissions.grants,
      }),

    /**
     * Calls a query or mutation as GraphQL would and returns its result, or
     * throws the error the caller gets. `caller` is the signed-in address;
     * without one, nobody is signed in.
     */
    async run<T = unknown>(
      name: string,
      args: Record<string, unknown> = {},
      caller?: string,
    ): Promise<T> {
      const kind = name in mutations ? "mutation" : "query";
      const field = { ...queries, ...mutations }[name];
      const used = field.args.filter((arg) => args[arg.name] !== undefined);
      const { data, errors } = await graphql({
        schema,
        source:
          `${kind} ${list(used.map((arg) => `$${arg.name}: ${String(arg.type)}`))} ` +
          `{ ${name} ${list(used.map((arg) => `${arg.name}: $${arg.name}`))} ` +
          `${select(field.type)} }`,
        variableValues: args,
        contextValue: {
          headers: {},
          user: caller && {
            address: caller,
            chainId: 1,
            networkId: "eip155",
            appKey: "did:key:test",
          },
          clients:
            kind === "mutation"
              ? { read: store.read, write: store.write }
              : { read: store.read },
        },
      });
      if (errors) throw errors[0];
      return data?.[name] as T;
    },
  };
}

/**
 * A private publication, "The Daily", with an admin, an editor and an author.
 * The reader may read the drive and hasn't joined.
 */
export async function createNewsroom() {
  const api = createTestApi();
  const driveId = api.addDrive({ owner: PEOPLE.admin });
  await api.run("mastheadSetUp", { driveId, ...SET_UP }, PEOPLE.admin);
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
export async function furnished() {
  const { api, driveId } = await createNewsroom();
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
