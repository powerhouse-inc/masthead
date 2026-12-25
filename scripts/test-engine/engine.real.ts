/**
 * The engine bridge on a real Switchboard, with permissions on and sign-ins that
 * are checked. Run it after every update of Powerhouse: Masthead starts runs
 * with resolvers that aren't documented.
 *
 *     pnpm test:engine
 *
 * It works in a copy of the project, on three ports from MASTHEAD_TEST_PORT on
 * (20500), and in MASTHEAD_TEST_FOLDER, or a temporary folder that is deleted
 * when all went well. Nothing outside this computer is contacted.
 */
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SendResult } from "../../subgraphs/masthead-api/engine/results.js";
import { startReceiver } from "./receiver.js";
import { startRenown, type Person } from "./renown.js";
import {
  makeCopy,
  sleep,
  startSwitchboard,
  type Switchboard,
} from "./switchboard.js";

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
let copy: string;
let switchboard: Switchboard;
/** The publication's admin, a member, a stranger, and who runs the Switchboard. */
let people: Record<"ada" | "eli" | "sam" | "root", Person>;
let driveId: string;
let channelId: string;

const start = async () => {
  switchboard = await startSwitchboard({
    copy,
    folder,
    port: PORT,
    env: {
      RENOWN_URL: renown.url,
      AUTH_ENABLED: "true",
      DOCUMENT_PERMISSIONS_ENABLED: "true",
      ADMINS: people.root.address,
      MASTHEAD_FOUNDERS: people.ada.address,
    },
  });
};

beforeAll(async () => {
  mkdirSync(folder, { recursive: true });
  renown = await startRenown(PORT + 1);
  receiver = await startReceiver(PORT + 2, PATH, SIGNING_SECRET);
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
  await renown.stop();
  if (isWell && !given) rmSync(folder, { recursive: true });
  else console.log(`What it wrote is in ${folder}`);
});

/** Calls Masthead's API as Ada, and returns the field's value. */
async function api<T>(query: string, variables: object = {}): Promise<T> {
  const { data, errors } = await switchboard.gql<Record<string, T>>(
    "masthead-api",
    query,
    { d: driveId, c: channelId, ...variables },
    people.ada,
  );
  if (!data) throw new Error(JSON.stringify(errors));
  return Object.values(data)[0];
}

let ids = 0;
const newId = () => `delivery-${String(++ids).padStart(6, "0")}`;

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

const arrived = (deliveryId: string) =>
  vi.waitFor(() => expect(receiver.count(deliveryId)).toBe(1), 20_000);

const restart = async (signal: "SIGTERM" | "SIGKILL") => {
  await switchboard.stop(signal);
  await start();
};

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
    channelId = await api<string>(
      `mutation ($d: String!) { mastheadAddChannel(driveId: $d, moduleId: "webhook", name: "Hook") }`,
    );
    const fields = [
      { name: "address", value: receiver.address },
      { name: "secret", value: SIGNING_SECRET },
    ];
    const connection = await api(
      `mutation ($d: String!, $c: OID!, $fields: [MastheadFieldInput!]!) {
        mastheadConnect(driveId: $d, channelId: $c, fields: $fields) { state account problem }
      }`,
      { fields },
    );
    expect(connection).toEqual({
      state: "CONNECTED",
      account: `127.0.0.1:${PORT + 2}`,
      problem: null,
    });
  });

  it("gets a post from a timer, signed and unchanged, and gives its link", async () => {
    const deliveryId = newId();
    expect(await send(deliveryId)).toEqual({
      kind: "sent",
      url: "https://blog.example/posts/1",
    });
    expect(receiver.received).toEqual([
      { deliveryId, text: POST.text, isSigned: true },
    ]);
    expect(await outcome(deliveryId)).toMatchObject({ kind: "sent" });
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
    const { workflowId, connectionId } = await switchboard.order<{
      workflowId: string;
      connectionId: string;
    }>("ids", { channelId });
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

  it("can't post through our channel with a workflow of their own", async () => {
    const { connectionId } = await switchboard.order<{ connectionId: string }>(
      "ids",
      { channelId },
    );
    const before = receiver.received.length;
    const make = async (type: string) => {
      const { data } = await switchboard.gql<{
        createEmptyDocument: { id: string };
      }>(
        "r",
        `mutation ($t: String!) { createEmptyDocument(documentType: $t) { id } }`,
        { t: type },
        people.sam,
      );
      return data!.createEmptyDocument.id;
    };
    const exec = (id: string, actions: object[]) =>
      switchboard.gql(
        "r",
        `mutation ($id: String!, $a: [ActionInput!]!) { execute(documentIdOrSlug: $id, actions: $a) { id } }`,
        {
          id,
          a: actions.map((input) => ({
            id: crypto.randomUUID(),
            scope: "global",
            timestampUtcMs: new Date().toISOString(),
            ...input,
          })),
        },
        people.sam,
      );
    const workflow = await make("powerhouse/workflow");
    await exec(workflow, [
      { type: "SET_WORKFLOW_NAME", input: { name: "Theirs" } },
      {
        type: "SET_TRIGGER",
        input: {
          id: "t",
          config: {},
          pieceName: "@powerhousedao/piece-core",
          pieceVersion: "0.0.0",
          triggerName: "manual",
        },
      },
      {
        type: "ADD_STEP",
        input: {
          id: "s",
          key: "s",
          name: "S",
          pieceName: "@froid1911/piece-masthead-webhook",
          pieceVersion: "1.0.1",
          actionName: "publish",
          connectionId,
          config: {
            role: "POST",
            text: "Never approved",
            deliveryId: "theirs-1",
            tags: [],
            media: [],
          },
        },
      },
      {
        type: "ADD_EDGE",
        input: { id: "e", from: "t", to: "s", port: "next" },
      },
    ]);
    await exec(workflow, [
      {
        type: "PUBLISH_WORKFLOW",
        input: { publishedAt: new Date().toISOString() },
      },
    ]);
    await exec(workflow, [
      { type: "SET_WORKFLOW_STATUS", input: { status: "ENABLED" } },
    ]);
    const { data } = await switchboard.gql<{
      workflowRuntime: {
        fire: { steps: { status: string; errorName: string | null }[] };
      };
    }>(
      "workflow-runtime",
      `mutation ($w: String!) { workflowRuntime { fire(workflowId: $w, payload: {}) { steps { status errorName } } } }`,
      { w: workflow },
      people.sam,
    );
    // Their own piece runs (the connection is bound by its name), but the seal
    // they can't make refuses the post: the step never succeeds, and nothing
    // reaches the receiver.
    const steps = data?.workflowRuntime.fire.steps ?? [];
    const step = steps.at(0);
    console.log(
      `A stranger's own workflow: step ${step?.status}, ${step?.errorName ?? "no error"}`,
    );
    expect(step?.status).not.toBe("SUCCEEDED");
    expect(receiver.received).toHaveLength(before);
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

      const result = await outcome(going);
      expect(result).toMatchObject({ kind: "unclear" });
      expect(await send(going)).toEqual(result);
      expect(receiver.count(going)).toBe(1);

      // The other one waited for its turn, so it never began.
      expect(await outcome(waiting)).toMatchObject({ kind: "not-sent" });
      expect(receiver.count(waiting)).toBe(0);
      expect(await send(waiting)).toMatchObject({ kind: "sent" });
      expect(receiver.count(waiting)).toBe(1);
    },
  );

  it("at any moment, the outcome is never better than the truth", async () => {
    for (const ms of [110, 130, 150, 180]) {
      const deliveryId = newId();
      sendIntoNothing(deliveryId);
      await sleep(ms);
      await restart("SIGKILL");
      const { kind } = await outcome(deliveryId);
      const count = receiver.count(deliveryId);
      console.log(`Killed after ${ms} ms: ${count} requests, ${kind}`);
      expect(count).toBeLessThanOrEqual(1);
      if (count === 1) expect(kind).toMatch(/^(?:sent|unclear)$/);
      if (kind === "sent") expect(count).toBe(1);
      expect(kind).not.toBe("running");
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
    makeCopy(folder, "1.0.1");
    await start();
    await vi.waitFor(async () => {
      const pins = await switchboard.order("pins");
      expect(pins).toEqual([{ channelId, version: "1.0.1" }]);
    }, 20_000);
    const deliveryId = newId();
    expect(await send(deliveryId)).toMatchObject({ kind: "sent" });
    expect(receiver.count(deliveryId)).toBe(1);
  });
});

describe("the end of a connection", () => {
  it("leaves nothing to send with", async () => {
    await api(
      `mutation ($d: String!, $c: OID!) { mastheadDisconnect(driveId: $d, channelId: $c) }`,
    );
    expect(await switchboard.order("ids", { channelId })).toEqual({});
    const deliveryId = newId();
    expect(await send(deliveryId)).toMatchObject({ kind: "not-sent" });
    expect(receiver.count(deliveryId)).toBe(0);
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
