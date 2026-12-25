/**
 * A Switchboard in memory, for the tests of the API. The subgraph, its GraphQL
 * schema, the reducers and what a policy lets people read are the real ones.
 * Documents and grants live in maps, and the caller is the last argument of
 * `run`:
 *
 *     const api = createTestApi();
 *     const driveId = api.addDrive({ owner: PEOPLE.admin });
 *     await api.run("mastheadSetUp", { driveId, … }, PEOPLE.admin);
 *     api.publication(driveId).slug;
 *
 * `createNewsroom` goes one step further: a publication with a member in every
 * role. To make the permission service fail, spy on `api.permissions`; to make a
 * write fail or race with another one, use `api.beforeNextWrite`.
 *
 * It lets every write through, whoever signs it. What the reactor would refuse
 * is a matter for the other base, `testing-reactor.ts`.
 */
import type {
  AuthorizationPolicy,
  DocumentPermissionLevel,
  SubgraphArgs,
} from "@powerhousedao/reactor-api";
import {
  createSchema,
  DocumentPermissionSnapshot,
} from "@powerhousedao/reactor-api";
import { documentModels as groupModels } from "@powerhousedao/reactor-group";
import {
  driveDocumentModelModule,
  driveDocumentType,
} from "@powerhousedao/shared/document-drive";
import {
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
import { MastheadApiSubgraph } from "./index.js";
import { introduce, type Switchboard } from "./permissions/switchboard.js";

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

/** What setting up takes, besides the drive. */
export const SET_UP = {
  name: "The Daily",
  timezone: "Europe/Berlin",
  language: "en",
  yourName: "Ada",
};

const LEVELS: DocumentPermissionLevel[] = ["READ", "WRITE", "ADMIN"];

/** Pages are short, so code that reads only the first one fails its test. */
const PAGE = 2;

/** Lets everything else that is waiting run first. */
const moment = () => new Promise<void>((resolve) => setImmediate(resolve));

const MODELS = [
  driveDocumentModelModule,
  ...groupModels,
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
    get: async (id: string, view?: { subject?: AuthSubject }) => {
      await moment();
      const document = this.known(id);
      if (!view?.subject || this.lets(document, view.subject)) return document;
      const { auth, document: about } = document.state;
      return { ...document, state: { auth, document: about } };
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
    getIncomingRelationships: async (id: string) => {
      await moment();
      const parent = this.parents.get(id);
      return { results: parent === undefined ? [] : [this.known(parent)] };
    },
    newDocument: async (type: string, options?: { name?: string }) => {
      await moment();
      return headNewDocument(modelFor(type), options, "v2-required", {
        "base-reducer": 3,
      });
    },
  };

  readonly write = {
    execute: async (id: string, _branch: string, actions: Action[]) => {
      const { interrupt } = this;
      this.interrupt = undefined;
      await interrupt?.(id);
      return this.run(id, actions);
    },
    executeBatch: async ({
      jobs,
    }: {
      jobs: { documentId: string; actions: Action[] }[];
    }) => {
      const receipts: object[] = [];
      for (const { documentId, actions } of jobs) {
        const handle = await this.write.execute(documentId, "main", actions);
        receipts.push(await handle.readable);
      }
      return {
        readable: Promise.resolve(Object.fromEntries(receipts.entries())),
      };
    },
    create: (document: PHDocument) => {
      this.written.set(document.header.id, document);
      return Promise.resolve(this.handle(document, []));
    },
    addRelationship: (parentId: string, id: string) => {
      this.parents.set(id, parentId);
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
    return this.handle(this.written.get(id) as PHDocument, outcomes);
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

  private handle(document: PHDocument, actions: object[]) {
    const { id } = document.header;
    const allApplied = actions.every(
      (outcome) => (outcome as { kind: string }).kind === "applied",
    );
    const readable = moment().then(() => {
      this.documents.set(id, document);
      return { job: { result: { actions, allApplied } } };
    });
    return { documentId: id, readable };
  }
}

/** Protection and grants, with the methods of `DocumentPermissionService`. */
export class Permissions {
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

  /** Operations that single people may run, by document. */
  readonly operations = new Map<string, Map<string, Set<string>>>();

  loadPermissionSnapshots(ids: string[]) {
    return Promise.resolve(
      new Map(
        ids.map((id) => [
          id,
          new DocumentPermissionSnapshot(
            id,
            this.protected.has(id),
            this.owners.get(id) ?? null,
            this.of(id),
            this.operations.get(id) ?? new Map<string, Set<string>>(),
          ),
        ]),
      ),
    );
  }
}

/** The rules of the Switchboard's three policies, over the fake permissions. */
export function authorization(
  policy: AuthorizationPolicy,
  admins: string[],
  permissions: Permissions,
  parentOf: (id: string) => Promise<string | undefined>,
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
    (level: DocumentPermissionLevel) =>
    async (id: string, address?: string): Promise<boolean> => {
      if (isSupremeAdmin(address)) return true;
      if (policy !== "DOCUMENT_PERMISSIONS") return false;
      const chain = [id, (await parentOf(id)) ?? id];
      return (
        !chain.some((one) => permissions.protected.has(one)) ||
        owns(id, address) ||
        chain.some((one) => reaches(one, level, address))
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

  return {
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
          clients: kind === "mutation" ? clients : { read: clients.read },
        },
      });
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
}: {
  policy?: AuthorizationPolicy;
  /** Who administers the Switchboard, as in `ADMINS`. */
  admins?: string[];
  /** Whether somebody ran `ph login` on the Switchboard. */
  signedIn?: boolean;
} = {}) {
  const store = new Store();
  const permissions = new Permissions();
  const args = {
    readClient: store.read,
    authorizationService: authorization(policy, admins, permissions, (id) =>
      Promise.resolve(store.parents.get(id)),
    ),
    documentPermissionService:
      policy === "DOCUMENT_PERMISSIONS" ? permissions : undefined,
  } as unknown as SubgraphArgs;
  const caller = callerOf(new MastheadApiSubgraph(args), store);
  /** The last one that was created would count otherwise. */
  const introduceThis = () =>
    introduce({
      host: {
        key: SWITCHBOARD,
        address: signedIn ? `0x${"0".repeat(40)}` : null,
      },
      client: store as unknown as Switchboard["client"],
      authorization: args.authorizationService,
      permissions: args.documentPermissionService,
    });
  introduceThis();

  /** The API's own drive, and what is in it, belong to no test. */
  const isOwn = (id: string) =>
    [id, store.parents.get(id)].some(
      (one) =>
        one !== undefined &&
        store.documents.get(one)?.header.name === "masthead-system",
    );

  return {
    permissions,
    mutations: caller.mutations,
    argumentsOf: caller.argumentsOf,

    /** A drive as the Switchboard creates it: everyone can open it. */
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
          !isOwn(header.id) &&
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
    snapshot() {
      const mine = <T>(map: Map<string, T>) =>
        [...map].filter(([id]) => !isOwn(id));
      return structuredClone({
        documents: mine(store.documents).map(([id, { state }]) => [id, state]),
        protected: [...permissions.protected].filter((id) => !isOwn(id)),
        owners: permissions.owners,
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
