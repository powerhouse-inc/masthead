/**
 * Connecting channels, for admins. Only this file sets a channel's connection
 * and account in the publication, and it never says "connected" of one that
 * wasn't just tried.
 */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph, type GlobalStateOf } from "document-model";
import { Publication } from "../../../document-models/publication/index.js";
import { ChannelNotFound } from "../../../document-models/publication/v1/errors.js";
import {
  publicationLock,
  requireCaller,
  requireMember,
  requireRole,
} from "../access.js";
import { isAnswer, logFailure, problem, refusal } from "../errors.js";
import { withLock } from "../locks.js";
import {
  byId,
  ifNotGone,
  isDeleted,
  requireCurrent,
} from "../permissions/by-id.js";
import { enforcement } from "../permissions/enforcement.js";
import {
  driveOf,
  findPublication,
  type DriveId,
  type PublicationDocument,
} from "../permissions/find.js";
import { switchboard } from "../permissions/switchboard.js";
import { roomFor } from "../room/rooms.js";
import {
  MastheadConnection,
  MastheadConnectForm,
  MastheadFieldInput,
} from "../schema.js";
import { actions, asMember, CALL, DONE, type Call } from "../shared.js";
import { write } from "../writes.js";
import { accountIn, readersIn } from "./account.js";
import { createEngine, pieceOf, type Check, type Engine } from "./engine.js";
import { formOf, redirectUri } from "./form.js";
import { available, type Host } from "./runtime.js";
import type { Connected } from "./seal-store.js";

type Channel = GlobalStateOf<typeof Publication>["channels"][number];
type State = Channel["connectionState"];

type ChannelCall = Call & { args: { channelId: string } };

const channelIn = ({ state }: PublicationDocument, id: string) =>
  state.global.channels.find((channel) => channel.id === id);

/** What the caller works on, once it is clear that they may. */
interface Task {
  engine: Engine;
  channel: Channel;
  publication: PublicationDocument;
}

/**
 * Runs a task on a channel, for an admin of its publication. The publication
 * isn't locked meanwhile, because a check can take a while. The channel is: what
 * is written about it must be about what was done last.
 */
async function onChannel<T>(
  call: ChannelCall,
  task: (given: Task) => Promise<T>,
): Promise<T> {
  const find = async () => {
    const publication = await publicationOf(call);
    const channel = channelIn(publication, call.args.channelId);
    if (!channel) throw refusal(new ChannelNotFound());
    pieceOf(channel.moduleId);
    return { channel, publication };
  };
  await find();
  return whileMine(call.args.channelId, async () =>
    // It may have been removed while this waited.
    task({ engine: createEngine(call.subgraph), ...(await find()) }),
  );
}

/** The publication, for somebody who may manage its channels. */
async function publicationOf({ args, request, subgraph }: Call) {
  const member = await requireMember(subgraph, request, args.driveId);
  requireRole(member, "manageChannels");
  return member.publication;
}

/** Held for everything that connects a channel or takes its connection away. */
const whileMine = <T>(channelId: string, task: () => Promise<T>) =>
  withLock(`connection:${channelId}`, task);

/**
 * What has to change for the channel to be in this state. `account` is left out
 * to keep the name that is there, and null if whose account it is isn't known.
 */
function changes(
  { id, connectionState, accountLabel }: Channel,
  state: State,
  account?: string | null,
) {
  const isNamed = account === undefined || account === accountLabel;
  if (connectionState === state && isNamed) return [];
  const steps = [
    actions.setChannelConnection({ id, state, accountLabel: account }),
  ];
  // Only this state takes a name away.
  return account === null && accountLabel !== null && state !== "DISCONNECTED"
    ? [actions.setChannelConnection({ id, state: "DISCONNECTED" }), ...steps]
    : steps;
}

/** Writes down how the channel is connected now. */
const record = (call: ChannelCall, state: State, account?: string | null) =>
  asMember(call, "manageChannels", async ({ publication }) => {
    const channel = channelIn(publication, call.args.channelId);
    if (!channel) throw refusal(new ChannelNotFound());
    const steps = changes(channel, state, account);
    if (steps.length > 0) {
      await write(call.request, Publication, publication, steps);
    }
  });

/** Does something that must not leave a channel that only looks connected. */
async function honestly<T>(call: ChannelCall, task: Promise<T>): Promise<T> {
  try {
    return await task;
  } catch (error) {
    // A refusal comes before anything has changed.
    if (!isAnswer(error)) {
      await record(call, "NEEDS_RECONNECT").catch((another: unknown) =>
        logFailure("A channel may look connected, and isn't", another),
      );
    }
    throw error;
  }
}

/** What the app shows of a check, also what it says of the readers. */
function answerOf(
  state: State,
  { accountLabel = "", detail, needsKeys = false }: Check,
) {
  const readers = readersIn(accountLabel);
  return {
    state,
    account: accountIn(accountLabel) ?? null,
    readers,
    countedAt: readers === null ? null : new Date().toISOString(),
    problem: detail ?? null,
    signIn: false,
    needsKeys,
  };
}

/** Tries the connection, and writes down what came of it. */
async function tryIt(
  call: ChannelCall,
  engine: Engine,
  isNew: boolean,
): Promise<ReturnType<typeof answerOf>> {
  const check = await engine.check(call.args.channelId);
  const state = check.ok ? "CONNECTED" : "NEEDS_RECONNECT";
  const answer = answerOf(state, check);
  // An account keeps its name when its sign-in ends. A new one has none yet.
  const keepsName = !check.ok && !isNew;
  await record(call, state, keepsName ? undefined : answer.account);
  return answer;
}

/**
 * Whether a post of the publication is going out on the channel right now.
 * Refuses if one can't be found at the moment, for that could be the one.
 */
async function isPosting(
  publication: PublicationDocument,
  channelId: string,
): Promise<boolean> {
  const room = await roomFor(driveOf(publication));
  for (const id of room.absent) await ifNotGone(id);
  return room
    .unfinished()
    .some(({ state }) =>
      state.deliveries.some(
        (one) => one.channelId === channelId && one.status === "SENDING",
      ),
    );
}

/** Refuses while a post of the publication is going out on the channel. */
async function requireQuiet(
  publication: PublicationDocument,
  channelId: string,
): Promise<void> {
  if (!(await isPosting(publication, channelId))) return;
  throw problem(
    "SENDING",
    "A post to this channel is still on its way. Try again when it is out.",
  );
}

/**
 * What comes after something has changed already. If the publication is busy by
 * then, the answer can't say that nothing was changed.
 */
async function afterwards<T>(task: Promise<T>): Promise<T> {
  try {
    return await task;
  } catch (error) {
    if (!isAnswer(error) || error.extensions.code !== "BUSY") throw error;
    throw problem(
      "INCOMPLETE",
      "Not everything is done yet, because the publication is busy. Try the same again in a minute.",
    );
  }
}

/**
 * Takes a channel's connection away, unless a post is going out there. The
 * publication comes first: if it is busy, nothing has changed, and if this
 * breaks off, the channel doesn't look connected.
 */
async function takeDown(
  call: ChannelCall,
  engine: Engine,
  publication: PublicationDocument,
): Promise<void> {
  const { channelId } = call.args;
  await requireQuiet(publication, channelId);
  const before = channelIn(publication, channelId)?.connectionState;
  await record(call, "NEEDS_RECONNECT");
  try {
    await engine.disconnect(channelId);
  } catch (error) {
    // A refusal comes before the engine has changed anything.
    if (isAnswer(error) && before) await afterwards(record(call, before));
    throw error;
  }
  await afterwards(record(call, "DISCONNECTED"));
}

/**
 * Removes a channel, which `remove` does, after its connection is gone. Without
 * its channel, nobody would find a connection again, and it could still send.
 */
export async function removeConnected<T>(
  { request, subgraph, args: { driveId, id } }: Call & { args: { id: string } },
  remove: () => Promise<T>,
): Promise<T> {
  const call = { request, subgraph, args: { driveId, channelId: id } };
  await publicationOf(call);
  return whileMine(id, async () => {
    const publication = await publicationOf(call);
    const engine = createEngine(subgraph);
    if (channelIn(publication, id) && (await engine.hasConnection(id))) {
      await takeDown(call, engine, publication);
      return afterwards(remove());
    }
    return remove();
  });
}

/**
 * Whether the channel's publication is there and doesn't have it any more, or
 * was deleted. Only that very document can say so. One that isn't found may be
 * hard to find right now, and secrets that are deleted by mistake can't be
 * brought back.
 */
async function isGone({
  channelId,
  publicationId,
}: Connected): Promise<boolean> {
  const found = await byId(publicationId);
  if (!found) return isDeleted(publicationId);
  if (
    // A name can lead to a document, too, and anybody can give theirs one.
    found.header.id !== publicationId ||
    !Publication.utils.isDocumentOfType(found)
  ) {
    return false;
  }
  const { global } = found.state as Partial<typeof found.state>;
  if (!Array.isArray(global?.channels) || channelIn(found, channelId)) {
    return false;
  }
  // It may be shown as it was before it got the channel. Refuses then.
  await requireCurrent(found);
  return true;
}

const LOOK_AGAIN_MS = 5000;
/** The engine starts by itself, later than Masthead. */
const PATIENCE_MS = 5 * 60_000;

/** Waits for the engine, but not forever: it may be turned off. */
async function untilItRuns(engine: Engine): Promise<void> {
  for (let waited = 0; waited < PATIENCE_MS; waited += LOOK_AGAIN_MS) {
    if ((await engine.available()).ok) return;
    await new Promise<void>((go) => {
      setTimeout(go, LOOK_AGAIN_MS).unref();
    });
  }
}

/**
 * For the start: gets every channel ready, and takes down the connections whose
 * channel is gone, as an earlier version of Masthead has left them.
 */
export async function prepareChannels(host: Host): Promise<void> {
  const engine = createEngine(host);
  await engine.prepare();
  if (!(await enforcement()).ok) return;
  const gone: Connected[] = [];
  for (const one of await engine.channels()) {
    const what = "Whether a channel is still there couldn't be checked";
    if (await orLog(what, isGone(one))) gone.push(one);
  }
  if (gone.length === 0) return;
  // If it doesn't run by then, each says so in the log, and the next start
  // tries again.
  await untilItRuns(engine);
  for (const one of gone) {
    await orLog(
      "A connection without a channel is still there",
      whileMine(one.channelId, async () => {
        // A while has passed.
        if (!(await isGone(one))) return;
        await engine.disconnect(one.channelId);
        logFailure(
          `Channel ${one.channelId}`,
          `it isn't there any more in publication ${one.publicationId}, or that was deleted, so its connection and secrets are deleted now as well`,
        );
      }),
    );
  }
}

/** For the start, which goes on with the next channel after a failure. */
const orLog = <T>(what: string, task: Promise<T>): Promise<T | undefined> =>
  task.catch((error: unknown) => {
    logFailure(what, error);
    return undefined;
  });

/**
 * Marks a channel after a send that came back with `reconnect`, so that other
 * posts for it say so before their time. Hold the publication's lock.
 */
export async function noteReconnect(
  publication: PublicationDocument,
  channelId: string,
): Promise<void> {
  const channel = channelIn(publication, channelId);
  // Somebody may have dealt with it meanwhile.
  if (channel?.connectionState !== "CONNECTED") return;
  const { client: clients } = switchboard();
  const steps = changes(channel, "NEEDS_RECONNECT");
  await write({ clients }, Publication, publication, steps);
}

/** The same for whoever doesn't hold that lock. */
export const needsReconnect = (
  driveId: DriveId,
  channelId: string,
): Promise<void> =>
  withLock(publicationLock(driveId), async () => {
    const publication = await findPublication(driveId);
    if (publication) await noteReconnect(publication, channelId);
  });

const CHANNEL = { ...CALL, channelId: ph.OID({ required: true }) };

export const connectionEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.query("mastheadConnectForm", {
    description: "What a person has to enter to connect a channel.",
    args: { moduleId: ph.String({ required: true }) },
    type: ph.ref(MastheadConnectForm, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      requireCaller(request, "connect a channel");
      const piece = pieceOf(args.moduleId);
      const state = await available(subgraph);
      if (!state.ok) throw problem("WORKFLOWS_OFF", state.reason);
      const { authType, description, fields } = await formOf(subgraph, piece);
      const signIn = authType === "OAUTH2";
      return {
        description,
        fields,
        signIn,
        redirectUri: signIn ? await redirectUri(subgraph) : null,
      };
    },
  }),

  schema.mutation("mastheadConnect", {
    description:
      "Saves how to sign in to a channel, in place of what was there, and tries it. Posts nothing.",
    args: {
      ...CHANNEL,
      fields: ph.list(ph.ref(MastheadFieldInput, { required: true }), {
        required: true,
        description:
          "All fields of the form, also those that haven't changed. Nobody can read them again.",
      }),
    },
    type: ph.ref(MastheadConnection, { required: true }),
    resolve: (call) =>
      onChannel(call, async ({ engine, channel, publication }) => {
        const { fields } = call.args;
        const publicationId = publication.header.id;
        await honestly(
          call,
          engine.connect({ ...channel, publicationId }, fields),
        );
        const piece = pieceOf(channel.moduleId);
        const { authType } = await formOf(call.subgraph, piece);
        if (authType !== "OAUTH2") return afterwards(tryIt(call, engine, true));
        await afterwards(record(call, "NEEDS_RECONNECT", null));
        return { ...answerOf("NEEDS_RECONNECT", { ok: false }), signIn: true };
      }),
  }),

  schema.mutation("mastheadStartSignIn", {
    description:
      "Where to send the person to sign in to a channel. Once they are back, call mastheadCheckChannel.",
    args: CHANNEL,
    type: ph.String({ required: true }),
    resolve: (call) =>
      onChannel(call, async ({ engine, channel }) => {
        const { url } = await engine.startSignIn(channel.id);
        return url;
      }),
  }),

  schema.mutation("mastheadCheckChannel", {
    description:
      "Tries a channel's connection, and counts the readers of a newsletter. Posts nothing.",
    args: CHANNEL,
    type: ph.ref(MastheadConnection, { required: true }),
    resolve: (call) =>
      onChannel(call, ({ engine }) => tryIt(call, engine, false)),
  }),

  schema.mutation("mastheadDisconnect", {
    description:
      "Deletes a channel's connection with its secrets. The channel stays. Also for a channel that is gone and has left its connection behind.",
    args: CHANNEL,
    type: DONE,
    resolve: async (call) => {
      const { channelId } = call.args;
      const publication = await publicationOf(call);
      if (!channelIn(publication, channelId)) {
        const engine = createEngine(call.subgraph);
        await whileMine(channelId, async () => {
          const channels = await engine.channels();
          const left = channels.find((one) => one.channelId === channelId);
          // It may as well be another publication's.
          if (left?.publicationId !== publication.header.id) {
            throw refusal(new ChannelNotFound());
          }
          await requireQuiet(publication, channelId);
          await engine.disconnect(channelId);
        });
        return true;
      }
      return onChannel(call, async ({ engine, publication }) => {
        await takeDown(call, engine, publication);
        return true;
      });
    },
  }),
];
