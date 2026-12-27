/**
 * The engine bridge on a real Switchboard, with permissions on and sign-ins that
 * are checked. Run it after every update of Powerhouse: Masthead starts runs
 * with resolvers that aren't documented.
 *
 *     pnpm test:engine
 *
 * It works in a copy of the project, on four ports from MASTHEAD_TEST_PORT on
 * (20500), and in MASTHEAD_TEST_FOLDER, or a temporary folder that is deleted
 * when all went well. Nothing outside this computer is contacted: see
 * `no-way-out.ts`.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { RequestListener } from "node:http";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Action, GlobalStateOf } from "document-model";
import { fingerprint } from "../../document-models/post/fingerprint.js";
import { Post } from "../../document-models/post/index.js";
import { certificateFor, startHttps } from "../../lib/testing-https.js";
import type { SendResult } from "../../subgraphs/masthead-api/engine/results.js";
import { dated } from "../../subgraphs/masthead-api/testing-reactor.js";
import { startReceiver } from "./receiver.js";
import { startRenown, type Person } from "./renown.js";
import {
  makeCopy,
  sleep,
  startSwitchboard,
  STRANGERS,
  type Switchboard,
} from "./switchboard.js";

const { actions } = Post;

const PORT = Number(process.env.MASTHEAD_TEST_PORT ?? 20500);
const given = process.env.MASTHEAD_TEST_FOLDER;
const folder = given ?? mkdtempSync(join(tmpdir(), "masthead-engine-"));

/** They must never be written down anywhere. */
const PATH = "/hooks/catch/4711/Xk29TfQvLm";
const SIGNING_SECRET = "zebra-violin-quartz-harbor-91";

const POST = {
  role: "POST",
  title: "Hello",
  text: "Grüße 👋 {{trigger.payload.title}} from the timer",
  html: "<p>Hello</p>",
  markdown: "Hello",
  excerpt: "",
  tags: ["one"],
  media: [],
};

let renown: Awaited<ReturnType<typeof startRenown>>;
let receiver: Awaited<ReturnType<typeof startReceiver>>;
/** Another server, whose images people show in their posts. */
const IMAGES = "images.example";
let images: Awaited<ReturnType<typeof startHttps>>;
/** What it answers with right now, or nothing for as long as it is undefined. */
let shows: { status: number; body: Buffer } | undefined;
let copy: string;
let switchboard: Switchboard;
/** The publication's admin, a member, a stranger, and who runs the Switchboard. */
let people: Record<"ada" | "eli" | "sam" | "root", Person>;
let driveId: string;
let channelId: string;

const start = async (more: Record<string, string> = {}) => {
  switchboard = await startSwitchboard({
    copy,
    folder,
    port: PORT,
    env: {
      ...more,
      RENOWN_URL: renown.url,
      AUTH_ENABLED: "true",
      DOCUMENT_PERMISSIONS_ENABLED: "true",
      ADMINS: people.root.address,
      MASTHEAD_FOUNDERS: people.ada.address,
      MASTHEAD_TEST_STAND_IN: `${IMAGES}:${PORT + 3}`,
      NODE_EXTRA_CA_CERTS: join(folder, "images.pem"),
    },
  });
};

beforeAll(async () => {
  mkdirSync(folder, { recursive: true });
  renown = await startRenown(PORT + 1);
  receiver = await startReceiver(PORT + 2, PATH, SIGNING_SECRET);
  const certificate = certificateFor([IMAGES]);
  writeFileSync(join(folder, "images.pem"), certificate.cert);
  const answer: RequestListener = (_, response) => {
    // Otherwise it stays open, as with a server that is far too slow.
    if (shows) response.writeHead(shows.status).end(shows.body);
  };
  images = await startHttps(certificate, answer, { port: PORT + 3 });
  await renown.signIn("server", join(folder, "data", ".ph"));
  const [ada, eli, sam, root] = await Promise.all(
    ["ada", "eli", "sam", "root"].map((name) => renown.person(name)),
  );
  people = { ada, eli, sam, root };
  copy = makeCopy(folder, "1.0.0");
  await start();
});

let isWell = true;
afterEach(({ task }) => {
  if (task.result?.state === "fail") isWell = false;
});
afterAll(async () => {
  receiver.hold(false);
  await switchboard.stop();
  switchboard.clear();
  await receiver.stop();
  await images.stop();
  await renown.stop();
  if (isWell && !given) rmSync(folder, { recursive: true });
  else console.log(`What it wrote is in ${folder}`);
});

/** Calls Masthead's API, as Ada if nobody else, and returns the field's value. */
async function api<T>(
  query: string,
  variables: object = {},
  person: Person = people.ada,
): Promise<T> {
  const { data, errors } = await switchboard.gql<Record<string, T>>(
    "masthead-api",
    query,
    { d: driveId, c: channelId, ...variables },
    person,
  );
  if (!data) throw new Error(JSON.stringify(errors));
  return Object.values(data)[0];
}

let count = 0;
const newId = () => `delivery-${String(++count).padStart(6, "0")}`;

/** The deliveries that were sent once more on purpose. */
const repeated = new Set<string>();

const send = (deliveryId: string, more: object = {}) =>
  switchboard.order<SendResult>("send", {
    channelId,
    deliveryId,
    input: { ...POST, ...more },
  });
/** The same, for one that a kill cuts off. */
const sendIntoNothing = (deliveryId: string) =>
  void send(deliveryId).catch(() => undefined);

const outcome = (deliveryId: string) =>
  switchboard.order<SendResult>("outcome", {
    channelId,
    deliveryId,
    since: new Date().toISOString(),
  });
/** Once it is over. After a restart, a run that waited goes out by itself. */
const settled = async (deliveryId: string): Promise<SendResult> => {
  for (;;) {
    const result = await outcome(deliveryId);
    if (result.kind !== "running") return result;
    await sleep(200);
  }
};

const arrived = (deliveryId: string) =>
  vi.waitFor(() => expect(receiver.count(deliveryId)).toBe(1), 20_000);

const restart = async (
  signal: "SIGTERM" | "SIGKILL",
  more?: Record<string, string>,
) => {
  await switchboard.stop(signal);
  await start(more);
};

const ids = () =>
  switchboard.order<{ workflowId?: string; connectionId?: string }>("ids", {
    channelId,
  });

const FIELDS = [
  { name: "address", value: `http://127.0.0.1:${PORT + 2}${PATH}` },
  { name: "secret", value: SIGNING_SECRET },
];
const addChannel = () =>
  api<string>(
    `mutation ($d: String!) { mastheadAddChannel(driveId: $d, moduleId: "webhook", name: "Hook") }`,
  );
const connect = () =>
  api<{ state: string }>(
    `mutation ($d: String!, $c: OID!, $fields: [MastheadFieldInput!]!) {
      mastheadConnect(driveId: $d, channelId: $c, fields: $fields) { state account problem }
    }`,
    { fields: FIELDS },
  );
const disconnect = () =>
  api<boolean>(
    `mutation ($d: String!, $c: OID!) { mastheadDisconnect(driveId: $d, channelId: $c) }`,
  );

describe("a channel", () => {
  it("is connected by an admin of the publication", async () => {
    const created = await api<{ driveId: string }>(
      `mutation { mastheadCreatePublication(origin: "engine-test-0000000001", name: "The Daily", timezone: "Europe/Berlin", language: "en", me: { name: "Ada" }) { driveId } }`,
    );
    ({ driveId } = created);
    await api(
      `mutation ($d: String!, $id: OID!) { mastheadAddMember(driveId: $d, id: $id, name: "Eli", role: ADMIN) }`,
      { id: people.eli.address },
    );
    channelId = await addChannel();
    const connection = await connect();
    expect(connection).toEqual({
      state: "CONNECTED",
      account: `127.0.0.1:${PORT + 2}`,
      problem: null,
    });
  });

  it("gets a post from a timer, signed and unchanged, and gives its link", async () => {
    const deliveryId = newId();
    const before = Date.now();
    const sent = await send(deliveryId);
    expect(sent).toEqual({
      ...{ kind: "sent", url: "https://blog.example/posts/1" },
      at: expect.any(String) as string,
    });
    const { at } = sent as { at: string };
    expect(Date.parse(at)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(at)).toBeLessThanOrEqual(Date.now());
    expect(receiver.received).toEqual([
      { deliveryId, text: POST.text, isSigned: true },
    ]);
    // The journal keeps the time, whenever somebody asks.
    expect(await outcome(deliveryId)).toMatchObject({ kind: "sent", at });
    // Not again, whoever asks.
    await send(deliveryId, { repeat: true });
    expect(receiver.count(deliveryId)).toBe(1);
  });

  it("refuses a post, and nothing of it is repeated by itself", async () => {
    for (const [status, result] of [
      [422, { kind: "refused" }],
      [401, { kind: "refused", reconnect: true }],
      [429, { kind: "refused", retryAfterMs: 30_000 }],
      [500, { kind: "unclear" }],
    ] as const) {
      receiver.answerWith(status);
      const deliveryId = newId();
      expect(await send(deliveryId)).toMatchObject(result);
      expect(await outcome(deliveryId)).toMatchObject(result);
      expect(receiver.count(deliveryId)).toBe(1);
    }
    receiver.answerWith(200);
  });

  it("gets a post of 400 KB, which is found again", async () => {
    receiver.answerWith(500);
    const deliveryId = newId();
    await send(deliveryId, { markdown: "ä".repeat(200_000) });
    expect(await outcome(deliveryId)).toMatchObject({ kind: "unclear" });
    receiver.answerWith(200);
  });
});

describe("nobody else", () => {
  it("can start, repeat, look at or change any of it", async () => {
    const { workflowId, connectionId } = await ids();
    const before = receiver.received.length;
    const calls = [
      `mutation { workflowRuntime { fire(workflowId: "${workflowId}", payload: { deliveryId: "theirs", role: "POST", text: "No" }) { status } } }`,
      `mutation { workflowRuntime { testStep(workflowId: "${workflowId}", stepId: "publish") { status } } }`,
      `mutation { workflowRuntime { checkConnection(connectionId: "${connectionId}") { ok } } }`,
      `mutation { workflowRuntime { createSecret(value: "x", documentId: "${connectionId}") { ref } } }`,
      `mutation { workflowRuntime { startOAuth(connectionId: "${connectionId}") { state } } }`,
      `query { workflowRuntime { runs(workflowId: "${workflowId}") { id } } }`,
      `query { workflowRuntime { blockResolutions(workflowId: "${workflowId}") { match } } }`,
    ];
    for (const person of [...Object.values(people), undefined]) {
      const ask = (query: string) =>
        switchboard.gql<{ workflowRuntime: Record<string, unknown> }>(
          "workflow-runtime",
          query,
          {},
          person,
        );
      for (const call of calls) {
        const { data, errors } = await ask(call);
        expect(data?.workflowRuntime, call).toBeUndefined();
        expect(errors?.[0].message, call).toMatch(/Forbidden/);
      }
      const { data } = await ask(
        "query { workflowRuntime { connections { id } secrets { ref } runs { id } } }",
      );
      // Not signed in, one is refused altogether.
      expect(data?.workflowRuntime ?? NOTHING).toEqual(NOTHING);
    }
    expect(receiver.received).toHaveLength(before);
  });
  const NOTHING = { connections: [], secrets: [], runs: [] };

  /** Later than all before it: the reactor goes by the dates. */
  let last = 0;
  const nextDate = () => {
    last = Math.max(last + 1, Date.now());
    return new Date(last).toISOString();
  };

  interface Step {
    status: string;
    errorName: string | null;
    error: string | null;
    output: unknown;
  }

  /** What a stranger's own workflow does whose one step is this. */
  async function theirStep(step: object): Promise<Step> {
    const { data } = await switchboard.gql<{
      createEmptyDocument: { id: string };
    }>(
      "r",
      `mutation { createEmptyDocument(documentType: "powerhouse/workflow") { id } }`,
      {},
      people.sam,
    );
    const id = data!.createEmptyDocument.id;
    const trigger = {
      ...{ id: "t", config: {}, triggerName: "manual" },
      ...{ pieceName: "@powerhousedao/piece-core", pieceVersion: "0.0.0" },
    };
    const actions = [
      ["SET_WORKFLOW_NAME", { name: "Theirs" }],
      ["SET_TRIGGER", trigger],
      ["ADD_STEP", { id: "s", key: "s", name: "S", config: {}, ...step }],
      ["ADD_EDGE", { id: "e", from: "t", to: "s", port: "next" }],
      ["PUBLISH_WORKFLOW", { publishedAt: new Date().toISOString() }],
      ["SET_WORKFLOW_STATUS", { status: "ENABLED" }],
    ].map(([type, input]) => ({
      ...{ id: crypto.randomUUID(), scope: "global", type, input },
      timestampUtcMs: nextDate(),
    }));
    const { errors } = await switchboard.gql(
      "r",
      `mutation ($id: String!, $a: [ActionInput!]!) { execute(documentIdOrSlug: $id, actions: $a) { id } }`,
      { id, a: actions },
      people.sam,
    );
    expect(errors).toBeUndefined();
    const fired = await switchboard.gql<{
      workflowRuntime: { fire: { steps: Step[] } };
    }>(
      "workflow-runtime",
      `mutation ($w: String!) { workflowRuntime { fire(workflowId: $w, payload: {}) { steps { status errorName error output } } } }`,
      { w: id },
      people.sam,
    );
    const steps = fired.data?.workflowRuntime.fire.steps;
    expect(steps, JSON.stringify(fired.errors)).toHaveLength(1);
    return steps![0];
  }

  it.each(["1.0.0", "9.9.9"])(
    "can post through our channel with a workflow of their own and our piece %s",
    async (pieceVersion) => {
      const { connectionId } = await ids();
      const before = receiver.received.length;
      const step = await theirStep({
        ...{ pieceName: "@froid1911/piece-masthead-webhook", pieceVersion },
        ...{ actionName: "publish", connectionId },
        config: {
          ...{ role: "POST", text: "Never approved" },
          ...{ deliveryId: "theirs-1", tags: [], media: [] },
        },
      });
      // It is our own piece that says so. It has their post and our key.
      expect(step).toMatchObject({
        status: "FAILED",
        errorName: "NotApproved",
      });
      expect(receiver.received).toHaveLength(before);
    },
  );

  it.each([
    [STRANGERS[0], "publish"],
    [STRANGERS[1], "code"],
  ])(
    "gets our connection with a piece of their own: %s",
    async (pieceName, actionName) => {
      const { connectionId } = await ids();
      const step = { pieceName, pieceVersion: "1.0.0", actionName };
      // It runs, and would give away what it gets.
      const alone = await theirStep(step);
      expect(alone).toMatchObject({
        status: "SUCCEEDED",
        output: { ran: true },
      });
      const withOurs = await theirStep({ ...step, connectionId });
      console.log(`${pieceName} with our connection: ${withOurs.error}`);
      expect(withOurs).toMatchObject({
        status: "FAILED",
        errorName: "ConnectorMismatchError",
      });
      expect(JSON.stringify(withOurs)).not.toMatch(/4711|zebra/);
    },
  );

  it("gets it with the name of a piece that doesn't exist", async () => {
    const { connectionId } = await ids();
    const step = await theirStep({
      ...{ pieceName: "@sam/nowhere", pieceVersion: "1.0.0" },
      ...{ actionName: "publish", connectionId },
    });
    console.log(`A made-up name with our connection: ${step.error}`);
    expect(step.status).toBe("FAILED");
    expect(JSON.stringify(step)).not.toMatch(/4711|zebra/);
  });
});

describe("the seal", () => {
  const fire = async (minutes: number) => {
    const deliveryId = newId();
    const { steps } = await switchboard.order<{
      steps: { status: string; errorName: string | null }[];
    }>("fireWithSealOf", { channelId, deliveryId, input: POST, minutes });
    return { step: steps[0], arrived: receiver.count(deliveryId) };
  };

  it("holds longer than a run may wait, and then no more", async () => {
    expect(await fire(61)).toMatchObject({
      step: { status: "SUCCEEDED" },
      arrived: 1,
    });
    expect(await fire(66)).toMatchObject({
      step: { status: "FAILED", errorName: "NotApproved" },
      arrived: 0,
    });
  });

  it("can't be made without its key: nothing is sent, and the check says so", async () => {
    await switchboard.order("loseKey", { channelId });
    const deliveryId = newId();
    const result = await send(deliveryId);
    expect(result).toEqual({
      kind: "not-sent",
      reason: expect.stringMatching(/Connect the channel again/) as string,
    });
    const check = await api(
      `mutation ($d: String!, $c: OID!) { mastheadCheckChannel(driveId: $d, channelId: $c) { state problem } }`,
    );
    expect(check).toEqual({
      state: "NEEDS_RECONNECT",
      problem: expect.stringMatching(/Connect the channel again/) as string,
    });
    expect(await connect()).toMatchObject({ state: "CONNECTED" });
    // The same one, for it never went out.
    expect(await send(deliveryId)).toMatchObject({ kind: "sent" });
    expect(receiver.count(deliveryId)).toBe(1);
  });
});

describe("when the Switchboard stops in the middle of a post", () => {
  it.each(["SIGKILL", "SIGTERM"] as const)(
    "by %s, nobody knows what became of it, and it isn't sent again",
    async (signal) => {
      receiver.hold(true);
      const [going, waiting] = [newId(), newId()];
      sendIntoNothing(going);
      await arrived(going);
      expect(await outcome(going)).toEqual({ kind: "running" });
      sendIntoNothing(waiting);
      await sleep(500);
      await restart(signal);
      receiver.hold(false);

      const result = await settled(going);
      expect(result).toMatchObject({ kind: "unclear" });
      expect(await send(going)).toEqual(result);
      expect(receiver.count(going)).toBe(1);

      // The other one waited for its turn, so it never began.
      expect(await settled(waiting)).toMatchObject({ kind: "not-sent" });
      expect(receiver.count(waiting)).toBe(0);
      expect(await send(waiting)).toMatchObject({ kind: "sent" });
      expect(receiver.count(waiting)).toBe(1);
    },
  );

  it("at any moment, the outcome is never better than the truth", async () => {
    for (const share of [0.4, 0.6, 0.7, 0.8, 0.85, 0.9, 1, 1.1]) {
      // The first one after a start takes much longer than the others.
      await send(newId());
      const before = Date.now();
      await send(newId());
      const ms = Math.round((Date.now() - before) * share);
      const deliveryId = newId();
      sendIntoNothing(deliveryId);
      await sleep(ms);
      await restart("SIGKILL");
      const { kind } = await settled(deliveryId);
      const count = receiver.count(deliveryId);
      console.log(`Killed after ${ms} ms: ${count} requests, ${kind}`);
      expect(count).toBeLessThanOrEqual(1);
      if (count === 1) expect(kind).toMatch(/^(?:sent|unclear)$/);
      if (kind === "sent") expect(count).toBe(1);
      if (kind === "not-sent") {
        expect(await send(deliveryId)).toMatchObject({ kind: "sent" });
        expect(receiver.count(deliveryId)).toBe(1);
      }
    }
  });
});

describe("a new version of Masthead", () => {
  it("moves the channel to its own piece at the start", async () => {
    await switchboard.stop();
    // It also uses an operation that this one doesn't.
    makeCopy(folder, "1.0.1", {
      "subgraphs/masthead-api/engine/workflows.ts": (text) =>
        text.replace(
          '"SET_WORKFLOW_NAME",\n    "SET_POLICY",',
          '"SET_WORKFLOW_DESCRIPTION",\n    "SET_WORKFLOW_NAME",\n    "SET_POLICY",',
        ),
    });
    await start();
    await vi.waitFor(async () => {
      const pins = await switchboard.order("pins");
      expect(pins).toEqual([
        {
          channelId,
          version: "1.0.1",
          operations: expect.arrayContaining([
            "SET_WORKFLOW_DESCRIPTION",
          ]) as string[],
        },
      ]);
    }, 20_000);
    const deliveryId = newId();
    expect(await send(deliveryId)).toMatchObject({ kind: "sent" });
    expect(receiver.count(deliveryId)).toBe(1);
  });
});

describe("when the journal has lost a try", () => {
  const UNCLEAR = { kind: "unclear" };
  /** One that arrived, although nobody knows. */
  const unclearOne = async () => {
    receiver.answerWith(500);
    const deliveryId = newId();
    expect(await send(deliveryId)).toMatchObject(UNCLEAR);
    expect(receiver.count(deliveryId)).toBe(1);
    receiver.answerWith(200);
    return deliveryId;
  };
  /** Nothing says "not sent" or "refused" of it any more. */
  const expectUnclear = async (deliveryId: string) => {
    expect(await outcome(deliveryId)).toMatchObject(UNCLEAR);
    expect(await send(deliveryId)).toMatchObject(UNCLEAR);
    expect(receiver.count(deliveryId)).toBe(1);
    receiver.answerWith(422);
    repeated.add(deliveryId);
    const again = await send(deliveryId, { repeat: true });
    receiver.answerWith(200);
    expect(again).toMatchObject(UNCLEAR);
    expect(await outcome(deliveryId)).toEqual(again);
  };

  it("with its workflow, as the channel was connected again", async () => {
    const deliveryId = await unclearOne();
    const sent = newId();
    await send(sent);
    await disconnect();
    expect(await outcome(deliveryId)).toMatchObject(UNCLEAR);
    const early = await send(deliveryId, { repeat: true });
    expect(early).toMatchObject(UNCLEAR);
    await connect();
    await expectUnclear(deliveryId);
    // What was sent isn't sent again either.
    expect(await send(sent)).toMatchObject(UNCLEAR);
    expect(receiver.count(sent)).toBe(1);
  });

  it("because it keeps runs for a while only", async () => {
    const deliveryId = await unclearOne();
    const sent = newId();
    expect(await send(sent)).toMatchObject({ kind: "sent" });
    await sleep(1500);
    // About a second.
    await restart("SIGTERM", { PH_WORKFLOWS_RUN_RETENTION_DAYS: "0.00001" });
    await sleep(1000);
    await restart("SIGTERM");
    // Its run would still say so, if it were there.
    expect(await outcome(sent)).toMatchObject(UNCLEAR);
    expect(await send(sent)).toMatchObject(UNCLEAR);
    expect(receiver.count(sent)).toBe(1);
    await expectUnclear(deliveryId);
  });

  it("because the data was restored from a backup", async () => {
    const [data, backup] = ["data", "backup"].map((one) => join(folder, one));
    await switchboard.stop();
    cpSync(data, backup, { recursive: true });
    await start();
    const deliveryId = await unclearOne();
    const sent = newId();
    expect(await send(sent)).toMatchObject({ kind: "sent" });
    await switchboard.stop();
    rmSync(data, { recursive: true });
    cpSync(backup, data, { recursive: true });
    rmSync(backup, { recursive: true });
    await start();
    expect(await outcome(sent)).toMatchObject(UNCLEAR);
    expect(await outcome(deliveryId)).toMatchObject(UNCLEAR);
    receiver.answerWith(422);
    repeated.add(deliveryId);
    const again = await send(deliveryId, { repeat: true });
    receiver.answerWith(200);
    expect(again).toMatchObject(UNCLEAR);
    expect(await outcome(deliveryId)).toEqual(again);
  });
});

describe("the end of a connection", () => {
  const expectNothingLeft = async () => {
    expect(await ids()).toEqual({});
    const deliveryId = newId();
    expect(await send(deliveryId)).toMatchObject({ kind: "not-sent" });
    expect(receiver.count(deliveryId)).toBe(0);
  };
  const loseChannel = async () => {
    const { publicationId } = await api<{ publicationId: string }>(
      `query ($d: String!) { mastheadMe(driveId: $d) { publicationId } }`,
    );
    const order = { channelId, publicationId };
    expect(await switchboard.order("loseChannel", order)).toBe(true);
    // It is still there, and could send.
    expect(await ids()).toHaveProperty("connectionId");
  };

  it("leaves nothing to send with", async () => {
    await disconnect();
    await expectNothingLeft();
  });

  it("comes before the end of its channel", async () => {
    expect(await connect()).toMatchObject({ state: "CONNECTED" });
    await api(
      `mutation ($d: String!, $c: OID!) { mastheadRemoveChannel(driveId: $d, id: $c) }`,
    );
    await expectNothingLeft();
  });

  it("can come after the end of its channel, by hand or at the start", async () => {
    channelId = await addChannel();
    await connect();
    await loseChannel();
    expect(await disconnect()).toBe(true);
    await expectNothingLeft();

    channelId = await addChannel();
    await connect();
    await loseChannel();
    await restart("SIGTERM");
    await vi.waitFor(async () => expect(await ids()).toEqual({}), 60_000);
    await expectNothingLeft();
  });
});

describe("a post", () => {
  /** Channels of their own: a main place, and one for its teasers. */
  let hook: string;
  let echo: string;
  let posts = 0;
  beforeAll(async () => {
    [hook, echo] = [await addChannel(), await addChannel()];
    for (const id of [hook, echo]) {
      channelId = id;
      expect(await connect()).toMatchObject({ state: "CONNECTED" });
    }
  });

  type State = GlobalStateOf<typeof Post>;
  const stateOf = async (postId: string) =>
    (await switchboard.order<{ global: State }>("post", { postId })).global;
  const statusesOf = async (postId: string) =>
    (await stateOf(postId)).deliveries.map(({ status }) => status);
  const CHANGE = "{ status }";
  /** `act` puts the real one in. */
  const at = "2026-01-01T00:00:00.000Z";

  /** Signs the actions and sends them through the door, dated by its clock. */
  async function act(person: Person, postId: string, ...steps: Action[]) {
    // Whoever has changed something just before may be a moment ahead.
    await sleep(50);
    const from = Date.now();
    const actions = await person.sign(
      postId,
      steps.map((step, index) => dated(step, from + index)),
    );
    const seen = (await stateOf(postId)).reviews.length;
    return api(
      `mutation ($p: OID!, $a: [JSONObject!]!, $s: Int) {
        mastheadSend(postId: $p, actions: $a, seenReviews: $s) ${CHANGE}
      }`,
      { p: postId, a: actions, s: seen },
      person,
    );
  }
  async function approve(postId: string) {
    return act(
      people.ada,
      postId,
      actions.review({
        ...{ id: randomUUID(), verdict: "APPROVE", at },
        contentHash: fingerprint(await stateOf(postId)),
        rules: {
          ...{ requiredApprovals: 1, allowSelfApproval: false },
          reviewers: [people.ada.address, people.eli.address],
        },
        by: { id: people.ada.address },
      }),
    );
  }

  /** Eli's post with a teaser, which has a time in so many seconds. */
  async function newPost(
    inSeconds: number,
    isApproved = true,
    { delayMinutes = 0, image = "" } = {},
  ) {
    const text = `Post ${++posts}`;
    const { postId } = await api<{ postId: string }>(
      `mutation ($d: String!, $o: String!) {
        mastheadCreatePost(driveId: $d, origin: $o, title: "News", status: DRAFT) { postId }
      }`,
      { o: randomUUID() },
      people.eli,
    );
    const who = { by: { id: people.eli.address }, at };
    await act(
      people.eli,
      postId,
      actions.editContent({
        ...{ body: `${text}${image}`, slug: `post-${posts}`, ...who },
      }),
      actions.setDestinations({
        destinations: image
          ? [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }]
          : [
              { channelId: hook, role: "MAIN", delayMinutes: 0 },
              {
                ...{ channelId: echo, role: "TEASER", delayMinutes },
                text: `${text}: {link}`,
              },
            ],
        ...who,
      }),
      actions.submit(who),
    );
    if (isApproved) await approve(postId);
    const slotAt = new Date(Date.now() + inSeconds * 1000);
    await api(
      `mutation ($p: OID!, $s: DateTime!) { mastheadSchedule(postId: $p, slotAt: $s) ${CHANGE} }`,
      { p: postId, s: slotAt.toISOString() },
    );
    return { postId, text, slotAt: slotAt.getTime() };
  }
  /** What has arrived of a post, the oldest first. */
  const arrivedOf = (text: string) =>
    receiver.received.filter(
      (one) => one.text === text || one.text.startsWith(`${text}: `),
    );
  const isOut = (postId: string) =>
    vi.waitFor(
      async () => expect((await stateOf(postId)).status).toBe("PUBLISHED"),
      { timeout: 90_000, interval: 500 },
    );

  it("goes out by itself at its slot, and then its teaser with the link", async () => {
    const { postId, text, slotAt } = await newPost(4);
    await vi.waitFor(() => expect(arrivedOf(text)).toHaveLength(1), 40_000);
    const late = Date.now() - slotAt;
    console.log(`Arrived ${late} ms after its slot`);
    expect(late).toBeGreaterThanOrEqual(0);
    await isOut(postId);
    const [main, teaser, ...more] = arrivedOf(text);
    expect(more).toEqual([]);
    expect(main).toMatchObject({ text, isSigned: true });
    const [{ url }] = (await stateOf(postId)).deliveries;
    expect(url).toMatch(/^https:\/\/blog\.example\/posts\/\d+$/);
    expect(teaser).toMatchObject({ text: `${text}: ${url}`, isSigned: true });
  });

  it("goes out at once with 'publish now'", async () => {
    const { postId, text } = await newPost(3600);
    const before = Date.now();
    await api(
      `mutation ($p: OID!) { mastheadPublishNow(postId: $p) ${CHANGE} }`,
      { p: postId },
    );
    await vi.waitFor(() => expect(arrivedOf(text)).toHaveLength(1), 40_000);
    console.log(`Arrived ${Date.now() - before} ms after 'publish now'`);
    await isOut(postId);
    expect(arrivedOf(text)).toHaveLength(2);
  });

  it("whose first send is killed waits for a person, and then its teaser goes", async () => {
    receiver.hold(true);
    const { postId, text } = await newPost(2);
    await vi.waitFor(() => expect(arrivedOf(text)).toHaveLength(1), 40_000);
    await restart("SIGKILL");
    receiver.hold(false);
    await vi.waitFor(
      async () =>
        expect(await statusesOf(postId)).toEqual(["UNCLEAR", "WAITING"]),
      { timeout: 90_000, interval: 500 },
    );
    // Nothing goes out again by itself.
    await sleep(20_000);
    expect(arrivedOf(text)).toHaveLength(1);
    const { deliveries } = await api<{
      deliveries: { at: string; canRetry: boolean; triedAt: string }[];
    }>(
      `query ($p: OID!) { mastheadDeliveries(postId: $p) { deliveries { at canRetry triedAt account error } } }`,
      { p: postId },
    );
    expect(deliveries[0]).toMatchObject({
      canRetry: true,
      account: `127.0.0.1:${PORT + 2}`,
      error: expect.stringMatching(/It was tried on .*, as 127/) as string,
    });
    // Ada has looked there, and it isn't.
    await api(
      `mutation ($p: OID!, $c: OID!, $s: DateTime!) {
        mastheadRetryDelivery(postId: $p, channelId: $c, seenAt: $s) ${CHANGE}
      }`,
      { p: postId, c: hook, s: deliveries[0].at },
    );
    await isOut(postId);
    const [first, second, teaser, ...more] = arrivedOf(text);
    expect(more).toEqual([]);
    expect(second.deliveryId).toBe(first.deliveryId);
    repeated.add(first.deliveryId);
    const [{ url }] = (await stateOf(postId)).deliveries;
    expect(teaser.text).toBe(`${text}: ${url}`);
  });

  it("that is approved after its slot is missed", async () => {
    const { postId, text } = await newPost(1, false);
    await sleep(1500);
    await approve(postId).catch(() => {});
    await vi.waitFor(
      async () =>
        expect(await stateOf(postId)).toMatchObject({
          missedReason: "NOT_APPROVED",
          schedule: null,
        }),
      { timeout: 60_000, interval: 500 },
    );
    expect(arrivedOf(text)).toEqual([]);
  });

  const deliveriesOf = async (postId: string) => {
    const { deliveries } = await api<{
      deliveries: { status: string; at: string; error: string | null }[];
    }>(
      `query ($p: OID!) { mastheadDeliveries(postId: $p) { deliveries { status at error canConfirm } } }`,
      { p: postId },
    );
    return deliveries;
  };
  const decide = async (
    name:
      | "mastheadRetryDelivery"
      | "mastheadConfirmDelivery"
      | "mastheadSkipDelivery",
    postId: string,
    index: number,
  ) => {
    const { at: seenAt } = (await deliveriesOf(postId))[index];
    return api(
      `mutation ($p: OID!, $c: OID!, $s: DateTime!) {
        ${name}(postId: $p, channelId: $c, seenAt: $s) ${CHANGE}
      }`,
      { p: postId, c: [hook, echo][index], s: seenAt },
    );
  };
  const becomes = (postId: string, index: number, status: string) =>
    vi.waitFor(
      async () => expect((await statusesOf(postId))[index]).toBe(status),
      { timeout: 60_000, interval: 500 },
    );

  it("isn't sent to a channel that was switched off while it waited in its line", async () => {
    receiver.hold(true);
    const first = await newPost(2);
    await vi.waitFor(() => expect(arrivedOf(first.text)).toHaveLength(1), {
      timeout: 40_000,
    });
    const second = await newPost(1);
    await becomes(second.postId, 0, "SENDING");
    await sleep(2000);
    const enable = (enabled: boolean) =>
      api(
        `mutation ($d: String!, $id: OID!, $e: Boolean!) {
          mastheadSetChannelEnabled(driveId: $d, id: $id, enabled: $e)
        }`,
        { id: hook, e: enabled },
      );
    await enable(false);
    receiver.hold(false);
    await isOut(first.postId);
    await becomes(second.postId, 0, "FAILED");
    expect((await deliveriesOf(second.postId))[0].error).toMatch(
      /switched off\. Nothing was posted/,
    );
    expect(arrivedOf(second.text)).toEqual([]);
    await enable(true);
    await decide("mastheadRetryDelivery", second.postId, 0);
    await isOut(second.postId);
    expect(arrivedOf(second.text)).toHaveLength(2);
  });

  it("isn't sent again after it was left out and approved anew, until somebody has looked", async () => {
    receiver.hold(true);
    const { postId, text } = await newPost(2);
    await vi.waitFor(() => expect(arrivedOf(text)).toHaveLength(1), 40_000);
    await restart("SIGKILL");
    receiver.hold(false);
    await becomes(postId, 0, "UNCLEAR");
    await decide("mastheadSkipDelivery", postId, 0);
    expect((await stateOf(postId)).status).toBe("DRAFT");
    const who = { by: { id: people.eli.address }, at };
    await act(people.eli, postId, actions.submit(who));
    await approve(postId);
    await api(
      `mutation ($p: OID!) { mastheadPublishNow(postId: $p) ${CHANGE} }`,
      { p: postId },
    );
    await becomes(postId, 0, "UNCLEAR");
    await sleep(20_000);
    expect(arrivedOf(text)).toHaveLength(1);
    expect((await stateOf(postId)).publishRound).toBe(2);
    expect((await deliveriesOf(postId))[0].error).toMatch(
      /^An earlier version of this post may be out here/,
    );
    await decide("mastheadRetryDelivery", postId, 0);
    await isOut(postId);
    const [first, second, , ...more] = arrivedOf(text);
    expect(more).toEqual([]);
    expect(second.deliveryId).toBe(first.deliveryId);
    repeated.add(first.deliveryId);
  });

  it("doesn't go out a second time after a restore, once people have said what is there", async () => {
    const { postId, text } = await newPost(2, true, { delayMinutes: 1 });
    const due = await newPost(60);
    await becomes(postId, 0, "SENT");
    // The backup, with a teaser that waits, and a post that has a time.
    const [data, backup] = ["data", "backup"].map((one) => join(folder, one));
    await switchboard.stop();
    cpSync(data, backup, { recursive: true });
    await start();
    await isOut(postId);
    await isOut(due.postId);
    expect(arrivedOf(text)).toHaveLength(2);
    expect(arrivedOf(due.text)).toHaveLength(2);

    await switchboard.stop();
    rmSync(data, { recursive: true });
    cpSync(backup, data, { recursive: true });
    rmSync(backup, { recursive: true });
    const off = { MASTHEAD_PUBLISHING: "off", PH_WORKFLOWS_ENABLED: "false" };
    await start(off);
    const features = await api<object>(
      "{ mastheadFeatures { publishing publishingTroubles } }",
    );
    expect(features).toEqual({
      publishing: false,
      publishingTroubles: [expect.stringMatching(/MASTHEAD_PUBLISHING/)],
    });
    // Both look as if they were still to go.
    expect(await statusesOf(postId)).toEqual(["SENT", "WAITING"]);
    expect((await stateOf(due.postId)).status).toBe("APPROVED");
    await decide("mastheadConfirmDelivery", postId, 1);
    await api(
      `mutation ($p: OID!) { mastheadUnschedule(postId: $p) ${CHANGE} }`,
      { p: due.postId },
    );
    await switchboard.stop();
    await start();
    await sleep(20_000);
    expect((await stateOf(postId)).status).toBe("PUBLISHED");
    expect(await stateOf(due.postId)).toMatchObject({
      ...{ status: "APPROVED", schedule: null, missedReason: null },
    });
    expect(arrivedOf(text)).toHaveLength(2);
    expect(arrivedOf(due.text)).toHaveLength(2);
  });

  it("has the image that people approved, whatever its server shows later", async () => {
    /** The beginning of a PNG, and something to know it by. */
    const png = (what: string) => {
      const file = Buffer.alloc(60);
      file.write("\x89PNG\r\n\x1a\n", "latin1");
      file.set([0, 0, 0, 4, 0, 0, 0, 5], 16);
      file.write(what, 30);
      return { status: 200, body: file };
    };
    const address = `https://${IMAGES}/cat.png`;
    interface Listed {
      state: string;
      reason: string | null;
    }
    const listed = (postId: string) =>
      api<Listed[]>(
        `query ($p: OID!) { mastheadOutsideImages(postId: $p) { address state reason mimeType width } }`,
        { p: postId },
        people.eli,
      );
    shows = undefined;
    const { postId } = await newPost(3600, false, {
      image: ` ![A cat](${address})`,
    });
    expect(await listed(postId)).toMatchObject([
      { address, state: "COPYING", reason: null },
    ]);
    await expect(approve(postId)).rejects.toThrow(/image-not-copied/);
    // Killed in the middle. The next one goes on.
    await switchboard.stop("SIGKILL");
    shows = png("the first cat");
    await start();
    await vi.waitFor(
      async () =>
        expect(await listed(postId)).toMatchObject([
          { state: "COPIED", reason: null, mimeType: "image/png", width: 4 },
        ]),
      { timeout: 90_000, interval: 500 },
    );
    const seen = await api<{ data: string }>(
      `query ($p: OID!, $a: String!) { mastheadOutsideImage(postId: $p, address: $a) { data } }`,
      { p: postId, a: address },
      people.eli,
    );
    expect(Buffer.from(seen.data, "base64")).toEqual(shows.body);
    await approve(postId);
    shows = png("another cat");
    await api(
      `mutation ($p: OID!) { mastheadPublishNow(postId: $p) ${CHANGE} }`,
      { p: postId },
    );
    await vi.waitFor(
      async () =>
        expect((await stateOf(postId)).publishRound, "started").toBe(1),
      { timeout: 60_000, interval: 500 },
    );
    const sealed = await switchboard.order<{
      markdown: string;
      images: string[];
    }>("sealed", { postId, channelId: "blog" });
    expect(sealed.markdown).not.toContain(IMAGES);
    expect(sealed.images).toEqual([seen.data]);
  });

  // ── with the clock ahead: these come last ─────────────────────────────────

  /** Its main place is out before the outage, and its teaser due in it. */
  let halfOut: { postId: string; text: string };

  it("goes out after an outage of ten minutes, and not after three hours", async () => {
    halfOut = await newPost(2, true, { delayMinutes: 30 });
    await becomes(halfOut.postId, 0, "SENT");
    const due = await newPost(5);
    const later = await newPost(20 * 60);
    await switchboard.stop("SIGKILL");
    await start({ MASTHEAD_TEST_MINUTES_AHEAD: "10" });
    await isOut(due.postId);
    expect(arrivedOf(due.text)).toHaveLength(2);
    expect((await stateOf(later.postId)).status).toBe("APPROVED");
    await switchboard.stop("SIGKILL");
    await start({ MASTHEAD_TEST_MINUTES_AHEAD: "180" });
    await vi.waitFor(
      async () =>
        expect(await stateOf(later.postId)).toMatchObject({
          missedReason: "TOO_LATE",
          schedule: null,
        }),
      { timeout: 60_000, interval: 500 },
    );
    expect(arrivedOf(later.text)).toEqual([]);
  });

  it("isn't sent hours late by itself, but is if a person wants it", async () => {
    // It is still three hours later.
    const { postId, text } = halfOut;
    await becomes(postId, 1, "FAILED");
    const [, teaser] = await deliveriesOf(postId);
    expect(teaser.error).toMatch(/^This was due on .*It wasn't sent, because/);
    expect(arrivedOf(text)).toHaveLength(1);
    await decide("mastheadRetryDelivery", postId, 1);
    await isOut(postId);
    // The piece has the same clock, and takes the seal.
    expect(arrivedOf(text)).toHaveLength(2);
  });
});

describe("in all of this", () => {
  it("the engine asked nobody outside but the public catalogue, in vain", () => {
    const refused = readFileSync(join(folder, "outside.log"), "utf8");
    // For its list of pieces, at each start. A new name here is a new leak.
    expect([...new Set(refused.trim().split("\n"))]).toEqual([
      "cloud.activepieces.com",
    ]);
  });

  it("no post went out twice by itself", () => {
    const times = Map.groupBy(receiver.received, (one) => one.deliveryId);
    const often = [...times].filter(([, all]) => all.length > 1);
    // Only those that were sent with `repeat`, which this piece can't look up.
    expect(often.map(([id]) => id).sort()).toEqual([...repeated].sort());
  });
});

describe("the channel's secrets", () => {
  it("are in no file: no log, no answer, no database", async () => {
    await switchboard.stop();
    const files = readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .filter((file) => !file.startsWith(copy));
    expect(files.length).toBeGreaterThan(20);
    const found = files.filter((file) => {
      const content = readFileSync(file);
      return [PATH, SIGNING_SECRET].some((secret) => content.includes(secret));
    });
    expect(found).toEqual([]);
  });
});
