/**
 * A workflow engine in memory, for tests on the Switchboard of `../testing.ts`:
 *
 *     const engine = new EngineDouble();
 *     const api = createTestApi({ graphqlManager: engine.graphqlManager });
 *     engine.piece = () => Promise.resolve({ id: "1", url: "https://…" });
 *
 * It lets people in by the Switchboard's rules, evaluates a step's settings and
 * keeps a journal, as the real one does. Whether it does so rightly is a matter
 * for `pnpm test:engine`, which runs the real one.
 */
import type {
  IAuthorizationService,
  SubgraphArgs,
} from "@powerhousedao/reactor-api";
import { createAction } from "document-model";
import { NotApproved } from "../../../pieces/shared/errors.js";
import {
  checkSeal,
  SEAL_KEY,
  SEALED_CONTENT,
  type Sealed,
} from "../../../pieces/shared/seal.js";
import { randomUUID } from "node:crypto";
import manifest from "../../../package.json" with { type: "json" };
import { switchboard } from "../permissions/switchboard.js";
import type { Run, Step } from "./results.js";
import type { Connection, Workflow } from "./workflows.js";

interface StoredRun extends Run {
  id: string;
  workflowId: string;
  startedAt: string;
  triggerPayload: unknown;
}

interface Caller {
  user?: { address: string };
}

/** What a piece gets, with its settings evaluated. */
export interface Sent {
  input: { [name: string]: unknown; deliveryId: string };
  auth: Record<string, unknown>;
  pieceVersion: string;
}

const STOPPED =
  "Reactor stopped before the run finished; steps completed before then were journaled";

/** The most of a payload that the journal keeps whole, and how much of others. */
const [WHOLE, BEGINNING] = [262_144, 32_768];

type DocumentId = Parameters<IAuthorizationService["canRead"]>[0];

const read = <T extends Workflow | Connection>(id: string): Promise<T> =>
  switchboard()
    .client.read.get(id)
    .then((document) => document as unknown as T);

/**
 * Whoever writes has to be able to read as well. For that the engine asks the
 * Switchboard's tables, and then the reactor, which goes by the policy.
 */
async function assertCan(
  what: "canRead" | "canWrite",
  id: string,
  { user }: Caller,
) {
  const { authorization, client } = switchboard();
  const subject = { address: user?.address };
  if (
    !(await authorization[what](id as DocumentId, user?.address)) ||
    !("global" in (await client.read.get(id, { subject })).state)
  ) {
    throw new Error("Forbidden: insufficient permissions");
  }
}

export class EngineDouble {
  /** Whether workflows are turned on. */
  isOn = true;
  /** Whether it can open its journal. */
  isJournalOpen = true;
  /** Why it can't open its secret store, or nothing if it can. */
  secretsTrouble: string | null = null;
  /** The version of our pieces that is installed. */
  installed: string = manifest.version;
  /** Its own address for the return from a sign-in page. */
  callback = "https://switchboard.example/oauth/callback";

  /** The newest first. */
  runs: StoredRun[] = [];
  /** By reference. */
  readonly secrets = new Map<string, { ownerId: string; value: string }>();
  /** Every call of a piece, in order. */
  readonly sent: Sent[] = [];

  /** What the piece does with a post. It throws an error with a name. */
  piece: (sent: Sent) => Promise<unknown> = () =>
    Promise.resolve({ id: "1", url: "https://example.social/1" });
  /** What a check of the connection says. */
  account: (auth: Sent["auth"]) => Promise<{
    ok: boolean;
    detail?: string;
    label?: string;
  }> = () => Promise.resolve({ ok: true, label: "@ada" });
  /** Runs before each mutation. If it throws, the mutation fails. */
  before: (mutation: string) => unknown = () => undefined;

  private readonly mutations = {
    fire: async (
      _parent: null,
      {
        workflowId,
        payload,
      }: { workflowId: string; payload: Record<string, unknown> },
      caller: Caller,
    ) => {
      await assertCan("canRead", workflowId, caller);
      const { status, published } = (await read<Workflow>(workflowId)).state
        .global;
      if (status !== "ENABLED") {
        throw new Error(
          `Workflow is ${status}; only ENABLED workflows can fire`,
        );
      }
      const run = this.begin(workflowId, payload);
      const [step] = published?.steps ?? [];
      const auth = await this.authOf(step.connectionId ?? "");
      const sealResult = this.sealResult(payload, auth);
      const result =
        sealResult ??
        (await this.runStep({
          // A path into the payload is all that our settings hold.
          // The piece's `publish` gets the content; the seal is checked apart.
          input: Object.fromEntries(
            Object.entries(step.config as Record<string, string>)
              .filter(
                ([name]) => name !== "seal" && name !== "sealConnectionId",
              )
              .map(([name, value]) => {
                const path = /^\{\{trigger\.payload\.(\w+)\?\}\}$/.exec(value);
                return [name, path ? payload[path[1]] : value];
              }),
          ) as Sent["input"],
          auth,
          pieceVersion: step.pieceVersion,
        }));
      run.steps = [result];
      run.status = result.status;
      if (result.error) {
        run.error = `Step "publish" failed: ${result.error}`;
        run.errorName = result.errorName;
      }
      return { ...run, runId: run.id };
    },

    cancelRun: (_parent: null, { runId }: { runId: string }) => {
      if (!this.isJournalOpen) throw new Error("Run journal is unavailable");
      throw new Error(`Run "${runId}" not found`);
    },

    createSecret: async (
      _parent: null,
      { value, documentId }: { value: string; documentId: string },
      caller: Caller,
    ) => {
      await assertCan("canWrite", documentId, caller);
      const ref = `secret://${randomUUID()}`;
      this.secrets.set(ref, { ownerId: documentId, value });
      return { ref };
    },

    deleteSecret: async (
      _parent: null,
      { ref }: { ref: string },
      caller: Caller,
    ) => {
      const secret = this.secrets.get(ref);
      if (!secret) throw new Error("No such secret");
      // Fails once the document is gone, as with the real one.
      await read(secret.ownerId);
      await assertCan("canWrite", secret.ownerId, caller);
      return this.secrets.delete(ref);
    },

    checkConnection: async (
      _parent: null,
      { connectionId }: { connectionId: string },
      caller: Caller,
    ) => {
      await assertCan("canWrite", connectionId, caller);
      const connection = await read<Connection>(connectionId);
      const { accountLabel: old = null } = connection.state.global;
      const { ok, detail, label } = await this.account(
        await this.authOf(connectionId),
      );
      const actions = [
        createAction("RECORD_CHECK_RESULT", {
          status: ok ? "OK" : "ERROR",
          checkedAt: new Date().toISOString(),
          error: detail,
        }),
        ...(ok && label
          ? [createAction("SET_ACCOUNT_LABEL", { accountLabel: label })]
          : []),
      ];
      const { write } = switchboard().client;
      await (
        await write.execute(connectionId, "main", actions)
      ).readable;
      return {
        ok,
        detail: detail ?? null,
        accountLabel: (ok && label) || old,
      };
    },

    startOAuth: async (
      _parent: null,
      { connectionId }: { connectionId: string },
      caller: Caller,
    ) => {
      await assertCan("canWrite", connectionId, caller);
      return {
        authorizationUrl: `https://sign-in.example/?redirect_uri=${this.callback}`,
      };
    },
  };

  private readonly queries: Record<
    string,
    (variables: never, caller: Caller) => unknown
  > = {
    runsPage: async (
      { workflowId, cursor }: { workflowId: string; cursor: string | null },
      caller: Caller,
    ) => {
      await assertCan("canRead", workflowId, caller);
      // Short, so code that reads only the first page fails its test.
      const from = Number(cursor ?? 0);
      const all = this.isJournalOpen
        ? this.runs.filter((run) => run.workflowId === workflowId)
        : [];
      const items = structuredClone(all.slice(from, from + 2));
      const next = from + items.length;
      return {
        items,
        hasNextPage: next < all.length,
        cursor: items.length > 0 ? String(next) : null,
      };
    },

    blockResolutions: async (
      { workflowId }: { workflowId: string },
      caller: Caller,
    ) => {
      await assertCan("canRead", workflowId, caller);
      const { steps } = (await read<Workflow>(workflowId)).state.global;
      return [
        { kind: "trigger", match: "installed", note: null },
        ...steps.map(({ pieceVersion }) => ({
          kind: "action",
          match: pieceVersion === this.installed ? "exact" : "fallback",
          note: `Pinned ${pieceVersion}; runs ${this.installed} from local`,
        })),
      ];
    },

    blockDescriptor: async ({ block }: { block: { pieceName: string } }) => ({
      auth: await describe(block.pieceName),
    }),

    secrets: async (_variables: never, caller: Caller) => {
      if (this.secretsTrouble) throw new Error(this.secretsTrouble);
      const found = [];
      for (const [ref, { ownerId }] of this.secrets) {
        const isReadable = await assertCan("canRead", ownerId, caller).then(
          () => true,
          () => false,
        );
        if (isReadable) found.push({ ref, ownerId, status: "ACTIVE" });
      }
      return found;
    },

    oauthRedirectUri: () => this.callback,
  };

  /** What a subgraph finds in place of the Switchboard's own. */
  readonly graphqlManager = {
    hasSubgraphHandler: () => this.isOn,
    getSubgraphByName: () =>
      this.isOn
        ? { resolvers: { WorkflowRuntimeMutations: this.watched() } }
        : undefined,
    executeSubgraph: async (
      _name: string,
      {
        query,
        variables,
        user,
      }: { query: string; variables: object; user?: Caller["user"] },
    ) => {
      const field = /workflowRuntime \{\s*(\w+)/.exec(query)?.[1] ?? "";
      try {
        const answer = await this.queries[field](variables as never, { user });
        return { data: { workflowRuntime: { [field]: answer } } };
      } catch (error) {
        return { data: null, errors: [{ message: (error as Error).message }] };
      }
    },
  } as unknown as SubgraphArgs["graphqlManager"];

  private watched() {
    return Object.fromEntries(
      Object.entries(this.mutations).map(([name, mutation]) => [
        name,
        async (...args: Parameters<typeof mutation>) => {
          await this.before(name);
          return (mutation as (...all: unknown[]) => unknown)(...args);
        },
      ]),
    );
  }

  /** Calls a mutation as somebody, as over HTTP. */
  call = (
    name: keyof EngineDouble["mutations"],
    args: object,
    address?: string,
  ): Promise<unknown> =>
    Promise.resolve(
      (this.mutations[name] as (...all: unknown[]) => unknown)(null, args, {
        user: address === undefined ? undefined : { address },
      }),
    );

  /** Writes a run down, before anything of it happens. */
  begin(workflowId: string, payload: object, status = "RUNNING"): StoredRun {
    const text = JSON.stringify(payload);
    const run: StoredRun = {
      id: randomUUID(),
      workflowId,
      status,
      startedAt: new Date().toISOString(),
      triggerPayload:
        text.length > WHOLE
          ? {
              "@powerhousedao/reactor-workflow:runJournal":
                "truncated-payload/v1",
              bytes: text.length,
              prefix: text.slice(0, BEGINNING),
            }
          : structuredClone(payload),
      steps: [],
    };
    if (this.isJournalOpen) this.runs.unshift(run);
    return run;
  }

  /** What the engine does with its journal at the next start. */
  restart() {
    for (const run of this.runs) {
      if (run.status === "RUNNING") {
        Object.assign(run, { status: "FAILED", error: STOPPED });
      }
    }
  }

  /** How the real piece would answer a seal that doesn't fit, or nothing. */
  private sealResult(
    payload: Record<string, unknown>,
    auth: Sent["auth"],
  ): Step | undefined {
    const key = auth[SEAL_KEY];
    if (typeof key !== "string") return undefined;
    const seen = payload.sealConnectionId;
    const connectionId = typeof seen === "string" ? seen : "";
    const content = Object.fromEntries(
      SEALED_CONTENT.map((name) => [name, payload[name] ?? null]),
    ) as Sealed;
    if (checkSeal(key, connectionId, content, payload.seal) === "ok") {
      return undefined;
    }
    const { name, message } = new NotApproved("This post isn't approved.");
    return {
      status: "FAILED",
      output: null,
      error: `${name}: ${message}`,
      errorName: name,
    };
  }

  private async runStep(sent: Sent): Promise<Step> {
    this.sent.push(sent);
    try {
      const output = await this.piece(sent);
      return { status: "SUCCEEDED", output, error: null, errorName: null };
    } catch (error) {
      const { name, message } = error as Error;
      const said = `${name}: ${message}`;
      return { status: "FAILED", output: null, error: said, errorName: name };
    }
  }

  /** The settings and secrets of a connection, as a piece gets them. */
  private async authOf(connectionId: string): Promise<Sent["auth"]> {
    const { config, secretRefs } = (await read<Connection>(connectionId)).state
      .global;
    const secrets = secretRefs.map(({ name, ref }) => {
      const secret = this.secrets.get(ref);
      if (secret?.ownerId !== connectionId) throw new Error("Not its secret");
      return [name, secret.value];
    });
    return { ...(config as object), ...Object.fromEntries(secrets) } as object &
      Sent["auth"];
  }
}

interface Auth {
  type: string;
  description?: string;
  props?: Record<
    string,
    {
      displayName: string;
      type: string;
      required: boolean;
      description?: string;
      defaultValue?: unknown;
      options?: { options: unknown[] };
    }
  >;
}

/** The sign-in of one of our pieces, described as the engine does it. */
async function describe(pieceName: string) {
  const id = pieceName.replace("@froid1911/piece-masthead-", "");
  const file = new URL(`../../../pieces/${id}/index.ts`, import.meta.url);
  const module = (await import(/* @vite-ignore */ file.href)) as {
    default: { auth: Auth };
  };
  const { type, description, props = {} } = module.default.auth;
  return {
    type,
    description,
    props: Object.entries(props).map(([name, { options, ...prop }]) => ({
      name,
      ...prop,
      staticOptions: options?.options,
    })),
  };
}
