/**
 * What a channel's connection and workflow look like: one workflow, started by
 * hand, whose one step runs our piece's action exactly once.
 */
import {
  canonicalJson,
  createAction,
  type Action,
  type PHDocument,
} from "document-model";
import type {
  ConnectionAction,
  ConnectionState,
} from "@powerhousedao/workflow/document-models/connection";
import type {
  WorkflowAction,
  WorkflowState,
} from "@powerhousedao/workflow/document-models/workflow";
import type {
  IntegrationModule,
  PublishInput,
} from "../../../integrations/types.js";
import { LONGEST_WAIT_SECONDS } from "../../../pieces/shared/seal.js";

/** The parts of a module's description that say which piece posts there. */
export type Piece = Extract<IntegrationModule["delivery"], { kind: "piece" }>;

/** Whose they are. No operation of these models changes it. */
interface Belonging {
  driveId: string;
  channelId: string;
}
export type Connection = PHDocument & {
  state: { global: ConnectionState & Belonging };
};
export type Workflow = PHDocument & {
  state: { global: WorkflowState & Belonging };
};

type Engines = ConnectionAction | WorkflowAction;
type InputOf<T extends Engines["type"]> = Extract<
  Engines,
  { type: T }
>["input"];

/** An action for one of the two. Their models are the Switchboard's. */
export const act = <T extends Engines["type"]>(
  type: T,
  input: InputOf<T>,
): Action => createAction<Action>(type, input, undefined, undefined, "global");

// ── the workflow ──────────────────────────────────────────────────────────

/**
 * How long a run may wait before its step begins. The seal on a post holds a
 * little longer. It lies above the time that any of our pieces takes, or a run
 * could be called off before its time.
 */
export const RUN_LIMIT_SECONDS = LONGEST_WAIT_SECONDS;

const TRIGGER = "trigger";
const STEP = "publish";

/**
 * The names of a piece's inputs. `satisfies` fails when one is missing. The
 * delivery id is the first: the journal keeps only the beginning of a long
 * payload, and a run is found by its delivery.
 */
const INPUTS = Object.keys({
  deliveryId: true,
  repeat: true,
  role: true,
  title: true,
  text: true,
  html: true,
  markdown: true,
  excerpt: true,
  tags: true,
  link: true,
  canonicalUrl: true,
  media: true,
} satisfies Record<keyof PublishInput, true>) as (keyof PublishInput)[];

/**
 * What a run is started with. The engine takes an id of a document at the top
 * for something to check access to, so only these names are passed on.
 */
export const payloadOf = (input: PublishInput): Record<string, unknown> =>
  Object.fromEntries(INPUTS.map((name) => [name, input[name] ?? null]));

/** How the workflow has to be. The engine fills in the rest. */
function wanted(piece: Piece, connectionId: string) {
  return {
    policy: {
      // Masthead queues by itself. The engine's own queue would send later.
      concurrency: "PARALLEL",
      onFailure: "IGNORE",
      runTimeoutSeconds: RUN_LIMIT_SECONDS,
    },
    trigger: {
      id: TRIGGER,
      pieceName: "@powerhousedao/piece-core",
      pieceVersion: "0.0.0",
      triggerName: "manual",
      config: {},
    },
    step: {
      id: STEP,
      key: STEP,
      name: "Publish",
      pieceName: piece.pieceName,
      pieceVersion: piece.pieceVersion,
      actionName: piece.actionName,
      connectionId,
      // Only references. The engine evaluates what stands here, so a post never
      // does. The two seal fields go with the content, so the piece can check
      // what Masthead signed.
      config: Object.fromEntries(
        [...INPUTS, "seal", "sealConnectionId"].map((name) => [
          name,
          `{{trigger.payload.${name}?}}`,
        ]),
      ),
      // Only the step's own number counts, not the policy's. No timeout, so
      // that the piece's own holds.
      retry: {
        maxAttempts: 1,
        backoff: "FIXED",
        initialDelaySeconds: 0,
        maxDelaySeconds: 0,
        retryOn: [],
      },
    },
    edge: { id: "start", from: TRIGGER, to: STEP, port: "next" },
  } as const;
}

type Definition = Pick<
  WorkflowState,
  "trigger" | "steps" | "edges" | "variables" | "policy"
>;

/** What of a definition decides how a run goes, for a comparison. */
function essence({ trigger, steps, edges, variables, policy }: Definition) {
  return {
    trigger: trigger && {
      id: trigger.id,
      pieceName: trigger.pieceName,
      pieceVersion: trigger.pieceVersion,
      triggerName: trigger.triggerName,
      connectionId: trigger.connectionId ?? null,
      config: trigger.config,
    },
    steps: steps.map((step) => ({
      id: step.id,
      key: step.key,
      pieceName: step.pieceName,
      pieceVersion: step.pieceVersion,
      actionName: step.actionName,
      connectionId: step.connectionId ?? null,
      reactorConnectionId: step.reactorConnectionId ?? null,
      config: step.config,
      attempts: step.retry?.maxAttempts ?? null,
      timeoutSeconds: step.timeoutSeconds ?? null,
      skip: step.skip ?? null,
    })),
    edges: edges.map(({ from, to, port, condition }) => ({
      from,
      to,
      port,
      condition: condition ?? null,
    })),
    variables: variables.length,
    policy: {
      concurrency: policy.concurrency,
      maxParallelRuns: policy.maxParallelRuns ?? null,
      onFailure: policy.onFailure,
      runTimeoutSeconds: policy.runTimeoutSeconds,
    },
  };
}

/**
 * Whether the workflow sends as it has to: both what runs, which is the
 * published copy, and the draft, which is what the engine tells versions of.
 */
export function isUpToDate(
  { published, ...draft }: WorkflowState,
  piece: Piece,
  connectionId: string,
): boolean {
  const { policy, trigger, step, edge } = wanted(piece, connectionId);
  const expected = canonicalJson({
    trigger: { ...trigger, connectionId: null },
    steps: [
      {
        id: step.id,
        key: step.key,
        pieceName: step.pieceName,
        pieceVersion: step.pieceVersion,
        actionName: step.actionName,
        connectionId,
        reactorConnectionId: null,
        config: step.config,
        attempts: 1,
        timeoutSeconds: null,
        skip: null,
      },
    ],
    edges: [{ from: edge.from, to: edge.to, port: edge.port, condition: null }],
    variables: 0,
    policy: { ...policy, maxParallelRuns: null },
  });
  return [published, draft].every(
    (one) => one && canonicalJson(essence(one)) === expected,
  );
}

/** Makes the workflow what it has to be, and publishes it. */
export function definitionActions(
  { steps }: Pick<WorkflowState, "steps">,
  piece: Piece,
  connectionId: string,
) {
  const { policy, trigger, step, edge } = wanted(piece, connectionId);
  return [
    act("SET_WORKFLOW_NAME", { name: "Masthead channel" }),
    act("SET_POLICY", policy),
    act("SET_TRIGGER", trigger),
    // With a step, its edge goes, too.
    ...steps.map(({ id }) => act("REMOVE_STEP", { id })),
    act("ADD_STEP", { ...step, retry: { ...step.retry, retryOn: [] } }),
    act("ADD_EDGE", edge),
    act("PUBLISH_WORKFLOW", { publishedAt: new Date().toISOString() }),
  ];
}

// ── the connection ────────────────────────────────────────────────────────

/** Forgets the name of the account. A check keeps an old one otherwise. */
export const forgetAccount = () =>
  act("SET_ACCOUNT_LABEL", { accountLabel: "" });

/**
 * Sets everything of a connection that isn't secret. The name of the account
 * goes, because the new sign-in may be somebody else's.
 */
export const connectionActions = (
  piece: Piece,
  authType: string,
  config: Record<string, unknown>,
) => [
  act("SET_CONNECTION_NAME", { name: "Masthead channel" }),
  act("SET_CONNECTOR", {
    connectorId: piece.pieceName,
    authType: authType as InputOf<"SET_CONNECTOR">["authType"],
  }),
  forgetAccount(),
  act("SET_CONFIG", { config }),
];

/**
 * All operations that we or the engine run on the two documents. The policy of
 * each allows the Switchboard these and nobody anything.
 */
export const OPERATIONS = {
  connection: [
    "SET_CONNECTION_NAME",
    "SET_CONNECTOR",
    "SET_ACCOUNT_LABEL",
    "SET_CONFIG",
    "SET_CONFIG_VALUE",
    "SET_SECRET_REF",
    "REMOVE_SECRET_REF",
    "RECORD_CHECK_RESULT",
  ],
  workflow: [
    "SET_WORKFLOW_NAME",
    "SET_POLICY",
    "SET_TRIGGER",
    "ADD_STEP",
    "REMOVE_STEP",
    "ADD_EDGE",
    "PUBLISH_WORKFLOW",
    "SET_WORKFLOW_STATUS",
  ],
} satisfies Record<string, Engines["type"][]>;
