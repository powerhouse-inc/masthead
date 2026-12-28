/**
 * A real reactor in the test process, with all its permissions on, an in-memory
 * database and people who each sign with a key of their own. It shows what the
 * reactor decides, which the Switchboard in `testing.ts` can't:
 *
 *     const reactor = await createTestReactor();
 *     const room = await reactor.newsroom();
 *     const ada = await reactor.person(PEOPLE.author);
 *     await ada.attempt(postId, [Post.actions.archive({ … })]); // "denied"
 *
 * The API runs on it as well, with `reactor.run`, as in `testing.ts`. Only the
 * Switchboard's own permission tables are the ones in memory from there.
 *
 * It takes a second or two to start, so a test file shares one, and calls
 * `reactor.stop()` at the end.
 */
import type { PGlite } from "@electric-sql/pglite";
import {
  HardenedPGliteDialect,
  ReactorBuilder,
  ReactorClientBuilder,
  type InProcessReactorModule,
  type IReactorClient,
} from "@powerhousedao/reactor";
import type { SubgraphArgs } from "@powerhousedao/reactor-api";
import { documentModels as groupModels } from "@powerhousedao/reactor-group";
import {
  driveDocumentModelModule,
  driveDocumentType,
} from "@powerhousedao/shared/document-drive";
import {
  MemoryKeyStorage,
  RenownCryptoBuilder,
  RenownCryptoSigner,
} from "@renown/sdk/node";
import {
  creationActions,
  type Action,
  type DocumentModelModule,
  type DocumentOf,
  type GlobalStateOf,
  type Grant,
  type Operation,
  type PHDocument,
  type UpgradeManifest,
} from "document-model";
import { Kysely } from "kysely";
import { documentModels } from "../../document-models/document-models.js";
import { Post } from "../../document-models/post/index.js";
import { keepAcceptedIn } from "./accepted.js";
import { MastheadApiSubgraph } from "./index.js";
import { createDocument } from "./permissions/create.js";
import { findPublication, groupsIn, type DriveId } from "./permissions/find.js";
import { policyOf, SERVER_ONLY, type Groups } from "./permissions/policy.js";
import { testPermissions } from "./permissions/enforcement.js";
import { introduce } from "./permissions/switchboard.js";
import {
  callerOf,
  databaseOf,
  NEW,
  PEOPLE,
  type Created,
  type testDatabase,
} from "./testing.js";
import { authorization, doorsOf, Permissions } from "./testing-permissions.js";

export const ALL_FLAGS = {
  documentDecisions: true,
  authEnforcement: true,
  authGroups: true,
  authConditions: true,
};

/** As where nobody has set any. */
export const NO_FLAGS = {
  documentDecisions: false,
  authEnforcement: false,
  authGroups: false,
  authConditions: false,
};

/**
 * Whether the tests run on a reactor that enforces policies. Those of the
 * project "unenforced" in `vitest.config.ts` run once more without.
 */
export const ENFORCES = process.env.MASTHEAD_TESTS_UNENFORCED !== "true";

/** A signer with a new key. Without an address, nobody is signed in. */
export async function newSigner(address?: string, app = "masthead") {
  const crypto = await new RenownCryptoBuilder()
    .withKeyPairStorage(new MemoryKeyStorage())
    .build();
  return new RenownCryptoSigner(
    crypto,
    app,
    address ? { address, networkId: "eip155", chainId: 1 } : undefined,
  );
}
export type TestSigner = Awaited<ReturnType<typeof newSigner>>;

/** What came of an attempt: the reactor's no, the reducer's no, or neither. */
export type Outcome = "applied" | "denied" | `refused: ${string}`;

/** Sends actions as they are, or signed by the client if they aren't yet. */
export async function attempt(
  client: Pick<IReactorClient, "write">,
  documentId: string,
  actions: Action[],
  branch = "main",
): Promise<Outcome> {
  try {
    const handle = await client.write.execute(documentId, branch, actions);
    const { job } = await handle.readable;
    const bad = job.result?.actions.find(({ kind }) => kind !== "applied");
    return bad
      ? `refused: ${"message" in bad ? bad.message : bad.kind}`
      : "applied";
  } catch (error) {
    const { message } = error as Error;
    return /Authorization denied/.test(message)
      ? "denied"
      : `refused: ${message.split("\n")[0]}`;
  }
}

/** The action with the date that its sender writes on it. */
export function dated<TAction extends Action>(
  action: TAction,
  when: number | string,
): TAction {
  const at = new Date(when).toISOString();
  const input = action.input as object | null;
  return {
    ...action,
    timestampUtcMs: at,
    input: input && "at" in input ? { ...input, at } : input,
  };
}

/** The actions as they are, signed with this key for this document. */
export const signed = (
  signer: TestSigner,
  documentId: string,
  actions: Action[],
  branch = "main",
): Promise<Action[]> =>
  Promise.all(
    actions.map(async (action) => {
      const signature = await signer.signAction(action, { documentId, branch });
      const { user, app } = signer;
      return {
        ...action,
        context: { signer: { user, app, signatures: [signature] } },
      } as Action;
    }),
  );

/** The step made right now, however long ago it was written down. */
export const now =
  (step: Step): Step =>
  (post) => ({
    ...(typeof step === "function" ? step(post) : step),
    id: crypto.randomUUID(),
    timestampUtcMs: new Date().toISOString(),
  });

type PostState = GlobalStateOf<typeof Post>;

/** An action, or how somebody makes it from the post they have before them. */
export type Step = Action | ((post: PostState) => Action);

/** Somebody with a key and a client of their own. */
export interface Person {
  address: string;
  signer: TestSigner;
  client: Pick<IReactorClient, "read" | "write">;
  by: { id: string };
  attempt: (
    documentId: string,
    actions: Action[],
    branch?: string,
  ) => Promise<Outcome>;
}

/**
 * A drive of this person's, open to everyone unless `grants` says otherwise,
 * with any slug that they like: `createDocument` refuses one that is a
 * document's id, and `executeBatch` doesn't look. With `own`, they choose its id
 * as well, as whoever made a document once did.
 */
export async function claimSlug(
  { client: { read, write } }: Person,
  slug: string,
  { own, grants }: { own?: string; grants?: Grant[] } = {},
): Promise<string> {
  const document = await read.newDocument(driveDocumentType);
  const { header, state } = document;
  header.slug = slug;
  if (own !== undefined) {
    header.id = own;
    header.protocolVersions = { "base-reducer": 1 };
  }
  if (grants) state.auth = { ...state.auth, version: 1, grants };
  const job = {
    key: "0",
    documentId: header.id,
    scope: "document",
    branch: "main",
    actions: creationActions(document, header.protocolVersions ?? {}),
    dependsOn: [],
  };
  await (
    await write.executeBatch({ jobs: [job] })
  ).readable;
  return header.id;
}

/** What a post is like after a change through the API. */
export interface Changed {
  postId: string;
  revision: number;
  changedAt: string;
  madeOn: number;
  contentRevision: number;
  status: string;
}

interface Sending {
  /** The date of the first action, by the clock of the person's device. */
  from?: number;
  /** The way to the Switchboard, in milliseconds. */
  delay?: number;
  expectedRevision?: number;
  seenReviews?: number;
  seenPlaces?: { channelId: string; delayMinutes?: number; at?: string }[];
  seenBrief?: string;
}

interface Refused {
  extensions: { code: string; time: string; after: string };
}

export interface Newsroom {
  driveId: DriveId;
  publicationId: string;
  groups: Groups;
  /** Calls the API for this drive, as its admin. */
  run: (name: string, args: object) => Promise<unknown>;
  /** A new post by this author, and its id. */
  post: (author: string) => Promise<string>;
}

export type TestReactor = Awaited<ReturnType<typeof createTestReactor>>;

export async function createTestReactor({
  flags = ENFORCES ? ALL_FLAGS : NO_FLAGS,
  server,
  admins = [],
  permissions = new Permissions(),
  database,
  kysely,
  relationalDb = databaseOf(permissions),
  models = [],
  upgradeManifests = [],
  isTested = true,
}: {
  flags?: typeof ALL_FLAGS;
  /** The Switchboard's signer. Pass the same one to start again. */
  server?: TestSigner;
  /** Who administers the Switchboard, as in `ADMINS`. */
  admins?: string[];
  /** Its permission tables, and where it stores documents: also to go on. */
  permissions?: Permissions;
  database?: PGlite;
  /** Another database for the documents, such as Postgres, for measuring. */
  kysely?: Kysely<never>;
  /** Where the API has its own tables. */
  relationalDb?: typeof testDatabase;
  /** Later versions of the package's models, and the ways to them. */
  models?: DocumentModelModule[];
  upgradeManifests?: UpgradeManifest<readonly number[]>[];
  /** Whether the API has tested the reactor's permissions, as at its start. */
  isTested?: boolean;
} = {}) {
  const signer = server ?? (await newSigner(SWITCHBOARD_WALLET, "switchboard"));
  // As Renown does: a key may sign for the one address it was issued to.
  const issued = new Map([[signer.app.key, signer.user?.address]]);
  const trustPolicy = {
    authorizeSigner: ({ user }: { user: { address: string } }, key: string) =>
      Promise.resolve(
        issued.has(key) &&
          issued.get(key)?.toLowerCase() === user.address.toLowerCase(),
      ),
  };
  /** A reactor that trusts these keys, with an empty database or this one. */
  async function build(
    own: TestSigner,
    stored?: PGlite,
    other?: Kysely<never>,
  ) {
    const builder = new ReactorBuilder()
      .withDocumentModelSources([
        driveDocumentModelModule,
        ...groupModels,
        ...documentModels,
        ...models,
      ])
      .withUpgradeManifests(upgradeManifests)
      .withExecutorConfig({ featureFlags: flags });
    if (stored) {
      builder.withKysely(
        new Kysely({ dialect: new HardenedPGliteDialect(stored) }),
      );
    }
    if (other) builder.withKysely(other as never);
    const { client, reactorModule } = await new ReactorClientBuilder()
      .withReactorBuilder(builder)
      .withSigner({ signer: own, trustPolicy })
      .buildModule();
    if (!reactorModule) throw new Error("There is no reactor");
    return { client, reactorModule };
  }
  const { client, reactorModule } = await build(signer, database, kysely);
  const { reactor, eventBus, documentIndexer, documentView } = reactorModule;

  // ── the API on it ───────────────────────────────────────────────────────

  const rules = authorization(
    "DOCUMENT_PERMISSIONS",
    admins,
    permissions,
    client.read,
  );
  const args = {
    // Without a workflow engine, as in `testing.ts`.
    graphqlManager: { hasSubgraphHandler: () => false },
    readClient: client.read,
    reactorClient: client,
    authorizationService: rules,
    documentPermissionService: permissions,
    relationalDb,
    http: { baseUrl: "https://switchboard.example/api/@froid1911/masthead" },
  } as unknown as SubgraphArgs;
  /** Makes the API work on this reactor. The last one started counts. */
  const activate = () => {
    process.env.MASTHEAD_FOUNDERS = "*";
    keepAcceptedIn(relationalDb);
    introduce({
      host: { key: signer.app.key, address: signer.user?.address ?? null },
      client,
      relations: documentIndexer,
      view: documentView,
      authorization: rules,
      permissions,
      isEnforcing: flags.authEnforcement,
    });
  };
  activate();
  if (isTested) await testPermissions();
  const subgraph = new MastheadApiSubgraph(args);
  const api = callerOf(subgraph, client);

  // ── people ──────────────────────────────────────────────────────────────

  /** Somebody with a key that is issued to their address, always the same. */
  function person(address: string): Promise<Person> {
    const known = people.get(address) ?? newPerson(address);
    people.set(address, known);
    return known;
  }
  const people = new Map<string, Promise<Person>>();

  /** The person with another key, as on another device. */
  async function newPerson(address: string): Promise<Person> {
    const own = await newSigner(address);
    issued.set(own.app.key, address);
    const { client: theirs } = await new ReactorClientBuilder()
      .withReactor(reactor, eventBus, documentIndexer, documentView)
      .withSigner(own)
      .buildModule();
    return {
      address,
      signer: own,
      client: theirs,
      by: { id: address },
      attempt: (documentId: string, actions: Action[], branch?: string) =>
        attempt(theirs, documentId, actions, branch),
    };
  }

  // ── documents ───────────────────────────────────────────────────────────

  /** Somebody's own drive, as the Switchboard creates it: open to everyone. */
  async function addDrive(owner?: string): Promise<DriveId> {
    const drive = await client.write.drives.create({
      global: { name: "Daily" },
    });
    await drive.readable;
    if (owner) {
      permissions.owners.set(drive.documentId, owner);
      permissions.of(drive.documentId).set(owner, "ADMIN");
    }
    return drive.documentId as DriveId;
  }

  /** A new publication, "The Daily" unless the arguments say otherwise. */
  async function create(person: string, args: object = {}) {
    const input = { origin: crypto.randomUUID(), ...NEW, ...args };
    const name = "mastheadCreatePublication";
    const { driveId, ...rest } = await api.run<Created>(name, input, person);
    return { ...rest, driveId: driveId as DriveId };
  }

  /** A publication with an admin, an editor and two authors. */
  async function newsroom(): Promise<Newsroom> {
    const { driveId } = await create(PEOPLE.admin);
    const run = (name: string, more: object) =>
      api.run(name, { driveId, ...more }, PEOPLE.admin);
    for (const [id, name, role] of [
      [PEOPLE.editor, "Eli", "EDITOR"],
      [PEOPLE.author, "Bo", "AUTHOR"],
      [PEOPLE.reader, "Rae", "AUTHOR"],
    ]) {
      await run("mastheadAddMember", { id, name, role });
    }
    const publication = await findPublication(driveId);
    if (!publication) throw new Error("There is no publication");
    const groups = groupsIn(publication);
    const post = (author: string) => newPost(driveId, author);
    return { driveId, publicationId: publication.header.id, groups, run, post };
  }

  async function newPost(driveId: DriveId, author: string): Promise<string> {
    const publication = await findPublication(driveId);
    if (!publication) throw new Error("There is no publication");
    const at = new Date().toISOString();
    const { state } = Post.reducer(
      Post.utils.createDocument(),
      Post.actions.setUp({
        publicationId: publication.header.id,
        driveId,
        title: "Hello",
        status: "DRAFT",
        by: { id: author },
        at,
      }),
    );
    return createDocument({
      type: Post.documentModel.global.id,
      listed: true,
      policy: policyOf(
        Post.documentModel.global.id,
        signer.app.key,
        groupsIn(publication),
      ),
      global: state.global,
      driveId,
    });
  }

  /** The post, as the Switchboard sees it. */
  async function readPost(postId: string): Promise<DocumentOf<typeof Post>> {
    // By its id only, whoever has that as a slug.
    const [post] = await client.read.getMany([postId]);
    if (Post.utils.isDocumentOfType(post)) return post;
    throw new Error(`${postId} is no post`);
  }

  /**
   * Sends each action signed by the person it names, or by the Switchboard if
   * only that may do it. Fails on the first one that isn't applied.
   */
  async function play(postId: string, ...steps: Step[]): Promise<void> {
    for (const step of steps) {
      const action =
        typeof step === "function"
          ? step((await readPost(postId)).state.global)
          : step;
      const { by } = action.input as { by?: { id: string } };
      const outcome =
        by && !SERVER_ONLY.includes(action.type)
          ? await (await person(by.id)).attempt(postId, [action])
          : await attempt(client, postId, [action]);
      if (outcome !== "applied") throw new Error(`${action.type}: ${outcome}`);
    }
  }

  /**
   * The steps, made from the post as it is now, and stamped from this time on:
   * now, or just after the last thing that happened to the post.
   */
  async function made(postId: string, steps: readonly Step[], from?: number) {
    const { header, state } = await readPost(postId);
    const last = Date.parse(header.lastModifiedAtUtcIso);
    const first = from ?? Math.max(Date.now(), last + 1);
    return steps.map((step, index) =>
      dated(
        typeof step === "function" ? step(state.global) : step,
        first + index,
      ),
    );
  }

  /** Sends steps through the API, signed by this person and dated now. */
  async function send(
    postId: string,
    by: string,
    steps: Step[],
    { from, delay = 0, ...seen }: Sending = {},
  ): Promise<Changed> {
    const { signer: own } = await person(by);
    const { global } = (await readPost(postId)).state;
    const actions = await signed(own, postId, await made(postId, steps, from));
    if (delay > 0) await new Promise((go) => setTimeout(go, delay));
    const args = {
      ...{ postId, actions },
      // Whoever takes a post back, or changes a refused place or the brief,
      // says what they have seen of it.
      ...(actions.some(({ type }) => type === "WITHDRAW") && {
        expectedRevision: global.contentRevision,
        seenReviews: global.reviews.length,
      }),
      ...(actions.some(({ type }) => type === "REOPEN_DESTINATION") && {
        seenPlaces: global.deliveries.map(({ channelId, at }) => ({
          channelId,
          at,
        })),
      }),
      ...(actions.some(({ type }) => type === "EDIT_BRIEF") && {
        seenBrief: global.brief,
      }),
      ...seen,
    };
    return api.run<Changed>("mastheadSend", args, by);
  }

  /**
   * The same as the app does it: stamps and signs once more, by the server's
   * clock, if that is what was wrong.
   */
  async function act(
    postId: string,
    by: string,
    steps: Step[],
    sending: Sending = {},
  ): Promise<Changed & { tries: number }> {
    let { from, delay } = sending;
    for (let tries = 1; ; tries++) {
      try {
        const options = { ...sending, from, delay };
        return { ...(await send(postId, by, steps, options)), tries };
      } catch (error) {
        const { code, time, after } = (error as Refused).extensions;
        if (code !== "CLOCK" || tries === 20) throw error;
        from = Math.max(Date.parse(time), Date.parse(after) + 1);
        delay = 0;
      }
    }
  }

  /** Hands over operations as a sync with another reactor does. */
  async function sync(
    documentId: string,
    signedBy: Person,
    ...actions: Action[]
  ): Promise<void> {
    const operations = (await signed(signedBy.signer, documentId, actions)).map(
      (action, index): Operation => ({
        id: crypto.randomUUID(),
        index,
        skip: 0,
        hash: "",
        timestampUtcMs: action.timestampUtcMs,
        action,
      }),
    );
    const job = await reactor.load(documentId, "main", operations);
    const { error } = await client.read.waitForJob(job.id);
    if (error) throw new Error(error.message);
  }

  /** Every document of a type, whoever has made it. */
  async function findAll(type: string): Promise<PHDocument[]> {
    const all = { cursor: "0", limit: 1000 };
    return (await client.read.find({ type }, undefined, all)).results;
  }

  /** All rows of the log, also those that were replaced later. */
  const operations = async (
    documentId: string,
    scope = "global",
  ): Promise<Operation[]> => {
    const page = await client.read.getOperations(
      documentId,
      { scopes: [scope] },
      undefined,
      { cursor: "", limit: 500 },
    );
    return page.results;
  };

  // ── another reactor ─────────────────────────────────────────────────────

  /**
   * One that gets operations of this one in whatever order a test loads them,
   * as the reactor in somebody's Connect does.
   */
  async function replica() {
    const other = await build(await newSigner());
    return {
      client: other.client,
      load: async (documentId: string, rows: Operation[]) => {
        const { reactor: own } = other.reactorModule;
        const job = await own.load(documentId, "main", rows);
        const { error } = await other.client.read.waitForJob(job.id);
        if (error) throw new Error(error.message);
      },
      /** All rows of its log, whoever may read them. */
      operations: async (documentId: string): Promise<Operation[]> => {
        const { operationStore } = other.reactorModule;
        const stream = [documentId, "global", "main"] as const;
        return (await operationStore.getSince(...stream, -1)).results;
      },
      quiet: () => quiet(other.reactorModule),
      stop: () => other.reactorModule.reactor.kill().completed,
    };
  }

  return {
    activate,
    client,
    reactor,
    /** Waits until the reactor has judged again whatever it wants to. */
    quiet: () => quiet(reactorModule),
    replica,
    permissions,
    /** What people do past the API, as the Switchboard lets them. */
    doors: doorsOf(rules, permissions, client),
    signer,
    key: signer.app.key,
    run: api.run,
    /** Answers a whole query, as a page sends it. */
    execute: api.execute,
    /** The API itself, for what doesn't come by GraphQL. */
    subgraph,
    person,
    newPerson,
    addDrive,
    create,
    newsroom,
    /** A new post by this author, for whichever publication the drive has. */
    newPost,
    readPost,
    findAll,
    play,
    made,
    send,
    act,
    sync,
    operations,
    stop: () => reactor.kill().completed,
  };
}

/** Waits until nothing is left in the queue, nor comes into it any more. */
async function quiet({
  queue,
  executorManager,
}: InProcessReactorModule): Promise<void> {
  for (let still = 0; still < 5; still++) {
    await new Promise((go) => setTimeout(go, 5));
    const { activeJobs } = executorManager.getStatus();
    if (activeJobs > 0 || (await queue.totalSize()) > 0) still = 0;
  }
}

/** Whose wallet the Switchboard is signed in with. */
export const SWITCHBOARD_WALLET = `0x${"5b".repeat(20)}`;
