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
import { Post } from "../../../document-models/post/index.js";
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
  findAll,
  findPublication,
  isPostOf,
  type DriveId,
  type PublicationDocument,
} from "../permissions/find.js";
import { switchboard } from "../permissions/switchboard.js";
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
import { available } from "./runtime.js";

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
  { args, request, subgraph }: ChannelCall,
  task: (given: Task) => Promise<T>,
): Promise<T> {
  const member = await requireMember(subgraph, request, args.driveId);
  requireRole(member, "manageChannels");
  const channel = channelIn(member.publication, args.channelId);
  if (!channel) throw refusal(new ChannelNotFound());
  pieceOf(channel.moduleId);
  const engine = createEngine(subgraph);
  const { publication } = member;
  return withLock(`connection:${channel.id}`, () =>
    task({ engine, channel, publication }),
  );
}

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
function answerOf(state: State, { accountLabel = "", detail }: Check) {
  const readers = readersIn(accountLabel);
  return {
    state,
    account: accountIn(accountLabel) ?? null,
    readers,
    countedAt: readers === null ? null : new Date().toISOString(),
    problem: detail ?? null,
    signIn: false,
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

/** Whether a post of the publication is going out on the channel right now. */
async function isPosting(
  publication: PublicationDocument,
  channelId: string,
): Promise<boolean> {
  for (const post of await findAll(Post.documentModel.global.id)) {
    if (
      Post.utils.isDocumentOfType(post) &&
      post.state.global.deliveries.some(
        (one) => one.channelId === channelId && one.status === "SENDING",
      ) &&
      // Anybody can make a document that looks like one.
      (await isPostOf(post, publication))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Marks a channel after a send that came back with `reconnect`. It locks the
 * publication, so never call it while holding that lock.
 */
export const needsReconnect = (
  driveId: DriveId,
  channelId: string,
): Promise<void> =>
  withLock(publicationLock(driveId), async () => {
    const publication = await findPublication(driveId);
    const channel = publication && channelIn(publication, channelId);
    // Somebody may have dealt with it meanwhile.
    if (channel?.connectionState !== "CONNECTED" || !publication) return;
    const steps = changes(channel, "NEEDS_RECONNECT");
    const { client: clients } = switchboard();
    await write({ clients }, Publication, publication, steps);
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
      onChannel(call, async ({ engine, channel }) => {
        const { fields } = call.args;
        await honestly(call, engine.connect(channel, fields));
        const piece = pieceOf(channel.moduleId);
        const { authType } = await formOf(call.subgraph, piece);
        if (authType !== "OAUTH2") return tryIt(call, engine, true);
        await record(call, "NEEDS_RECONNECT", null);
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
      "Deletes a channel's connection with its secrets. The channel stays.",
    args: CHANNEL,
    type: DONE,
    resolve: (call) =>
      onChannel(call, async ({ engine, channel, publication }) => {
        if (await isPosting(publication, channel.id)) {
          throw problem(
            "SENDING",
            "A post to this channel is still on its way. Try again when it is out.",
          );
        }
        await honestly(call, engine.disconnect(channel.id));
        await record(call, "DISCONNECTED");
        return true;
      }),
  }),
];
