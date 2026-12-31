import type { IAuthorizationService } from "@powerhousedao/reactor-api";
import type { PHDocument } from "document-model";
import manifest from "../../../package.json" with { type: "json" };
import type { PublishInput } from "../../../integrations/types.js";
import {
  PostRefused,
  RateLimited,
  Unclear,
} from "../../../pieces/shared/errors.js";
import { serverOperations, type Policy } from "../permissions/policy.js";
import { switchboard } from "../permissions/switchboard.js";
import { createNewsroom, PEOPLE } from "../testing.js";
import { createEngine, pieceOf, type Engine } from "./engine.js";
import { AskLater, SYSTEM } from "./runtime.js";
import {
  SEAL_VALID_MS,
  sealOf,
  SEALED_CONTENT,
  type Sealed,
} from "../../../pieces/shared/seal.js";
import { sealKeys, sealKeysInMemory, setSealKeys } from "./seal-store.js";
import { EngineDouble } from "./testing.js";
import { setTries, tries, triesInMemory } from "./tries.js";
import {
  act,
  definitionActions,
  OPERATIONS,
  RUN_LIMIT_SECONDS,
  type Workflow,
} from "./workflows.js";

const SECRETS = {
  address: "https://hooks.example/T0K3N-of-the-address",
  secret: "correct horse battery staple",
};
const FIELDS = Object.entries(SECRETS).map(([name, value]) => ({
  name,
  value,
}));

const POST: Omit<PublishInput, "deliveryId"> = {
  role: "POST",
  title: "Hello",
  text: "Hello {{trigger.payload.title}} 👋",
  html: "<p>Hello</p>",
  markdown: "Hello",
  excerpt: "",
  tags: ["one", "two"],
  media: [],
};

/** An admin of the Switchboard. */
const ROOT = `0x${"99".repeat(20)}`;

const later = new Date(Date.now() + 60_000);
let ids = 0;
/** Another delivery, or another channel. */
const newId = (what: string) => `${what}-${String(++ids).padStart(8, "0")}`;

/** A channel of some publication, for `connect`. */
const channelOf = (moduleId: string, id = newId("channel")) => ({
  id,
  channelId: id,
  moduleId,
  publicationId: "the-daily",
});

/** Everything that was printed, to look for secrets in it. */
const printed: string[] = [];

type Api = Awaited<ReturnType<typeof createNewsroom>>["api"];
let api: Api;
let double: EngineDouble;
let engine: Engine;

beforeEach(async () => {
  printed.length = 0;
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(" "));
    });
  }
  // Fresh tables, which (like the real ones) survive a restart.
  setSealKeys(sealKeysInMemory());
  setTries(triesInMemory());
  double = new EngineDouble();
  ({ api } = await createNewsroom({
    graphqlManager: double.graphqlManager,
    admins: [ROOT],
  }));
  engine = createEngine({ graphqlManager: double.graphqlManager });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  forgetProcess();
});

/** Forgets what only the process knows, as its end does. */
function forgetProcess() {
  for (const name of ["masthead.sending", "masthead.lines"]) {
    const kept = (globalThis as Record<symbol, unknown>)[Symbol.for(name)];
    (kept as Map<string, unknown> | undefined)?.clear();
  }
}

/** The Switchboard is killed, and starts again. */
function crash() {
  forgetProcess();
  double.restart();
}

async function connected() {
  const channelId = newId("channel");
  const channel = channelOf("webhook", channelId);
  const ids = await engine.connect(channel, FIELDS);
  return { channel, channelId, ...ids };
}

const SEAL = "mastheadSeal";
/** The connection's secrets a person entered, without Masthead's own seal key. */
const enteredSecrets = () =>
  [...double.secrets.values()].filter(({ value }) => !isSealKey(value));
const sealKeyOf = (connectionId: string) =>
  [...double.secrets.values()].find(
    (one) => one.ownerId === connectionId && isSealKey(one.value),
  )?.value;
const isSealKey = (value: string) => /^[0-9a-f]{64}$/.test(value);

const documents = (type: string) => api.documents(type);
const connections = () => documents("powerhouse/connection");
const workflows = () => documents("powerhouse/workflow") as Workflow[];
const workflow = (id: string) =>
  workflows().find(({ header }) => header.id === id) as Workflow;

const mayRead = (id: string, person?: string) =>
  switchboard().authorization.canRead(
    id as Parameters<IAuthorizationService["canRead"]>[0],
    person,
  );

/** A piece that waits until the test lets it go on. */
function hold() {
  const waiting: (() => void)[] = [];
  double.piece = () =>
    new Promise((go) => {
      waiting.push(() => go({ id: "1", url: "https://example.social/1" }));
    });
  return {
    /** Resolves once so many posts are at the piece. */
    until: (count: number) =>
      vi.waitFor(() => expect(waiting.length).toBeGreaterThanOrEqual(count)),
    letGo: () => waiting.splice(0).forEach((go) => go()),
  };
}

const throws = (error: Error) => () => Promise.reject(error);

describe("connecting a channel", () => {
  it("makes a workflow that sends once, in the version that is installed", async () => {
    const { connectionId, workflowId } = await connected();
    const { status, published } = workflow(workflowId).state.global;
    expect(status).toBe("ENABLED");
    expect(published).toMatchObject({
      trigger: { triggerName: "manual" },
      policy: {
        concurrency: "PARALLEL",
        onFailure: "IGNORE",
        runTimeoutSeconds: RUN_LIMIT_SECONDS,
      },
      variables: [],
    });
    expect(published?.steps).toHaveLength(1);
    const step = published?.steps[0];
    expect(step).toMatchObject({
      pieceName: "@froid1911/piece-masthead-webhook",
      pieceVersion: manifest.version,
      actionName: "publish",
      connectionId,
      retry: { maxAttempts: 1 },
      timeoutSeconds: null,
    });
    // Nothing of a post is ever evaluated, because only references are here.
    for (const [name, value] of Object.entries(step?.config as object)) {
      expect(value).toBe(`{{trigger.payload.${name}?}}`);
    }
  });

  it("keeps the secrets with the engine, and out of the documents", async () => {
    const { connectionId } = await connected();
    expect(enteredSecrets()).toEqual(
      Object.values(SECRETS).map((value) => ({ ownerId: connectionId, value })),
    );
    // Masthead's own seal key, 32 random bytes, is there too and nowhere else.
    expect(sealKeyOf(connectionId)).toMatch(/^[0-9a-f]{64}$/);
    expectNoSecrets([api.snapshot(), sealKeyOf(connectionId)]);
  });

  it("lets nobody but Masthead start, read or change it", async () => {
    const { connectionId, workflowId, channelId } = await connected();
    await engine.send(channelId, newId("delivery"), POST);
    const everyone = [...Object.values(PEOPLE), ROOT, undefined];
    for (const person of everyone) {
      const payload = { deliveryId: "theirs" };
      const calls = [
        double.call("fire", { workflowId, payload }, person),
        double.call("checkConnection", { connectionId }, person),
        double.call("startOAuth", { connectionId }, person),
        double.call(
          "createSecret",
          { value: "x", documentId: connectionId },
          person,
        ),
      ];
      for (const call of calls) await expect(call).rejects.toThrow(/Forbidden/);
    }
    expect(double.sent).toHaveLength(1);
    expect(await mayRead(workflowId, SYSTEM)).toBe(true);
  });

  it("shuts the drive before anything is in it", async () => {
    const wasShut: boolean[] = [];
    api.beforeEveryWrite((id) => {
      if (!connections().some(({ header }) => header.id === id)) return;
      const driveId = parentOf(id);
      wasShut.push(
        driveId === undefined || api.permissions.protected.has(driveId),
      );
      wasShut.push(api.permissions.protected.has(id));
    });
    const { connectionId } = await connected();
    expect(wasShut.length).toBeGreaterThan(0);
    expect(wasShut).not.toContain(false);
    const driveId = parentOf(connectionId) as string;
    const rights = [...(api.permissions.grants.get(driveId) ?? [])].filter(
      ([address]) => /^0x/.test(address),
    );
    expect(rights).toEqual([[SYSTEM, "WRITE"]]);
  });

  it("again replaces everything, in the same documents", async () => {
    const first = await connected();
    await engine.check(first.channelId);
    expect(await engine.accountOf(first.channelId)).toBe("@ada");
    const fields = [
      { name: "address", value: " https://other.example/hook \n" },
      { name: "secret", value: "another one" },
    ];
    const again = await engine.connect(first.channel, fields);
    expect(again).toEqual({
      connectionId: first.connectionId,
      workflowId: first.workflowId,
    });
    expect(enteredSecrets().map(({ value }) => value)).toEqual([
      "https://other.example/hook",
      "another one",
    ]);
    // A new seal key on reconnecting.
    expect(sealKeyOf(first.connectionId)).toMatch(/^[0-9a-f]{64}$/);
    // It may be somebody else's account now.
    expect(await engine.accountOf(first.channelId)).toBeUndefined();
    await engine.send(first.channelId, newId("delivery"), POST);
    expect(double.sent[0].auth).toMatchObject({
      address: "https://other.example/hook",
      secret: "another one",
    });
  });

  it.each([
    [[FIELDS[0]], "FIELD_MISSING", /Signing secret/],
    [[], "FIELD_MISSING", /Address, Signing secret/],
    [[FIELDS[0], { name: "secret", value: "  " }], "FIELD_MISSING", /Signing/],
    [[...FIELDS, { name: "hunter2", value: "x" }], "UNKNOWN_FIELD", /Reload/],
    [[...FIELDS, FIELDS[0]], "UNKNOWN_FIELD", /Reload/],
  ])("refuses a form such as %o", async (fields, code, message) => {
    const channel = channelOf("webhook");
    const failure = await engine
      .connect(channel, fields)
      .catch((e: Error) => e);
    expect(failure).toMatchObject({ extensions: { code } });
    expect((failure as Error).message).toMatch(message);
    expect((failure as Error).message).not.toMatch(/hunter2|T0K3N/);
    expect(connections()).toEqual([]);
  });

  it("isn't for channels that need no connection", async () => {
    for (const moduleId of ["blog", "substack", "nope"]) {
      await expect(
        engine.connect(channelOf(moduleId), FIELDS),
      ).rejects.toMatchObject({ extensions: { code: "NO_CONNECTION_NEEDED" } });
    }
  });

  it("is refused with the reason where no workflows run", async () => {
    double.isOn = false;
    expect(await engine.available()).toEqual({
      ok: false,
      reason: expect.stringMatching(/Workflows aren't running here/) as string,
    });
    const channel = channelOf("webhook");
    await expect(engine.connect(channel, FIELDS)).rejects.toMatchObject({
      extensions: { code: "WORKFLOWS_OFF" },
      message: expect.stringMatching(/Workflows aren't running here/) as string,
    });
    double.isOn = true;
    double.isJournalOpen = false;
    expect(await engine.available()).toMatchObject({ ok: false });
    double.isJournalOpen = true;
    expect(await engine.available()).toEqual({ ok: true });
  });

  it("can be repeated, wherever it broke off", async () => {
    const channel = channelOf("webhook");
    for (let step = 1, isOver = false; !isOver; step++) {
      for (const isDone of [false, true]) {
        const start = api.stopAt(step, isDone);
        // It is over once nothing stops it any more.
        isOver = await engine.connect(channel, FIELDS).then(
          () => true,
          () => false,
        );
        start();
        crash();
        await engine.connect(channel, FIELDS);
        expect(connections()).toHaveLength(1);
        expect(workflows()).toHaveLength(1);
        expect(double.secrets.size).toBe(3);
        const { kind } = await engine.send(channel.id, newId("delivery"), POST);
        expect(kind).toBe("sent");
        await engine.disconnect(channel.id);
      }
      expect(step).toBeLessThan(60);
    }
  });

  it("never sends with half of a new connection", async () => {
    const { channel, channelId } = await connected();
    double.before = (mutation) => {
      if (mutation === "createSecret") throw new Error("the process is gone");
    };
    await expect(engine.connect(channel, FIELDS)).rejects.toThrow();
    crash();
    double.before = () => undefined;
    const result = await engine.send(channelId, newId("delivery"), POST);
    expect(result).toMatchObject({ kind: "not-sent" });
    expect(await engine.check(channelId)).toEqual({
      ok: false,
      needsKeys: true,
      detail: expect.stringMatching(/isn't complete/) as string,
    });
    expect(double.sent).toEqual([]);
  });
});

describe("checking a connection", () => {
  it("tells whose account it is, without what changes", async () => {
    const { channelId } = await connected();
    expect(await engine.accountOf(channelId)).toBeUndefined();
    const label = "Tide letter (list1) · 1,284 readers";
    double.account = () => Promise.resolve({ ok: true, label });
    expect(await engine.check(channelId)).toEqual({
      ok: true,
      accountLabel: label,
    });
    expect(await engine.accountOf(channelId)).toBe("Tide letter (list1)");
  });

  it("gives no old name if it fails", async () => {
    const { channelId } = await connected();
    await engine.check(channelId);
    const detail = "The receiver refused this (status 404).";
    double.account = () => Promise.resolve({ ok: false, detail });
    expect(await engine.check(channelId)).toEqual({ ok: false, detail });
    expect(await engine.accountOf(channelId)).toBeUndefined();
  });

  it.each([
    ["This OAuth2 connection is not signed in; connect it first", /^Nobody/],
    [
      "Refreshing the OAuth2 token failed; reconnect: Token endpoint refused (invalid_grant)",
      /has ended/,
    ],
    [
      "Refreshing the OAuth2 token failed; reconnect: Token endpoint timed out",
      /couldn't be renewed.*Try again/,
    ],
  ])("says what to do about %s", async (detail, words) => {
    const { channelId } = await connected();
    double.account = () => Promise.resolve({ ok: false, detail });
    const check = await engine.check(channelId);
    expect(check.detail).toMatch(words);
    expect(check.detail).toMatch(/under Integrations\.$/);
  });

  it("needs one", async () => {
    await expect(engine.check(newId("channel"))).rejects.toMatchObject({
      extensions: { code: "NOT_CONNECTED" },
    });
  });
});

describe("signing in on the channel's own page", () => {
  const app = [
    { name: "client_id", value: "my-app" },
    { name: "client_secret", value: SECRETS.secret },
  ];
  const signingIn = async () => {
    const channelId = newId("channel");
    await engine.connect(channelOf("x", channelId), app);
    return channelId;
  };

  it("gives its address", async () => {
    const channelId = await signingIn();
    const { url } = await engine.startSignIn(channelId);
    expect(url).toMatch(/^https:\/\/sign-in\.example\//);
    const { config, authType } = (
      connections()[0] as PHDocument & {
        state: { global: { config: unknown; authType: string } };
      }
    ).state.global;
    expect(authType).toBe("OAUTH2");
    // With what the form fills in by itself.
    expect(config).toEqual({ client_id: "my-app", longPosts: "no" });
  });

  it("forgets whose account it was, which the new one may not say", async () => {
    const channelId = await signingIn();
    await engine.check(channelId);
    expect(await engine.accountOf(channelId)).toBe("@ada");
    await engine.startSignIn(channelId);
    expect(await engine.accountOf(channelId)).toBeUndefined();
    // Somebody else has signed in, and their name can't be read.
    double.account = () => Promise.resolve({ ok: true });
    expect(await engine.check(channelId)).toEqual({ ok: true });
    expect(await engine.accountOf(channelId)).toBeUndefined();
  });

  it("isn't there for other channels, nor before they are connected", async () => {
    const { channelId } = await connected();
    await expect(engine.startSignIn(channelId)).rejects.toMatchObject({
      extensions: { code: "NO_SIGN_IN_PAGE" },
    });
    await expect(engine.startSignIn(newId("channel"))).rejects.toMatchObject({
      extensions: { code: "NOT_CONNECTED" },
    });
  });

  it("needs a Switchboard that knows its own address", async () => {
    const channelId = await signingIn();
    double.callback = "/packages/workflow/oauth/callback";
    await expect(engine.startSignIn(channelId)).rejects.toMatchObject({
      extensions: { code: "NO_PUBLIC_ADDRESS" },
      message: expect.stringMatching(/public address/) as string,
    });
  });
});

describe("sending", () => {
  it("hands the post over as it is, once", async () => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    expect(await engine.send(channelId, deliveryId, POST)).toEqual({
      kind: "sent",
      url: "https://example.social/1",
    });
    expect(double.sent).toHaveLength(1);
    expect(double.sent[0].input).toEqual({
      ...POST,
      deliveryId,
      link: null,
      canonicalUrl: null,
      repeat: null,
    });
    // The piece gets the real secrets, and Masthead's seal key alongside.
    expect(double.sent[0].auth).toMatchObject(SECRETS);
    expect(double.sent[0].auth[SEAL]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("puts the delivery id first, and nothing the engine would look at", async () => {
    const { channelId } = await connected();
    const input = { ...POST, documentId: "one", driveId: "two" };
    await engine.send(channelId, newId("delivery"), input);
    const names = Object.keys(double.runs[0].triggerPayload as object);
    expect(names[0]).toBe("deliveryId");
    expect(names).not.toContain("documentId");
    expect(names).not.toContain("driveId");
  });

  it("never does the same twice", async () => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    const send = () => engine.send(channelId, deliveryId, POST);
    const results = await Promise.all([send(), send(), send()]);
    expect(new Set(results.map(({ kind }) => kind))).toEqual(new Set(["sent"]));
    // Not even if somebody insists.
    await engine.send(channelId, deliveryId, { ...POST, repeat: true });
    expect(double.sent).toHaveLength(1);
  });

  it.each([
    [new PostRefused("Too long."), "refused"],
    [new Unclear("No answer."), "unclear"],
  ])("again only if somebody asks for a repeat: %o", async (error, kind) => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    double.piece = throws(error);
    const first = await engine.send(channelId, deliveryId, POST);
    expect(first).toMatchObject({ kind });
    expect(await engine.send(channelId, deliveryId, POST)).toEqual(first);
    expect(double.sent).toHaveLength(1);

    double.piece = () => Promise.resolve({ id: "1", url: null });
    const again = { ...POST, repeat: true };
    expect(await engine.send(channelId, deliveryId, again)).toEqual({
      kind: "sent",
    });
    expect(double.sent.map(({ input }) => input.repeat)).toEqual([null, true]);
  });

  it("stays unclear after an unclear try, whatever the next one says", async () => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    double.piece = throws(new Unclear("No answer."));
    await engine.send(channelId, deliveryId, POST);
    double.piece = throws(new RateLimited("Too many.", 30));
    const again = { ...POST, repeat: true };
    const result = await engine.send(channelId, deliveryId, again);
    expect(result).toMatchObject({
      kind: "unclear",
      reason: expect.stringMatching(/Too many\./) as string,
    });
    expect(await engine.outcome(channelId, deliveryId, later)).toEqual(result);
  });

  it("goes one after another on a channel, and beside other channels", async () => {
    const [one, two] = [await connected(), await connected()];
    const held = hold();
    const sends = [one, one, two].map(({ channelId }) =>
      engine.send(channelId, newId("delivery"), POST),
    );
    await held.until(2);
    await new Promise((go) => setTimeout(go, 50));
    expect(double.sent).toHaveLength(2);
    held.letGo();
    await held.until(1);
    expect(double.sent).toHaveLength(3);
    held.letGo();
    await Promise.all(sends);
  });

  it("asks once more when it is its turn, and doesn't go if nobody wants it", async () => {
    const { channelId } = await connected();
    const held = hold();
    const first = engine.send(channelId, newId("delivery"), POST);
    const deliveryId = newId("delivery");
    let reason: string | undefined;
    const isStopped = vi.fn(() => Promise.resolve(reason));
    const second = engine.send(channelId, deliveryId, POST, isStopped);
    await held.until(1);
    // Switched off while it waits.
    reason = "The channel is off.";
    expect(isStopped).not.toHaveBeenCalled();
    held.letGo();
    await first;
    expect(await second).toMatchObject({
      ...{ kind: "not-sent", reason: `Nothing was sent. ${reason}` },
    });
    expect(isStopped).toHaveBeenCalledTimes(1);
    expect(double.sent).toHaveLength(1);
    // It certainly didn't begin, and can go later.
    expect(await engine.outcome(channelId, deliveryId, later)).toMatchObject({
      kind: "not-sent",
    });
    reason = undefined;
    const third = engine.send(channelId, deliveryId, POST, isStopped);
    await held.until(1);
    held.letGo();
    expect(await third).toMatchObject({ kind: "sent" });
  });

  it("doesn't go if nobody can say whether it is still wanted", async () => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    const fails = () => Promise.reject(new Error("no database"));
    expect(await engine.send(channelId, deliveryId, POST, fails)).toMatchObject(
      { kind: "not-sent" },
    );
    expect(double.sent).toEqual([]);
  });

  it("waits for what the engine sends by itself after a restart", async () => {
    const { channelId, workflowId } = await connected();
    const other = double.begin(workflowId, { deliveryId: "other" }, "PENDING");
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const send = engine.send(channelId, newId("delivery"), POST);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(double.sent).toEqual([]);
    Object.assign(other, { status: "SUCCEEDED" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await send).toMatchObject({ kind: "sent" });
  });

  it("gives up waiting after a while, and has sent nothing", async () => {
    const { channelId, workflowId } = await connected();
    double.begin(workflowId, { deliveryId: "other" }, "PENDING");
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const send = engine.send(channelId, newId("delivery"), POST);
    const over = vi.fn();
    void send.finally(over);
    for (let minutes = 0; over.mock.calls.length === 0; minutes++) {
      expect(minutes).toBeLessThan(20);
      await vi.advanceTimersByTimeAsync(60_000);
      for (let n = 0; n < 50; n++) await new Promise((go) => setImmediate(go));
    }
    expect(await send).toMatchObject({
      kind: "not-sent",
      reason: expect.stringMatching(/still on its way/) as string,
    });
    expect(double.sent).toEqual([]);
  });

  it("doesn't begin while the same delivery is still going", async () => {
    const { channelId, workflowId } = await connected();
    const deliveryId = newId("delivery");
    double.begin(workflowId, { deliveryId }, "PENDING");
    for (const repeat of [false, true]) {
      const input = { ...POST, repeat };
      expect(await engine.send(channelId, deliveryId, input)).toEqual({
        kind: "running",
      });
    }
    expect(double.sent).toEqual([]);
  });

  it("isn't done in another version than the pinned one", async () => {
    const { channelId } = await connected();
    double.installed = "9.9.9";
    const result = await engine.send(channelId, newId("delivery"), POST);
    expect(result).toMatchObject({
      kind: "not-sent",
      reason: expect.stringMatching(/different versions/) as string,
    });
    expect(double.sent).toEqual([]);
  });

  it("isn't done if the engine can't be asked, and says so", async () => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    double.isOn = false;
    await expect(engine.send(channelId, deliveryId, POST)).rejects.toThrow(
      AskLater,
    );
    double.isOn = true;
    double.isJournalOpen = false;
    await expect(engine.send(channelId, deliveryId, POST)).rejects.toThrow(
      AskLater,
    );
    double.isJournalOpen = true;
    expect(double.sent).toEqual([]);
    expect(await engine.outcome(channelId, deliveryId, later)).toMatchObject({
      kind: "not-sent",
    });
  });

  it("isn't done to a channel that isn't connected", async () => {
    const channelId = newId("channel");
    const result = await engine.send(channelId, newId("delivery"), POST);
    expect(result).toMatchObject({ kind: "not-sent" });
  });

  it.each(["", "short", "with space 1234", "token:12345678", 'quote"12345678'])(
    "needs an id that the journal keeps as it is, not %o",
    async (deliveryId) => {
      const { channelId } = await connected();
      const result = await engine.send(channelId, deliveryId, POST);
      expect(result.kind).toBe("not-sent");
      expect(double.sent).toEqual([]);
    },
  );
});

describe("after the end of the process", () => {
  it("in the middle of a post, nobody knows, and it isn't sent again", async () => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    const since = new Date();
    const held = hold();
    void engine.send(channelId, deliveryId, POST);
    await held.until(1);
    expect(await engine.outcome(channelId, deliveryId, since)).toEqual({
      kind: "running",
    });
    crash();
    const unclear = {
      kind: "unclear",
      reason: expect.stringMatching(/stopped while/) as string,
    };
    expect(await engine.outcome(channelId, deliveryId, since)).toEqual(unclear);
    expect(await engine.send(channelId, deliveryId, POST)).toEqual(unclear);
    expect(double.sent).toHaveLength(1);
  });

  it("before the run began, nothing was sent", async () => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    double.before = (mutation) => {
      if (mutation === "fire") throw new Error("the process is gone");
    };
    const result = await engine.send(channelId, deliveryId, POST);
    expect(result).toMatchObject({ kind: "not-sent" });
    crash();
    double.before = () => undefined;
    expect(await engine.outcome(channelId, deliveryId, later)).toMatchObject({
      kind: "not-sent",
    });
    expect(await engine.send(channelId, deliveryId, POST)).toMatchObject({
      kind: "sent",
    });
  });

  it("a run that waited still goes out by itself", async () => {
    const { channelId, workflowId } = await connected();
    const deliveryId = newId("delivery");
    double.begin(workflowId, { deliveryId }, "PENDING");
    crash();
    expect(await engine.outcome(channelId, deliveryId, later)).toEqual({
      kind: "running",
    });
  });

  it("a result that nobody has seen yet is still there", async () => {
    const { channelId } = await connected();
    const [sent, refused] = [newId("delivery"), newId("delivery")];
    await engine.send(channelId, sent, POST);
    double.piece = throws(new PostRefused("Too long."));
    await engine.send(channelId, refused, POST);
    crash();
    expect(await engine.outcome(channelId, sent, later)).toEqual({
      kind: "sent",
      url: "https://example.social/1",
    });
    expect(await engine.outcome(channelId, refused, later)).toEqual({
      kind: "refused",
      reason: "Too long.",
    });
  });

  it("also a post of 300 KB is found by its delivery", async () => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    double.piece = throws(new Unclear("No answer."));
    const markdown = "x".repeat(300_000);
    await engine.send(channelId, deliveryId, { ...POST, markdown });
    expect(double.runs[0].triggerPayload).toHaveProperty("prefix");
    expect(await engine.outcome(channelId, deliveryId, later)).toMatchObject({
      kind: "unclear",
    });
    // Neither one that only mentions it, nor one that begins the same way.
    const mentioned = newId("delivery");
    double.runs.length = 0;
    double.piece = () => Promise.resolve({ id: "1" });
    await engine.send(channelId, `${mentioned}-2`, {
      ...POST,
      text: mentioned,
    });
    expect(await engine.outcome(channelId, mentioned, later)).toMatchObject({
      kind: "unclear",
    });
  });

  it("nothing is certain while the engine is off or has no journal", async () => {
    const { channelId } = await connected();
    const ask = () => engine.outcome(channelId, newId("delivery"), later);
    double.isOn = false;
    await expect(ask()).rejects.toThrow(AskLater);
    double.isOn = true;
    double.isJournalOpen = false;
    await expect(ask()).rejects.toThrow(AskLater);
  });

  it("one that waited for its turn was certainly not sent", async () => {
    const { channelId } = await connected();
    const held = hold();
    void engine.send(channelId, newId("delivery"), POST);
    await held.until(1);
    const waiting = newId("delivery");
    void engine.send(channelId, waiting, POST);
    // Its first step is a note, before it waits.
    await vi.waitFor(async () =>
      expect(await tries().runsOf(channelId, waiting)).toBe(0),
    );
    crash();
    expect(await engine.outcome(channelId, waiting, later)).toMatchObject({
      kind: "not-sent",
    });
  });

  it("a repeat that waited for its turn is unclear, as the try before it may be out", async () => {
    const { channelId } = await connected();
    const held = hold();
    void engine.send(channelId, newId("delivery"), POST);
    await held.until(1);
    const deliveryId = newId("delivery");
    void engine.send(channelId, deliveryId, { ...POST, repeat: true });
    await vi.waitFor(async () =>
      expect(await tries().runsOf(channelId, deliveryId)).toBeDefined(),
    );
    crash();
    expect(await engine.outcome(channelId, deliveryId, later)).toMatchObject({
      kind: "unclear",
    });
  });

  it("one that begins at the same moment is on its way", async () => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    const held = hold();
    const { graphqlManager } = double;
    const ask = graphqlManager.executeSubgraph.bind(graphqlManager);
    vi.spyOn(graphqlManager, "executeSubgraph").mockImplementationOnce(
      async (...args) => {
        const answer = await ask(...args);
        void engine.send(channelId, deliveryId, POST);
        await held.until(1);
        return answer;
      },
    );
    expect(await engine.outcome(channelId, deliveryId, later)).toEqual({
      kind: "running",
    });
    held.letGo();
  });

  it("nobody knows about one that never got here", async () => {
    const { channelId } = await connected();
    expect(
      await engine.outcome(channelId, newId("delivery"), later),
    ).toMatchObject({ kind: "unclear" });
  });

  it("nobody knows if it happened just before the engine wrote it down", async () => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    const fired = vi.fn(() => new Promise(() => undefined));
    double.before = (mutation) => (mutation === "fire" ? fired() : undefined);
    void engine.send(channelId, deliveryId, POST);
    await vi.waitFor(() => expect(fired).toHaveBeenCalled());
    crash();
    double.before = () => undefined;
    const outcome = await engine.outcome(channelId, deliveryId, later);
    expect(outcome).toMatchObject({ kind: "unclear" });
    expect(await engine.send(channelId, deliveryId, POST)).toEqual(outcome);
    expect(double.sent).toEqual([]);
  });
});

describe("when the journal has lost a try", () => {
  type Connected = Awaited<ReturnType<typeof connected>>;
  const refuse = () => {
    double.piece = throws(new PostRefused("Too long."));
  };
  const repeat = { ...POST, repeat: true };

  /** Every way in which the runs of a try can be gone. */
  const LOSSES: [string, (given: Connected) => Promise<unknown>][] = [
    [
      "the channel was connected again",
      async ({ channel, channelId }) => {
        await engine.disconnect(channelId);
        await engine.connect(channel, FIELDS);
      },
    ],
    [
      "the engine keeps runs for a while only, or a database was restored",
      () => Promise.resolve(double.runs.splice(0)),
    ],
    [
      "somebody has deleted the workflow",
      async ({ channel, channelId, workflowId }) => {
        await switchboard().client.write.deleteDocument(workflowId);
        await engine.connect(channel, FIELDS);
        expect(await engine.accountOf(channelId)).toBeUndefined();
      },
    ],
  ];

  it.each(LOSSES)(
    "no later try is ever better than unclear: %s",
    async (_why, lose) => {
      const given = await connected();
      const { channelId } = given;
      const deliveryId = newId("delivery");
      double.piece = throws(new Unclear("No answer."));
      await engine.send(channelId, deliveryId, POST);
      await lose(given);

      const unclear = {
        kind: "unclear",
        reason: expect.stringMatching(/Look at the channel/) as string,
      };
      const outcome = (since: Date) =>
        engine.outcome(channelId, deliveryId, since);
      const claimed = new Date();
      expect(await outcome(claimed)).toEqual(unclear);
      expect(await outcome(later)).toEqual(unclear);
      // Without a repeat it isn't even tried.
      expect(await engine.send(channelId, deliveryId, POST)).toEqual(unclear);
      expect(double.sent).toHaveLength(1);

      refuse();
      const second = await engine.send(channelId, deliveryId, repeat);
      expect(second).toMatchObject(unclear);
      expect((second as { reason: string }).reason).toMatch(/Too long\./);
      expect(await outcome(claimed)).toEqual(second);
      expect(await outcome(later)).toEqual(second);

      double.isOn = false;
      await expect(outcome(later)).rejects.toThrow(AskLater);
      double.isOn = true;
      double.installed = "9.9.9";
      expect(await engine.send(channelId, deliveryId, repeat)).toMatchObject(
        unclear,
      );
      double.installed = manifest.version;

      // What went out, went out.
      double.piece = () => Promise.resolve({ id: "1" });
      const third = await engine.send(channelId, deliveryId, repeat);
      expect(third).toEqual({ kind: "sent" });
      expect(await outcome(claimed)).toEqual(third);
    },
  );

  it.each(LOSSES)("a sent post isn't sent again: %s", async (_why, lose) => {
    const given = await connected();
    const deliveryId = newId("delivery");
    await engine.send(given.channelId, deliveryId, POST);
    await lose(given);
    const again = await engine.send(given.channelId, deliveryId, POST);
    expect(again).toMatchObject({ kind: "unclear" });
    expect(double.sent).toHaveLength(1);
  });

  it("also while the channel has no connection at all", async () => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    double.piece = throws(new Unclear("No answer."));
    await engine.send(channelId, deliveryId, POST);
    await engine.disconnect(channelId);
    for (const input of [POST, repeat]) {
      expect(await engine.send(channelId, deliveryId, input)).toMatchObject({
        kind: "unclear",
      });
    }
    expect(await engine.outcome(channelId, deliveryId, later)).toMatchObject({
      kind: "unclear",
    });
  });

  it("a repeat says so itself, whatever else is known", async () => {
    const { channelId } = await connected();
    const nowhere = newId("channel");
    const unclear = { kind: "unclear" };
    // Neither the journal nor a note knows of the earlier try.
    expect(await engine.send(nowhere, newId("delivery"), repeat)).toMatchObject(
      unclear,
    );
    expect(await engine.send(channelId, "short", repeat)).toMatchObject(
      unclear,
    );
    refuse();
    // Also when it is so long that the journal keeps only its beginning.
    for (const markdown of ["Hello", "x".repeat(300_000)]) {
      const deliveryId = newId("delivery");
      const input = { ...repeat, markdown };
      const result = await engine.send(channelId, deliveryId, input);
      expect(result).toMatchObject(unclear);
      expect(await engine.outcome(channelId, deliveryId, later)).toEqual(
        result,
      );
    }
  });

  it("one that began with a repeat is never tried as if it were new", async () => {
    const { channel, channelId } = await connected();
    const deliveryId = newId("delivery");
    // The first that the bridge hears of it says that there was one before.
    await engine.send(channelId, deliveryId, repeat);
    expect(double.sent).toHaveLength(1);
    await engine.disconnect(channelId);
    await engine.connect(channel, FIELDS);
    expect(await engine.send(channelId, deliveryId, POST)).toMatchObject({
      kind: "unclear",
    });
    expect(await engine.outcome(channelId, deliveryId, later)).toMatchObject({
      kind: "unclear",
    });
    expect(double.sent).toHaveLength(1);
  });

  it("at the very moment in which the engine fails, the new run still counts", async () => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    refuse();
    await engine.send(channelId, deliveryId, POST);
    // The post goes out, the old run is pruned, and the engine throws.
    double.piece = () => {
      double.runs.pop();
      return Promise.reject(new Unclear("No answer."));
    };
    const { WorkflowRuntimeMutations } =
      double.graphqlManager.getSubgraphByName("workflow-runtime")!
        .resolvers as { WorkflowRuntimeMutations: Record<string, unknown> };
    const fire = WorkflowRuntimeMutations.fire as (
      ...args: unknown[]
    ) => Promise<unknown>;
    vi.spyOn(double.graphqlManager, "getSubgraphByName").mockReturnValue({
      resolvers: {
        WorkflowRuntimeMutations: {
          ...WorkflowRuntimeMutations,
          fire: async (...args: unknown[]) => {
            await fire(...args);
            throw new Error("the database is gone");
          },
        },
      },
    } as never);
    const result = await engine.send(channelId, deliveryId, repeat);
    expect(double.sent).toHaveLength(2);
    expect(result).toMatchObject({ kind: "unclear" });
  });

  it("one that certainly didn't go out can go out on a new connection", async () => {
    const { channel, channelId } = await connected();
    const deliveryId = newId("delivery");
    await sealKeys().set(channel, "ab".repeat(32));
    expect(await engine.send(channelId, deliveryId, POST)).toMatchObject({
      kind: "not-sent",
      reason: expect.stringMatching(/connect the channel again/) as string,
    });
    expect(double.runs).toHaveLength(1);
    // The person does so, but disconnects it first.
    await engine.disconnect(channelId);
    await engine.connect(channel, FIELDS);
    const since = new Date(Date.now() + 1000);
    expect(await engine.outcome(channelId, deliveryId, since)).toMatchObject({
      kind: "not-sent",
    });
    expect(await engine.send(channelId, deliveryId, POST)).toMatchObject({
      kind: "sent",
    });
    expect(double.sent).toHaveLength(1);
  });

  it("nothing is lost by a new version of Masthead", async () => {
    const { channelId, workflowId } = await connected();
    const [refused, sent] = [newId("delivery"), newId("delivery")];
    await engine.send(channelId, sent, POST);
    refuse();
    const result = await engine.send(channelId, refused, POST);
    expect(result).toMatchObject({ kind: "refused" });
    const { steps } = workflow(workflowId).state.global;
    await api.write(
      workflowId,
      ...definitionActions(
        { steps },
        { ...pieceOf("webhook"), pieceVersion: "0.9.0" },
        steps[0].connectionId as string,
      ),
    );
    await engine.prepare();
    crash();
    expect(await engine.outcome(channelId, refused, later)).toEqual(result);
    expect(await engine.outcome(channelId, sent, later)).toMatchObject({
      kind: "sent",
    });
  });

  it("the workflow must be older than the claim, too", async () => {
    const { channelId } = await connected();
    const before = new Date(Date.now() - 60_000);
    const [refused, sent] = [newId("delivery"), newId("delivery")];
    await engine.send(channelId, sent, POST);
    refuse();
    await engine.send(channelId, refused, POST);
    expect(await engine.outcome(channelId, refused, before)).toMatchObject({
      kind: "unclear",
    });
    expect(await engine.outcome(channelId, sent, before)).toMatchObject({
      kind: "sent",
    });
  });

  it("a send that can't be noted isn't begun", async () => {
    const { channelId } = await connected();
    const deliveryId = newId("delivery");
    vi.spyOn(tries(), "began").mockRejectedValueOnce(
      new Error("the database is gone"),
    );
    await expect(engine.send(channelId, deliveryId, POST)).rejects.toThrow(
      AskLater,
    );
    expect(double.runs).toEqual([]);
    expect(await engine.outcome(channelId, deliveryId, later)).toMatchObject({
      kind: "not-sent",
    });
    expect(await engine.send(channelId, deliveryId, POST)).toMatchObject({
      kind: "sent",
    });
  });
});

describe("disconnecting", () => {
  it("takes the workflow off, then the secrets, then the documents", async () => {
    const { channelId, workflowId, connectionId } = await connected();
    const order: string[] = [];
    api.beforeEveryWrite((id) => {
      if (id === workflowId) order.push("workflow off");
    });
    double.before = (mutation) => {
      if (mutation === "cancelRun") return;
      expect(workflow(workflowId).state.global.status).toBe("DISABLED");
      expect(connections()[0].header.id).toBe(connectionId);
      order.push(mutation);
    };
    await engine.disconnect(channelId);
    expect(order).toEqual([
      "workflow off",
      "deleteSecret",
      "deleteSecret",
      "deleteSecret",
    ]);
    expect(double.secrets.size).toBe(0);
    expect(connections()).toEqual([]);
    expect(workflows()).toEqual([]);
    // Nothing is left to do, and that is no mistake.
    await engine.disconnect(channelId);
  });

  it("is refused while a post is on its way, and so is a new connection", async () => {
    const { channel, channelId, workflowId } = await connected();
    const refused = { extensions: { code: "SENDING" } };
    const held = hold();
    const send = engine.send(channelId, newId("delivery"), POST);
    await held.until(1);
    const calls = [
      () => engine.disconnect(channelId),
      () => engine.connect(channel, FIELDS),
      () => engine.check(channelId),
    ];
    for (const call of calls)
      await expect(call()).rejects.toMatchObject(refused);
    held.letGo();
    await send;

    // Also one that only the engine knows of, after a restart.
    const run = double.begin(workflowId, { deliveryId: "waits" }, "PENDING");
    for (const call of calls.slice(0, 2)) {
      await expect(call()).rejects.toMatchObject(refused);
    }
    expect(workflow(workflowId).state.global.status).toBe("ENABLED");
    Object.assign(run, { status: "SUCCEEDED" });
    await engine.disconnect(channelId);
  });

  it("can be repeated, wherever it broke off, and leaves no secret", async () => {
    for (let step = 1, isOver = false; !isOver; step++) {
      for (const isDone of [false, true]) {
        const { channelId } = await connected();
        const start = api.stopAt(step, isDone);
        isOver = await engine.disconnect(channelId).then(
          () => true,
          () => false,
        );
        start();
        crash();
        await engine.disconnect(channelId);
        expect(double.secrets.size).toBe(0);
        expect(connections()).toEqual([]);
        expect(workflows()).toEqual([]);
      }
      expect(step).toBeLessThan(40);
    }
  });
});

describe("the start", () => {
  const pin = (version: string) => (id: string) => {
    const { steps } = workflow(id).state.global;
    const { retry, ...step } = steps[0];
    return api.write(
      id,
      act("REMOVE_STEP", { id: step.id }),
      act("ADD_STEP", {
        ...step,
        propertySettings: null,
        pieceVersion: version,
        retry,
      }),
      act("ADD_EDGE", {
        id: "start",
        from: "trigger",
        to: step.id,
        port: "next",
      }),
      act("PUBLISH_WORKFLOW", { publishedAt: new Date().toISOString() }),
    );
  };
  const versionOf = (id: string) =>
    workflow(id).state.global.published?.steps[0].pieceVersion;

  it("moves every channel to the installed version", async () => {
    const all = [await connected(), await connected()];
    for (const { workflowId } of all) await pin("0.9.0")(workflowId);
    await engine.prepare();
    for (const { workflowId, channelId } of all) {
      expect(versionOf(workflowId)).toBe(manifest.version);
      const result = await engine.send(channelId, newId("delivery"), POST);
      expect(result.kind).toBe("sent");
    }
  });

  it("leaves what is right as it is, and what is off, off", async () => {
    const [one, two] = [await connected(), await connected()];
    await api.write(
      two.workflowId,
      act("SET_WORKFLOW_STATUS", { status: "DISABLED" }),
    );
    const before = workflow(one.workflowId).state.global.version;
    await engine.prepare();
    expect(workflow(one.workflowId).state.global.version).toBe(before);
    expect(workflow(two.workflowId).state.global.status).toBe("DISABLED");
  });

  it("isn't needed: a send does the same by itself", async () => {
    const { channelId, workflowId } = await connected();
    await pin("0.9.0")(workflowId);
    const result = await engine.send(channelId, newId("delivery"), POST);
    expect(result.kind).toBe("sent");
    expect(double.sent[0].pieceVersion).toBe(manifest.version);
  });

  describe("after a version of Masthead that used other operations", () => {
    /** Makes the documents as that version would have. */
    const asBefore = async <T>(task: () => Promise<T>): Promise<T> => {
      const lists: Record<string, string[]> = OPERATIONS;
      const now = structuredClone(lists);
      // One that it lacked, one that it had besides, and in another order.
      lists.workflow.reverse().push("SET_WORKFLOW_DESCRIPTION");
      lists.connection.reverse().push("SET_CONNECTION_OWNER");
      lists.connection.splice(lists.connection.indexOf("SET_CONFIG_VALUE"), 1);
      try {
        return await task();
      } finally {
        for (const [kind, list] of Object.entries(now)) {
          lists[kind].splice(0, Infinity, ...list);
        }
      }
    };
    const allowed = (id: string) =>
      serverOperations(
        [...connections(), ...workflows()].find(
          ({ header }) => header.id === id,
        )!.state.auth as unknown as Policy,
      );

    it("a channel stays connected, and may do what this one does", async () => {
      const { channelId, connectionId, workflowId } = await asBefore(connected);
      expect(allowed(workflowId)).not.toEqual(OPERATIONS.workflow);
      const send = () => engine.send(channelId, newId("delivery"), POST);
      expect(await send()).toMatchObject({ kind: "sent" });

      await engine.prepare();
      expect(allowed(workflowId)).toEqual(OPERATIONS.workflow);
      expect(allowed(connectionId)).toEqual(OPERATIONS.connection);
      const { operations } = api.permissions;
      for (const [id, kind] of [
        [workflowId, "workflow"],
        [connectionId, "connection"],
      ] as const) {
        for (const operation of OPERATIONS[kind]) {
          expect(operations.get(id)?.has(operation)).toBe(true);
        }
      }
      expect(await send()).toMatchObject({ kind: "sent" });
      expect(await engine.check(channelId)).toMatchObject({ ok: true });
      const before = api.snapshot();
      await engine.prepare();
      expect(api.snapshot()).toEqual(before);
    });

    it("the same documents are used to connect again", async () => {
      const { channel, ...ids } = await asBefore(connected);
      expect(await engine.connect(channel, FIELDS)).toEqual({
        connectionId: ids.connectionId,
        workflowId: ids.workflowId,
      });
      expect(allowed(ids.connectionId)).toEqual(OPERATIONS.connection);
    });

    it("a policy that lets in anybody else still isn't ours", async () => {
      const { channelId, workflowId } = await connected();
      const { grants } = workflow(workflowId).state.auth;
      const theirs = { ...grants[1], id: "theirs" };
      grants.push(theirs);
      expect(
        await engine.send(channelId, newId("delivery"), POST),
      ).toMatchObject({ kind: "not-sent" });
      expect(double.sent).toEqual([]);
    });
  });

  it("shuts the drive again if somebody has opened it", async () => {
    const { workflowId } = await connected();
    const driveId = parentOf(workflowId) as string;
    api.permissions.protected.delete(driveId);
    api.permissions.owners.set(driveId, PEOPLE.stranger);
    api.permissions.of(driveId).set(PEOPLE.stranger, "ADMIN");
    expect(await mayRead(workflowId, PEOPLE.stranger)).toBe(true);
    await engine.prepare();
    expect(await mayRead(workflowId, PEOPLE.stranger)).toBe(false);
    expect(await mayRead(workflowId, SYSTEM)).toBe(true);
  });

  it("sends nothing from a drive that hangs under another one", async () => {
    const { workflowId, channelId } = await connected();
    const theirs = api.addDrive({ owner: PEOPLE.stranger });
    api.linkLate(theirs, parentOf(workflowId) as string);
    const result = await engine.send(channelId, newId("delivery"), POST);
    expect(result).toMatchObject({
      kind: "not-sent",
      reason: expect.stringMatching(/whoever looks after/) as string,
    });
    expect(double.sent).toEqual([]);
  });

  it("touches no workflow of anybody else", async () => {
    const { workflowId } = await connected();
    const other = structuredClone(workflow(workflowId));
    other.header.id = "theirs";
    const drive = api.addDrive({ owner: PEOPLE.stranger });
    api.addDocument(drive, other);
    await pin("0.9.0")("theirs");
    await engine.prepare();
    expect(versionOf("theirs")).toBe("0.9.0");
  });
});

describe("a secret", () => {
  it("is in no document, answer, error or log line of all this", async () => {
    const answers: unknown[] = [];
    const note = async (call: Promise<unknown>) =>
      answers.push(
        await call.catch((error: Error) => [
          String(error),
          Object.entries(error),
        ]),
      );
    const { channel, channelId } = await connected();
    double.account = () =>
      Promise.resolve({ ok: true, label: "hooks.example" });
    await note(engine.check(channelId));
    await note(engine.send(channelId, newId("delivery"), POST));
    double.piece = throws(new Unclear("No answer."));
    await note(engine.send(channelId, newId("delivery"), POST));
    double.before = (mutation) => {
      if (mutation === "fire" || mutation === "deleteSecret") {
        throw new Error("the database is gone");
      }
    };
    await note(engine.send(channelId, newId("delivery"), POST));
    await note(engine.connect(channel, FIELDS));
    await note(engine.connect(channel, [...FIELDS, ...FIELDS]));
    await note(engine.disconnect(channelId));
    expect(answers).toHaveLength(7);
    expect(printed.length).toBeGreaterThan(0);
    expectNoSecrets([answers, printed, double.runs, api.snapshot()]);
  });
});

describe("Masthead's seal", () => {
  /** A payload as a stranger with no key would hand to the engine. */
  const unsealed = (deliveryId: string) => ({
    deliveryId,
    ...POST,
    repeat: null,
    link: null,
    canonicalUrl: null,
  });

  it("is what makes the piece refuse a post Masthead didn't seal", async () => {
    const { workflowId } = await connected();
    // As if a stranger fired our workflow with a payload of their own. Only
    // Masthead's address may read it, so this fires as that address.
    const run = (await double.call(
      "fire",
      { workflowId, payload: unsealed(newId("delivery")) },
      SYSTEM,
    )) as { steps: { status: string; errorName: string | null }[] };
    expect(run.steps[0]).toMatchObject({
      status: "FAILED",
      errorName: "NotApproved",
    });
    expect(double.sent).toEqual([]);
  });

  it("made for one channel doesn't fit another, even with all the meta", async () => {
    const one = await connected();
    const two = await connected();
    const keyOfOne = await sealKeys().get(one.channelId);
    const deliveryId = newId("delivery");
    const payload = unsealed(deliveryId);
    const content = Object.fromEntries(
      SEALED_CONTENT.map((name) => [
        name,
        (payload as Record<string, unknown>)[name] ?? null,
      ]),
    ) as Sealed;
    // One channel's seal, copied whole onto the other channel's workflow.
    const forged = {
      ...payload,
      sealConnectionId: one.connectionId,
      seal: sealOf(keyOfOne as string, one.connectionId, content),
    };
    const run = (await double.call(
      "fire",
      { workflowId: two.workflowId, payload: forged },
      SYSTEM,
    )) as { steps: { errorName: string | null }[] };
    expect(run.steps[0].errorName).toBe("NotApproved");
    expect(double.sent).toEqual([]);
  });

  it("is written before the workflow is on, so a crash leaves no gap", async () => {
    const channel = channelOf("webhook");
    // A stop after the table key, before the connection's secret of it.
    for (const at of ["createSecret"] as const) {
      double.before = (mutation) => {
        if (mutation === at) throw new Error("the process is gone");
      };
      await expect(engine.connect(channel, FIELDS)).rejects.toThrow();
      crash();
      double.before = () => undefined;
      // Until it is connected again nothing is sent, so nothing is refused.
      const half = await engine.send(channel.id, newId("delivery"), POST);
      expect(half.kind).toBe("not-sent");
      expect(double.sent).toEqual([]);
      // Connecting again sets one key in both, and a send then goes out.
      await engine.connect(channel, FIELDS);
      const sent = await engine.send(channel.id, newId("delivery"), POST);
      expect(sent.kind).toBe("sent");
    }
  });

  /** The engine lets a run wait for this long before its step. */
  const waitInTheEngine = (minutes: number) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    double.before = (mutation) => {
      if (mutation !== "fire") return;
      const begin = double.begin.bind(double);
      vi.spyOn(double, "begin").mockImplementationOnce((...args) => {
        const run = begin(...args);
        vi.setSystemTime(Date.now() + minutes * 60_000);
        return run;
      });
    };
  };

  it("fits as long as a run may wait in the engine, and a little longer", async () => {
    const { channelId, workflowId } = await connected();
    const { policy } = workflow(workflowId).state.global.published!;
    const limitMs = policy.runTimeoutSeconds * 1000;
    expect(SEAL_VALID_MS).toBeGreaterThanOrEqual(limitMs + 2 * 60_000);
    expect(SEAL_VALID_MS).toBeLessThanOrEqual(limitMs + 10 * 60_000);
    waitInTheEngine(limitMs / 60_000);
    const { kind } = await engine.send(channelId, newId("delivery"), POST);
    expect(kind).toBe("sent");
  });

  it("that has ended refuses no post: it can be sent again", async () => {
    const { channelId } = await connected();
    waitInTheEngine(24 * 60);
    const deliveryId = newId("delivery");
    const result = await engine.send(channelId, deliveryId, POST);
    expect(result).toMatchObject({ kind: "not-sent" });
    expect(double.sent).toEqual([]);
    double.before = () => undefined;
    expect(await engine.send(channelId, deliveryId, POST)).toMatchObject({
      kind: "sent",
    });
  });

  it("can't be made without its key, so nothing is started", async () => {
    const { channel, channelId } = await connected();
    await engine.check(channelId);
    await sealKeys().remove(channelId);
    const account = vi.spyOn(double, "account");
    const again = /Connect the channel again under Integrations\.$/;
    expect(await engine.send(channelId, newId("delivery"), POST)).toEqual({
      kind: "not-sent",
      reason: expect.stringMatching(again) as string,
    });
    expect(double.runs).toEqual([]);
    expect(await engine.check(channelId)).toEqual({
      ok: false,
      needsKeys: true,
      detail: expect.stringMatching(again) as string,
    });
    expect(account).not.toHaveBeenCalled();
    await engine.connect(channel, FIELDS);
    const sent = await engine.send(channelId, newId("delivery"), POST);
    expect(sent.kind).toBe("sent");
  });

  it("that doesn't fit the connection's key refuses no post either", async () => {
    const { channel, channelId } = await connected();
    await sealKeys().set(channel, "ab".repeat(32));
    const deliveryId = newId("delivery");
    const first = await engine.send(channelId, deliveryId, POST);
    expect(first).toMatchObject({ kind: "not-sent" });
    expect(await engine.outcome(channelId, deliveryId, later)).toEqual(first);
    const again = { ...POST, repeat: true };
    expect(await engine.send(channelId, deliveryId, again)).toMatchObject({
      kind: "unclear",
    });
    expect(double.sent).toEqual([]);
  });

  it("is a new key on reconnecting, and the old one no longer fits", async () => {
    const { channel, channelId } = await connected();
    const before = await sealKeys().get(channelId);
    await engine.connect(channel, FIELDS);
    const after = await sealKeys().get(channelId);
    expect(after).not.toBe(before);
    expect(after).toMatch(/^[0-9a-f]{64}$/);
  });
});

const parentOf = (id: string): string | undefined =>
  [...api.permissions.protected].find(
    (drive) =>
      documents("powerhouse/document-drive").some(
        ({ header }) => header.id === drive,
      ) &&
      api.documents(typeOf(id), drive).some(({ header }) => header.id === id),
  );
const typeOf = (id: string) =>
  connections().some(({ header }) => header.id === id)
    ? "powerhouse/connection"
    : "powerhouse/workflow";

function expectNoSecrets(written: unknown) {
  const text = JSON.stringify(written);
  for (const value of Object.values(SECRETS)) {
    expect(text).not.toContain(value);
  }
  expect(text).not.toContain("T0K3N");
}
