/**
 * The bridge to the Switchboard's workflow engine. Masthead decides that a post
 * goes out, and the engine sends it: each channel has a hidden workflow with one
 * step, which runs our piece's action once.
 *
 * `docs/engine-notes.md` says what a maintainer has to know.
 */
import { randomBytes } from "node:crypto";
import { moduleById, modules } from "../../../integrations/registry.js";
import { SEAL_KEY, sealOf, type Sealed } from "../../../pieces/shared/seal.js";
import type { PublishInput } from "../../../integrations/types.js";
import { logFailure, problem } from "../errors.js";
import { sayOnce } from "../../../processors/post-index/patience.js";
import { withLock, withLongLock } from "../locks.js";
import { enforcement } from "../permissions/enforcement.js";
import { accountIn } from "./account.js";
import {
  allowOperations,
  allWorkflows,
  apply,
  deleteDocument,
  findDocument,
  hasDocuments,
  needDocument,
  requireFindable,
} from "./documents.js";
import { lockedDrive } from "./drive.js";
import { filledIn, formOf, redirectUri } from "./form.js";
import {
  keysProblem,
  outcomeOf,
  resultOf,
  unexplained,
  signInProblem,
  type Run,
  type SendResult,
} from "./results.js";
import { isDeliveryId, lookUp, type Journal } from "./runs.js";
import { AskLater, ask, available, tell, type Host } from "./runtime.js";
import { deleteSecrets, replaceSecrets } from "./secrets.js";
import { sealKeys, type Connected } from "./seal-store.js";
import { tries } from "./tries.js";
import {
  act,
  connectionActions,
  definitionActions,
  forgetAccount,
  isUpToDate,
  payloadOf,
  type Piece,
  type Workflow,
} from "./workflows.js";

/** Why a post isn't to be sent any more, or undefined if it still is. */
export type Stop = () => Promise<string | undefined>;

export interface Engine {
  /** Whether channels can be used here, or what has to be done first. */
  available(): Promise<{ ok: true } | { ok: false; reason: string }>;

  /** For the start: locks the drive, and moves the workflows to our version. */
  prepare(): Promise<void>;

  /** Whether a channel has a connection, or what is left of one. */
  hasConnection(channelId: string): Promise<boolean>;
  /** Every channel that has one, and the publication it was connected for. */
  channels(): Promise<Connected[]>;

  /** Saves how to sign in to a channel, in place of what was there. */
  connect(
    channel: { id: string; moduleId: string; publicationId: string },
    fields: readonly { name: string; value: string }[],
  ): Promise<{ connectionId: string; workflowId: string }>;

  /** For channels with a sign-in page: where to send the person. */
  startSignIn(channelId: string): Promise<{ url: string }>;

  /** Tries the connection. Posts nothing. */
  check(channelId: string): Promise<Check>;

  /**
   * Whose account the channel posts to, as of the last check, to see whether a
   * repeat would go to another one. Undefined if that isn't known.
   */
  accountOf(channelId: string): Promise<string | undefined>;

  /**
   * Sends once. Without `repeat`, a delivery that has a run already isn't sent
   * again; its result comes back, unless nothing was sent.
   *
   * With `repeat`, which says that an earlier try may have gone out, "not-sent"
   * and "refused" come back only if every earlier try is known.
   *
   * It can wait long for its turn. So `stop` is asked once more right before the
   * engine is told to start, while no other post to the channel can begin. With a
   * reason from it, nothing starts, and the reason comes back as "not-sent".
   *
   * Throws `AskLater` if nobody can say what happened. Then ask `outcome`.
   */
  send(
    channelId: string,
    deliveryId: string,
    input: Omit<PublishInput, "deliveryId">,
    stop?: Stop,
  ): Promise<SendResult>;

  /**
   * What became of a delivery, also after a restart. `since` is when it was
   * claimed. "Not-sent" and "refused" come back only if every try is known, and
   * the channel wasn't connected anew since. Throws `AskLater` while nobody can
   * say, which never means that nothing was sent.
   */
  outcome(
    channelId: string,
    deliveryId: string,
    since: Date,
  ): Promise<SendResult>;

  /** Takes the workflow off, deletes the secrets, and then the documents. */
  disconnect(channelId: string): Promise<void>;
}

export interface Check {
  ok: boolean;
  /** The account's name. Only from a connection that works. */
  accountLabel?: string;
  /** What is wrong with it. */
  detail?: string;
  /** Whether only connecting again helps, and no sign-in and no waiting. */
  needsKeys?: boolean;
}

// ── what people are told ──────────────────────────────────────────────────

const notSent = (why: string): SendResult => ({
  kind: "not-sent",
  reason: `Nothing was sent. ${why}`,
});

const UNFINISHED =
  "The connection of this channel isn't complete. Connect it again under Integrations.";

const NO_KEY =
  "Masthead has lost its key for this channel, and sends nothing without it. Connect the channel again under Integrations.";

const notConnected = () =>
  problem(
    "NOT_CONNECTED",
    "This channel isn't connected. Connect it under Integrations first.",
  );

const onItsWay = () =>
  problem(
    "SENDING",
    "A post to this channel is still on its way. Try again when it is out.",
  );

// ── one thing at a time ───────────────────────────────────────────────────

/** Held for everything that signs in to a channel, or changes how. */
const lockOf = (channelId: string) => `channel:${channelId}`;

/** Kept on `globalThis`, like the locks, for a reload of the code. */
const KEY = Symbol.for("masthead.sending");
const holder = globalThis as { [KEY]?: Map<string, Set<string>> };
/** The deliveries that this process is sending right now, by channel. */
const sending = (holder[KEY] ??= new Map<string, Set<string>>());

async function whileSending<T>(
  channelId: string,
  deliveryId: string,
  task: () => Promise<T>,
): Promise<T> {
  const deliveries = sending.get(channelId) ?? new Set();
  sending.set(channelId, deliveries.add(deliveryId));
  try {
    return await task();
  } finally {
    deliveries.delete(deliveryId);
  }
}

const isSending = (channelId: string, deliveryId?: string) => {
  const deliveries = sending.get(channelId);
  return deliveryId === undefined
    ? Boolean(deliveries?.size)
    : Boolean(deliveries?.has(deliveryId));
};

/** Runs a task for a person, who doesn't wait until a post is out. */
async function forPerson<T>(
  host: Host,
  channelId: string,
  task: () => Promise<T>,
): Promise<T> {
  const state = await available(host);
  if (!state.ok) throw problem("WORKFLOWS_OFF", state.reason);
  if (isSending(channelId)) throw onItsWay();
  return withLock(lockOf(channelId), task);
}

// ── the workflow ──────────────────────────────────────────────────────────

/** The piece that posts to a module's channels. */
export function pieceOf(moduleId: string): Piece {
  const delivery = moduleById(moduleId)?.delivery;
  if (delivery?.kind === "piece") return delivery;
  throw problem(
    "NO_CONNECTION_NEEDED",
    "This channel needs no connection: Masthead doesn't sign in anywhere for it.",
  );
}

/** The piece as this version of Masthead has it, for a workflow saved before. */
function currentPiece(pieceName: string): Piece | undefined {
  for (const { delivery } of modules) {
    if (delivery.kind === "piece" && delivery.pieceName === pieceName) {
      return delivery;
    }
  }
  return undefined;
}

/**
 * Makes sure that the workflow runs exactly what this version of Masthead
 * means. Our pieces have the package's version, so after an update it names one
 * that is gone. Returns why it can't be used, if it can't.
 */
async function bringUpToDate(workflow: Workflow): Promise<string | undefined> {
  const { global } = workflow.state;
  const step = global.steps.at(0);
  if (!step?.connectionId) return UNFINISHED;
  const piece = currentPiece(step.pieceName);
  if (!piece) return "Masthead doesn't post to this service any more.";
  await allowOperations("workflow", workflow);
  if (!isUpToDate(global, piece, step.connectionId)) {
    await apply(
      workflow.header.id,
      definitionActions(global, piece, step.connectionId),
    );
  }
  return undefined;
}

const RESOLUTIONS = `query ($workflowId: String!) {
  workflowRuntime {
    blockResolutions(workflowId: $workflowId) { kind match note }
  }
}`;

/** Why the workflow can't send right now, or nothing if it can. */
async function obstacle(
  host: Host,
  channelId: string,
  workflow: Workflow,
): Promise<string | undefined> {
  // It stays off while somebody changes the connection, and after a crash then.
  if (workflow.state.global.status !== "ENABLED") return UNFINISHED;
  if (!(await findDocument("connection", channelId))) return UNFINISHED;
  try {
    await lockedDrive();
  } catch (error) {
    logFailure("The drive of the channels isn't locked", error);
    return "Others can reach the connections of Masthead's channels, so it doesn't use them. Ask whoever runs this Switchboard to look at its log.";
  }
  const reason = await bringUpToDate(workflow);
  if (reason) return reason;

  // The engine would quietly run another version in its place.
  const { blockResolutions } = await ask<{
    blockResolutions: { kind: string; match: string; note: string | null }[];
  }>(host, RESOLUTIONS, { workflowId: workflow.header.id });
  const step = blockResolutions.find(({ kind }) => kind === "action");
  if (step?.match === "exact") return undefined;
  logFailure("A channel's piece isn't there", step?.note);
  return "The Switchboard has another version of Masthead's parts than Masthead itself. Ask whoever runs it to restart it.";
}

// ── sending ───────────────────────────────────────────────────────────────

/** How long a send waits for another post to the same channel. */
const PATIENCE_MS = 15 * 60_000;
const LOOK_AGAIN_MS = 2000;

const pause = () =>
  new Promise<void>((go) => {
    setTimeout(go, LOOK_AGAIN_MS);
  });

/**
 * The payload of a send: the post, and on top Masthead's seal, so the piece
 * posts only what Masthead decided.
 */
function sealed(
  key: string,
  workflow: Workflow,
  input: PublishInput,
): Record<string, unknown> {
  const payload = payloadOf(input);
  const connectionId = workflow.state.global.steps.at(0)?.connectionId ?? "";
  // Over exactly the values the piece gets, so its own reading matches.
  return {
    ...payload,
    sealConnectionId: connectionId,
    seal: sealOf(key, connectionId, payload as Sealed),
  };
}

/** A fresh seal key, as it is written to the table and to the connection. */
const newSealKey = () => randomBytes(32).toString("hex");

/** In place of the result of an earlier try that nobody can find any more. */
const LOST: SendResult = {
  kind: "unclear",
  reason:
    "Masthead doesn't know what became of an earlier try, for example because the channel was disconnected since. Look at the channel before you send it again.",
};

/** What a run says of its post. What people aren't told, the log has. */
function explained(run: Run): SendResult {
  const words = unexplained(run);
  if (words)
    sayOnce("A send failed in a way that Masthead doesn't know", words);
  return resultOf(run);
}

/**
 * What is known of a delivery's earlier tries, the newest first. "Not sent" and
 * "refused" are said only by somebody who has seen every one of them. The
 * journal can lose runs, so it is compared with what Masthead has noted itself,
 * and with a run's own word that it wasn't the first.
 */
function resultsOf({ runs }: Journal, begun: number | undefined): SendResult[] {
  const isWhole =
    begun !== undefined && runs.length >= begun && !runs.at(-1)?.isRepeat;
  return [...runs.map(explained), ...(isWhole ? [] : [LOST])];
}

/** Whether the outcome of the earlier runs is the answer to another `send`. */
const isSettled = ({ kind }: SendResult, isRepeat: boolean) =>
  kind === "sent" || kind === "running" || (kind !== "not-sent" && !isRepeat);

const NO_RUNS: Journal = { runs: [], isBusy: false };

async function sendOnce(
  host: Host,
  channelId: string,
  input: PublishInput,
  stop?: Stop,
): Promise<SendResult> {
  const { deliveryId, repeat = false } = input;
  const workflow = await findDocument("workflow", channelId);
  const look = async () =>
    workflow ? lookUp(host, workflow.header.id, deliveryId) : NO_RUNS;
  const patientUntil = Date.now() + PATIENCE_MS;
  let journal = await look();
  const begun = await tries().runsOf(channelId, deliveryId);
  const earlier = () => {
    // Whoever asks for a repeat knows of an earlier try.
    const isKnown = !repeat || journal.runs.length > 0;
    return resultsOf(journal, isKnown ? begun : undefined);
  };
  // After a restart, the engine goes on by itself with what was waiting.
  while (journal.isBusy && Date.now() < patientUntil) {
    const known = outcomeOf(earlier());
    if (known && isSettled(known, repeat)) return known;
    await pause();
    journal = await look();
  }
  const known = outcomeOf(earlier());
  if (known && isSettled(known, repeat)) return known;

  let result: SendResult;
  if (!workflow) {
    result = notSent(
      "This channel isn't connected. Connect it under Integrations.",
    );
  } else if (journal.isBusy) {
    result = notSent(
      "Another post to this channel is still on its way. Send it again when that one is out.",
    );
  } else {
    const before = Math.max(begun ?? 0, journal.runs.length);
    result = await fire(host, channelId, workflow, input, {
      ...{ earlier: journal.runs, before, stop },
    });
  }
  return outcomeOf([result, ...earlier()]) ?? result;
}

async function fire(
  host: Host,
  channelId: string,
  workflow: Workflow,
  input: PublishInput,
  {
    earlier,
    before,
    stop,
  }: {
    earlier: Journal["runs"];
    /** How many runs were begun for the delivery until now. */
    before: number;
    stop: Stop | undefined;
  },
): Promise<SendResult> {
  const reason = await obstacle(host, channelId, workflow);
  if (reason) return notSent(reason);
  // Without it, the piece would refuse the post.
  const key = await sealKeys().get(channelId);
  if (!key) return notSent(NO_KEY);
  const { deliveryId, repeat: isRepeat } = input;
  const workflowId = workflow.header.id;
  await tries().began(channelId, deliveryId, before + 1);
  // After the note: another process that asks now can't be told that nothing
  // was sent, and so can't send it itself.
  const over = await stop?.().catch((error: unknown) => {
    logFailure("Nobody can say whether a post is still to be sent", error);
    return "Masthead couldn't make sure that this may still go out. It tries again.";
  });
  if (over !== undefined) {
    await tries().began(channelId, deliveryId, before);
    return notSent(over);
  }
  let result: SendResult;
  try {
    const payload = sealed(key, workflow, input);
    const run = await tell<Run>(host, "fire", { workflowId, payload });
    result = explained({ ...run, isRepeat });
  } catch (error) {
    logFailure("The workflow engine didn't finish a send", error);
    // It may have begun all the same, and only the journal knows. This throws
    // if that can't be read either.
    const { runs } = await lookUp(host, workflowId, deliveryId);
    // Not by their number: an old one may be pruned at the same moment.
    const begun = runs.find(({ id }) => !earlier.some((one) => one.id === id));
    result = begun
      ? explained(begun)
      : notSent("The workflow engine didn't start. Send it again in a moment.");
  }
  // This run did nothing, so nobody misses it if the journal loses it.
  if (result.kind === "not-sent") {
    await tries().began(channelId, deliveryId, before);
  }
  return result;
}

async function outcome(
  host: Host,
  channelId: string,
  deliveryId: string,
  since: Date,
): Promise<SendResult> {
  if (isSending(channelId, deliveryId)) return { kind: "running" };
  const workflow = await findDocument("workflow", channelId);
  if (!workflow) return LOST;
  const { id, createdAtUtcIso } = workflow.header;
  // Before the journal, which then has at least as many.
  const begun = await tries().runsOf(channelId, deliveryId);
  const journal = await lookUp(host, id, deliveryId);
  if (isSending(channelId, deliveryId)) return { kind: "running" };
  // The runs from before a new connection went with the old one.
  const isNewer = Date.parse(createdAtUtcIso) > since.getTime();
  const known = outcomeOf(resultsOf(journal, isNewer ? undefined : begun));
  if (known) return known;
  return notSent("The Switchboard stopped before it began. Send it again.");
}

/** Whatever goes wrong here, nobody knows yet what became of the post. */
async function orAskLater<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (error) {
    if (error instanceof AskLater) throw error;
    logFailure("A send couldn't be looked up", error);
    throw new AskLater("The Switchboard can't say right now");
  }
}

// ── the engine ────────────────────────────────────────────────────────────

const setStatus = (status: "ENABLED" | "DISABLED") =>
  act("SET_WORKFLOW_STATUS", { status });

/** Turns the channel's workflow off, unless something is still going out. */
async function turnOff(host: Host, channelId: string): Promise<void> {
  await requireFindable(channelId);
  const workflow = await findDocument("workflow", channelId);
  if (!workflow) return;
  const { id } = workflow.header;
  if ((await lookUp(host, id)).isBusy) throw onItsWay();
  if (workflow.state.global.status === "ENABLED") {
    await apply(id, [setStatus("DISABLED")]);
  }
}

/** Everything about the channels, for a subgraph of this Switchboard. */
export function createEngine(host: Host): Engine {
  return {
    available: () => available(host),

    async prepare() {
      if (!(await enforcement()).ok) return;
      await lockedDrive();
      for (const { state } of await allWorkflows()) {
        const { channelId } = state.global;
        try {
          await withLongLock(lockOf(channelId), async () => {
            const workflow = await findDocument("workflow", channelId);
            if (workflow) await bringUpToDate(workflow);
            const connection = await findDocument("connection", channelId);
            if (connection) await allowOperations("connection", connection);
          });
        } catch (error) {
          // Each send tries it again.
          logFailure("A channel couldn't be moved to this version", error);
        }
      }
    },

    channels: () => sealKeys().channels(),
    hasConnection: hasDocuments,

    async connect({ id: channelId, moduleId, publicationId }, fields) {
      const piece = pieceOf(moduleId);
      return forPerson(host, channelId, async () => {
        const form = await formOf(host, piece);
        const { config, secrets } = filledIn(form, fields);
        // Off until it is complete, so that nothing goes out half-way.
        await turnOff(host, channelId);
        // The table first, so that whatever a crash leaves behind is in it. The
        // connection gets the same key before the workflow is turned on again.
        const sealKey = newSealKey();
        await sealKeys().set({ channelId, publicationId }, sealKey);
        const connectionId = await needDocument("connection", channelId, (id) =>
          deleteSecrets(host, id),
        );
        await apply(
          connectionId,
          connectionActions(piece, form.authType, config),
        );
        await replaceSecrets(
          host,
          connectionId,
          new Map([...secrets, [SEAL_KEY, sealKey]]),
        );
        const workflowId = await needDocument("workflow", channelId);
        const workflow = await findDocument("workflow", channelId);
        await apply(workflowId, [
          ...definitionActions(
            workflow?.state.global ?? { steps: [] },
            piece,
            connectionId,
          ),
          setStatus("ENABLED"),
        ]);
        return { connectionId, workflowId };
      });
    },

    async startSignIn(channelId) {
      return forPerson(host, channelId, async () => {
        const connection = await findDocument("connection", channelId);
        if (!connection) throw notConnected();
        if (connection.state.global.authType !== "OAUTH2") {
          throw problem(
            "NO_SIGN_IN_PAGE",
            "This channel has no sign-in page. Fill in its form instead.",
          );
        }
        if (!(await redirectUri(host))) {
          throw problem(
            "NO_PUBLIC_ADDRESS",
            "The Switchboard doesn't know its own address, so the sign-in couldn't come back to it. Whoever runs it has to set PUBLIC_URL and restart it.",
          );
        }
        const { authorizationUrl: url } = await tell<{
          authorizationUrl: string;
        }>(host, "startOAuth", { connectionId: connection.header.id });
        // It may be somebody else's account soon, whose name can't be read.
        await apply(connection.header.id, [forgetAccount()]);
        return { url };
      });
    },

    async check(channelId) {
      return forPerson(host, channelId, async () => {
        const connection = await findDocument("connection", channelId);
        const workflow = await findDocument("workflow", channelId);
        if (!connection || !workflow) throw notConnected();
        if (workflow.state.global.status !== "ENABLED") {
          return { ok: false, detail: UNFINISHED, needsKeys: true };
        }
        if (!(await sealKeys().get(channelId))) {
          return { ok: false, detail: NO_KEY, needsKeys: true };
        }
        const { ok, detail, accountLabel } = await tell<{
          ok: boolean;
          detail: string | null;
          accountLabel: string | null;
        }>(host, "checkConnection", { connectionId: connection.header.id });
        if (ok) return accountLabel ? { ok, accountLabel } : { ok };
        const lost = keysProblem(detail ?? "");
        if (lost) return { ok, detail: lost, needsKeys: true };
        // The name is from before then, and so is a number of readers in it.
        return { ok, detail: signInProblem(detail ?? "") ?? detail ?? "" };
      });
    },

    async accountOf(channelId) {
      const connection = await findDocument("connection", channelId);
      const { status, accountLabel } = connection?.state.global ?? {};
      return status === "OK" && accountLabel
        ? accountIn(accountLabel)
        : undefined;
    },

    async send(channelId, deliveryId, input, stop) {
      if (!isDeliveryId(deliveryId)) {
        const why = "Its delivery id has other signs than A-Z, 0-9, . _ -.";
        return input.repeat ? LOST : notSent(why);
      }
      return whileSending(channelId, deliveryId, async () => {
        // Before it waits, so that it is known not to have begun. A repeat says
        // that there was a run already. The journal will never have that one, so
        // the delivery stays unclear.
        const before = input.repeat ? 1 : 0;
        await orAskLater(() => tries().expect(channelId, deliveryId, before));
        return withLongLock(lockOf(channelId), () =>
          orAskLater(() =>
            sendOnce(host, channelId, { ...input, deliveryId }, stop),
          ),
        );
      });
    },

    outcome: (channelId, deliveryId, since) =>
      orAskLater(() => outcome(host, channelId, deliveryId, since)),

    async disconnect(channelId) {
      await forPerson(host, channelId, async () => {
        await turnOff(host, channelId);
        await deleteDocument("connection", channelId, (id) =>
          deleteSecrets(host, id),
        );
        await deleteDocument("workflow", channelId);
        await sealKeys().remove(channelId);
      });
    },
  };
}
