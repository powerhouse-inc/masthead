import type { DocumentOf, PHDocument } from "document-model";
import { GraphQLError } from "graphql";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import { createDocument, unmark } from "../permissions/create.js";
import {
  findPublication,
  groupsIn,
  type DriveId,
} from "../permissions/find.js";
import { publicationLock } from "../access.js";
import { withLock } from "../locks.js";
import { postPolicy } from "../permissions/policy.js";
import { switchboard } from "../permissions/switchboard.js";
import { hasPost } from "../room/news.js";
import { start } from "../start.js";
import {
  breakNextWrite,
  createNewsroom,
  PEOPLE,
  refusal,
  type TestApi,
} from "../testing.js";
import { needsReconnect, prepareChannels } from "./connections.js";
import { createEngine } from "./engine.js";
import { sealKeys, sealKeysInMemory, setSealKeys } from "./seal-store.js";
import { EngineDouble } from "./testing.js";

const { admin, editor, author, reader, stranger } = PEOPLE;
const FIELDS = [
  { name: "address", value: "https://hooks.example/T0K3N" },
  { name: "secret", value: "correct horse battery staple" },
];

let api: TestApi;
let double: EngineDouble;
let driveId: string;

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  setSealKeys(sealKeysInMemory());
  double = new EngineDouble();
  ({ api, driveId } = await createNewsroom({
    graphqlManager: double.graphqlManager,
  }));
});
afterEach(() => vi.restoreAllMocks());

const run = <T = unknown>(name: string, args: object = {}, person?: string) =>
  api.run<T>(name, { driveId, ...args }, person ?? admin);

const addChannel = (moduleId = "webhook", more: object = {}) =>
  run<string>("mastheadAddChannel", { moduleId, name: "Theirs", ...more });

const channel = (id: string) =>
  api.publication(driveId).channels.find((one) => one.id === id);

const connect = (channelId: string, fields: object[] = FIELDS) =>
  run<object>("mastheadConnect", { channelId, fields });

/** A post that goes to the channel, and its state. */
async function postTo(channelId: string, status: "SENDING", isOurs = true) {
  const publication = await findPublication(driveId as DriveId);
  if (!publication) throw new Error("There is no publication");
  const at = new Date().toISOString();
  const { state } = Post.reducer(
    Post.utils.createDocument(),
    Post.actions.setUp({
      publicationId: publication.header.id,
      driveId,
      title: "Hello",
      status: "DRAFT",
      by: { id: admin },
      at,
    }),
  );
  const delivery = {
    ...{ channelId, status, url: null, error: null, attempts: 1, at },
    ...{ approved: true, contributors: [], reviews: [] },
  };
  const { key } = switchboard().host;
  const id = await createDocument({
    type: Post.documentModel.global.id,
    listed: false,
    policy: postPolicy(key, groupsIn(publication)),
    global: { ...state.global, deliveries: [delivery] },
    driveId,
  });
  if (!isOurs) await unmark(id);
  hasPost(driveId, id);
  const post = api
    .documents(Post.documentModel.global.id, driveId)
    .find(({ header }) => header.id === id) as DocumentOf<typeof Post>;
  return post.state.global;
}

const NOTHING = {
  account: null,
  readers: null,
  countedAt: null,
  problem: null,
  signIn: false,
  needsKeys: false,
};

describe("mastheadConnect", () => {
  it("connects a channel, tries it, and says whose account it is", async () => {
    const channelId = await addChannel();
    expect(await connect(channelId)).toEqual({
      ...NOTHING,
      state: "CONNECTED",
      account: "@ada",
    });
    expect(channel(channelId)).toMatchObject({
      connectionState: "CONNECTED",
      accountLabel: "@ada",
    });
  });

  it("tells how many get a newsletter, and when that was", async () => {
    const channelId = await addChannel("buttondown");
    const label = "Tide letter (tide) · 1,284 readers";
    double.account = () => Promise.resolve({ ok: true, label });
    const before = Date.now();
    const answer = await connect(channelId, [{ name: "apiKey", value: "k" }]);
    expect(answer).toMatchObject({
      state: "CONNECTED",
      account: "Tide letter (tide)",
      readers: 1284,
    });
    const { countedAt } = answer as { countedAt: string };
    expect(Date.parse(countedAt)).toBeGreaterThanOrEqual(before);
    // The number would grow old there.
    expect(channel(channelId)?.accountLabel).toBe("Tide letter (tide)");
  });

  it("never looks connected if the check fails, and gives no number", async () => {
    const channelId = await addChannel("buttondown");
    const fields = [{ name: "apiKey", value: "k" }];
    const label = "Tide letter (tide) · 1,284 readers";
    double.account = () => Promise.resolve({ ok: true, label });
    await connect(channelId, fields);
    double.account = () =>
      Promise.resolve({ ok: false, detail: "Buttondown refused this." });
    expect(await connect(channelId, fields)).toEqual({
      ...NOTHING,
      state: "NEEDS_RECONNECT",
      problem: "Buttondown refused this.",
    });
    // The new sign-in may be for another account.
    expect(channel(channelId)).toMatchObject({
      connectionState: "NEEDS_RECONNECT",
      accountLabel: null,
    });
  });

  it("waits for the person where there is a sign-in page", async () => {
    const channelId = await addChannel("x");
    const app = [
      { name: "client_id", value: "app" },
      { name: "client_secret", value: "s" },
    ];
    const waiting = { ...NOTHING, state: "NEEDS_RECONNECT", signIn: true };
    expect(await connect(channelId, app)).toEqual(waiting);
    const url = await run("mastheadStartSignIn", { channelId });
    expect(url).toMatch(/^https:\/\/sign-in\.example/);
    expect(channel(channelId)?.connectionState).toBe("NEEDS_RECONNECT");
    // The app asks once the person is back.
    expect(await run("mastheadCheckChannel", { channelId })).toMatchObject({
      state: "CONNECTED",
      account: "@ada",
    });
  });

  it("leaves a channel as it is if the form is refused", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    await expect(connect(channelId, [])).rejects.toMatchObject(
      refusal("FIELD_MISSING", /Address/),
    );
    expect(channel(channelId)?.connectionState).toBe("CONNECTED");
  });

  it("doesn't look connected after it broke off", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    double.before = (mutation) => {
      if (mutation === "createSecret") throw new Error("the database is gone");
    };
    await expect(connect(channelId)).rejects.toMatchObject(
      refusal("INTERNAL_SERVER_ERROR", /Try again/),
    );
    expect(channel(channelId)?.connectionState).toBe("NEEDS_RECONNECT");
  });

  it("nor after the engine has refused something in its own way", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    double.before = (mutation) => {
      if (mutation === "createSecret") throw new GraphQLError("Not here yet");
    };
    await expect(connect(channelId)).rejects.toMatchObject(
      refusal("INTERNAL_SERVER_ERROR", /Try again/),
    );
    expect(channel(channelId)?.connectionState).toBe("NEEDS_RECONNECT");
  });

  it("is refused with the reason without workflows", async () => {
    const channelId = await addChannel();
    double.isOn = false;
    for (const name of ["mastheadCheckChannel", "mastheadDisconnect"]) {
      await expect(run(name, { channelId })).rejects.toMatchObject(
        refusal("WORKFLOWS_OFF", /Workflows aren't running here/),
      );
    }
    await expect(connect(channelId)).rejects.toMatchObject(
      refusal("WORKFLOWS_OFF", /Workflows aren't running here/),
    );
  });

  it("isn't for a hand-off, the blog or a channel that is gone", async () => {
    const address = "https://daily.substack.com";
    const handOff = await addChannel("substack", { address });
    for (const channelId of [handOff, "blog"]) {
      for (const [name, args] of [
        ["mastheadConnect", { fields: FIELDS }],
        ["mastheadDisconnect", {}],
      ] as const) {
        await expect(run(name, { channelId, ...args })).rejects.toMatchObject(
          refusal("NO_CONNECTION_NEEDED", /no connection/),
        );
      }
    }
    expect(channel(handOff)?.connectionState).toBe("CONNECTED");
    await expect(connect("gone")).rejects.toMatchObject(
      refusal("CHANNEL_NOT_FOUND", /Reload/),
    );
  });
});

describe("all of it", () => {
  const calls = (channelId: string): [string, object][] => [
    ["mastheadConnect", { channelId, fields: FIELDS }],
    ["mastheadStartSignIn", { channelId }],
    ["mastheadCheckChannel", { channelId }],
    ["mastheadDisconnect", { channelId }],
  ];

  it.each([
    [editor, "FORBIDDEN"],
    [author, "FORBIDDEN"],
    [reader, "NOT_A_MEMBER"],
    [stranger, "FORBIDDEN"],
  ])("is for admins, not for %s", async (person, code) => {
    const channelId = await addChannel();
    const before = api.snapshot();
    for (const [name, args] of calls(channelId)) {
      await expect(run(name, args, person)).rejects.toMatchObject({
        extensions: { code },
      });
    }
    expect(api.snapshot()).toEqual(before);
    expect(double.secrets.size).toBe(0);
  });

  it("works only on channels of the own publication", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    const theirs = await api.create(stranger);
    for (const [name, args] of calls(channelId)) {
      await expect(
        run(name, { ...args, driveId: theirs.driveId }, stranger),
      ).rejects.toMatchObject(refusal("CHANNEL_NOT_FOUND", /Reload/));
    }
    expect(double.secrets.size).toBe(3);
  });

  it("puts no secret into an answer, a document or the log", async () => {
    const channelId = await addChannel();
    const answers: unknown[] = [];
    for (const [name, args] of calls(channelId)) {
      answers.push(
        await run(name, args).catch((error: Error) => [
          error.message,
          Object.entries(error),
        ]),
      );
    }
    const log = vi.mocked(console.error).mock.calls;
    const all = JSON.stringify([answers, api.snapshot(), log]);
    expect(all).not.toMatch(/T0K3N|battery/);
  });
});

describe("mastheadCheckChannel", () => {
  it("keeps the name of an account whose sign-in has ended", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    double.account = () => Promise.resolve({ ok: false, detail: "Renew it." });
    expect(await run("mastheadCheckChannel", { channelId })).toEqual({
      ...NOTHING,
      state: "NEEDS_RECONNECT",
      problem: "Renew it.",
    });
    expect(channel(channelId)).toMatchObject({
      connectionState: "NEEDS_RECONNECT",
      accountLabel: "@ada",
    });
  });

  it("doesn't call a channel connected that can't send any more", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    // Such as after a database was restored.
    await sealKeys().remove(channelId);
    expect(await run("mastheadCheckChannel", { channelId })).toEqual({
      ...NOTHING,
      state: "NEEDS_RECONNECT",
      problem: expect.stringMatching(/Connect the channel again/) as string,
      needsKeys: true,
    });
    expect(channel(channelId)?.connectionState).toBe("NEEDS_RECONNECT");
  });

  it("writes nothing if nothing has changed", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    const { publicationId } = await run<{ publicationId: string }>(
      "mastheadMe",
    );
    const written: string[] = [];
    api.beforeEveryWrite((id) => written.push(id));
    await run("mastheadCheckChannel", { channelId });
    expect(written).not.toContain(publicationId);
  });
});

describe("mastheadDisconnect", () => {
  it("leaves nothing behind", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    expect(await run("mastheadDisconnect", { channelId })).toBe(true);
    expect(channel(channelId)).toMatchObject({
      connectionState: "DISCONNECTED",
      accountLabel: null,
    });
    expect(double.secrets.size).toBe(0);
    expect(api.documents("powerhouse/connection")).toEqual([]);
  });

  it("is refused while a post of this channel is going out", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    const sending = await postTo(channelId, "SENDING");
    const call = () => run("mastheadDisconnect", { channelId });
    await expect(call()).rejects.toMatchObject(refusal("SENDING", /its way/));
    expect(channel(channelId)?.connectionState).toBe("CONNECTED");
    expect(double.secrets.size).toBe(3);

    sending.deliveries[0].status = "UNCLEAR";
    expect(await call()).toBe(true);
  });

  it("is refused while it can't be told whether one is", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    const sending = await postTo(channelId, "SENDING");
    const [post] = api.documents("masthead/post");
    const { read } = switchboard().client;
    const getMany = read.getMany.bind(read);
    const gap = vi.spyOn(read, "getMany").mockImplementation((ids, ...rest) =>
      getMany(
        ids.filter((id) => id !== post.header.id),
        ...rest,
      ),
    );
    const call = () => run("mastheadDisconnect", { channelId });
    await expect(call()).rejects.toMatchObject(
      refusal("NOT_NOW", /Try again in a minute/),
    );
    expect(double.secrets.size).toBe(3);
    gap.mockRestore();
    sending.deliveries[0].status = "UNCLEAR";
    // One that is certainly gone holds up nobody.
    await (
      await switchboard().client.write.deleteDocument(post.header.id)
    ).readable;
    expect(await call()).toBe(true);
  });

  it.each(["powerhouse/workflow", "powerhouse/connection"])(
    "changes nothing while the channel's %s can't be found",
    async (type) => {
      const channelId = await addChannel();
      await connect(channelId);
      const [{ header }] = api.documents(type);
      const before = JSON.stringify([...double.secrets]);
      const sealKey = await sealKeys().get(channelId);
      const { read } = switchboard().client;
      const getMany = read.getMany.bind(read);
      const gap = vi.spyOn(read, "getMany").mockImplementation((ids, ...rest) =>
        getMany(
          ids.filter((id) => id !== header.id),
          ...rest,
        ),
      );
      // Without the workflow, nobody can tell whether something is going out.
      const later = refusal("NOT_NOW", /nothing was changed/);
      await expect(
        run("mastheadDisconnect", { channelId }),
      ).rejects.toMatchObject(later);
      await expect(connect(channelId)).rejects.toMatchObject(later);
      gap.mockRestore();
      expect(api.documents("powerhouse/connection")).toHaveLength(1);
      expect(api.documents("powerhouse/workflow")).toHaveLength(1);
      expect(JSON.stringify([...double.secrets])).toBe(before);
      await expect(sealKeys().get(channelId)).resolves.toBe(sealKey);
      expect(channel(channelId)?.connectionState).toBe("CONNECTED");
      expect(await run("mastheadDisconnect", { channelId })).toBe(true);
      expect(double.secrets.size).toBe(0);
    },
  );

  it("isn't held up by a post that somebody else has made", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    await postTo(channelId, "SENDING", false);
    expect(await run("mastheadDisconnect", { channelId })).toBe(true);
  });

  it("doesn't look connected after it broke off, and can be repeated", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    const call = () => run("mastheadDisconnect", { channelId });
    const failed = refusal("INTERNAL_SERVER_ERROR", /Try again/);
    breakNextWrite(api);
    await expect(call()).rejects.toMatchObject(failed);
    // Nothing has changed yet, so it still is.
    expect(channel(channelId)?.connectionState).toBe("CONNECTED");
    expect(double.secrets.size).toBe(3);
    api.beforeNextWrite(() => breakNextWrite(api));
    await expect(call()).rejects.toMatchObject(failed);
    expect(channel(channelId)?.connectionState).toBe("NEEDS_RECONNECT");
    await run("mastheadDisconnect", { channelId });
    expect(channel(channelId)?.connectionState).toBe("DISCONNECTED");
  });

  /** Holds the publication for so long that others give up. */
  async function whileBusy(task: () => Promise<unknown>): Promise<unknown> {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let release = () => {};
    const held = withLock(
      publicationLock(driveId as DriveId),
      () => new Promise<void>((go) => (release = go)),
    );
    let isOver = false;
    const call = task()
      .catch((error: unknown) => error)
      .finally(() => (isOver = true));
    for (let n = 0; !isOver && n < 500; n++) {
      await vi.advanceTimersByTimeAsync(1000);
      await new Promise((go) => setImmediate(go));
    }
    vi.useRealTimers();
    release();
    await held;
    return call;
  }

  it("has changed nothing if it says so, because the publication is busy", async () => {
    for (const [name, key] of [
      ["mastheadDisconnect", "channelId"],
      ["mastheadRemoveChannel", "id"],
    ]) {
      const channelId = await addChannel();
      await connect(channelId);
      const before = double.secrets.size;
      const busy = await whileBusy(() => run(name, { [key]: channelId }));
      expect(busy).toMatchObject(refusal("BUSY", /nothing was changed/));
      expect(double.secrets.size).toBe(before);
      expect(channel(channelId)?.connectionState).toBe("CONNECTED");
      expect(await run(name, { [key]: channelId })).toBe(true);
    }
  });

  it("looks as before if the engine refuses it", async () => {
    const channelId = await addChannel();
    const { workflows } =
      (await connect(channelId),
      {
        workflows: api.documents("powerhouse/workflow"),
      });
    // A post that only the engine knows of.
    double.begin(workflows[0].header.id, { deliveryId: "other" }, "PENDING");
    await expect(
      run("mastheadDisconnect", { channelId }),
    ).rejects.toMatchObject(refusal("SENDING", /its way/));
    expect(channel(channelId)).toMatchObject({
      connectionState: "CONNECTED",
      accountLabel: "@ada",
    });
  });
});

/** Every document that the engine works with, and every secret. */
const leftOver = () => ({
  secrets: double.secrets.size,
  connections: api.documents("powerhouse/connection").length,
  workflows: api.documents("powerhouse/workflow").length,
});
const NOTHING_LEFT = { secrets: 0, connections: 0, workflows: 0 };
const ONE_LEFT = { secrets: 3, connections: 1, workflows: 1 };

const host = () => ({ graphqlManager: double.graphqlManager });
const POST = {
  ...{ role: "POST" as const, title: "", text: "Hello", html: "" },
  ...{ markdown: "", excerpt: "", tags: [], media: [] },
};

describe("removing a channel", () => {
  const remove = (id: string, person?: string) =>
    run("mastheadRemoveChannel", { id }, person);

  it("disconnects it first, so nothing can be sent there any more", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    expect(leftOver()).toEqual(ONE_LEFT);
    expect(await remove(channelId)).toBe(true);
    expect(channel(channelId)).toBeUndefined();
    expect(leftOver()).toEqual(NOTHING_LEFT);
    const sent = await createEngine(host()).send(
      channelId,
      "delivery-000001",
      POST,
    );
    expect(sent.kind).toBe("not-sent");
    expect(double.sent).toEqual([]);
  });

  it("is refused while a post is going out there", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    const sending = await postTo(channelId, "SENDING");
    await expect(remove(channelId)).rejects.toMatchObject(
      refusal("SENDING", /its way/),
    );
    expect(channel(channelId)?.connectionState).toBe("CONNECTED");
    expect(leftOver()).toEqual(ONE_LEFT);

    sending.deliveries[0].status = "UNCLEAR";
    expect(await remove(channelId)).toBe(true);
    expect(leftOver()).toEqual(NOTHING_LEFT);
  });

  it("leaves a channel that says so if it broke off, and can be repeated", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    api.beforeNextWrite(() => breakNextWrite(api));
    await expect(remove(channelId)).rejects.toMatchObject(
      refusal("INTERNAL_SERVER_ERROR", /Try again/),
    );
    expect(channel(channelId)?.connectionState).toBe("NEEDS_RECONNECT");
    expect(await remove(channelId)).toBe(true);
    expect(leftOver()).toEqual(NOTHING_LEFT);
  });

  it("needs the workflows only for a channel that is connected", async () => {
    const [never, connected] = [await addChannel(), await addChannel()];
    await connect(connected);
    double.isOn = false;
    expect(await remove(never)).toBe(true);
    // Its secrets couldn't be deleted now, and nobody would find them again.
    await expect(remove(connected)).rejects.toMatchObject(
      refusal("WORKFLOWS_OFF", /Workflows aren't running here/),
    );
    expect(channel(connected)).toBeDefined();
    expect(leftOver()).toEqual(ONE_LEFT);
  });

  it("also deletes what can't be used any more", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    // An admin of the Switchboard has linked it somewhere else.
    const drive = api.addDrive({ owner: stranger });
    const [{ header }] = api.documents("powerhouse/workflow");
    api.linkLate(drive, header.id);
    expect(await remove(channelId)).toBe(true);
    expect(leftOver()).toEqual(NOTHING_LEFT);
  });

  it("touches no connection of another publication, and is for admins", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    const theirs = await api.create(stranger);
    await expect(
      run(
        "mastheadRemoveChannel",
        { id: channelId, driveId: theirs.driveId },
        stranger,
      ),
    ).rejects.toMatchObject(refusal("CHANNEL_NOT_FOUND", /Reload/));
    await expect(remove(channelId, editor)).rejects.toMatchObject({
      extensions: { code: "FORBIDDEN" },
    });
    expect(leftOver()).toEqual(ONE_LEFT);
    expect(channel(channelId)?.connectionState).toBe("CONNECTED");
  });

  it("leaves no connection that somebody makes at the same moment", async () => {
    const channelId = await addChannel();
    const [removed, connected] = await Promise.allSettled([
      remove(channelId),
      connect(channelId),
    ]);
    expect(removed.status).toBe("fulfilled");
    expect(connected).toMatchObject({
      status: "rejected",
      reason: refusal("CHANNEL_NOT_FOUND", /Reload/),
    });
    expect(leftOver()).toEqual(NOTHING_LEFT);
  });
});

describe("a connection whose channel is gone", () => {
  /** Removes it past the API, as an earlier version of Masthead did. */
  async function lose(channelId: string) {
    const me = await run<{ publicationId: string }>("mastheadMe");
    await api.write(
      me.publicationId,
      Publication.actions.removeChannel({ id: channelId }),
    );
    expect(channel(channelId)).toBeUndefined();
  }

  it("can still be taken down by an admin", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    await lose(channelId);
    const disconnect = () => run("mastheadDisconnect", { channelId });
    await expect(
      run("mastheadDisconnect", { channelId }, editor),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(await disconnect()).toBe(true);
    expect(leftOver()).toEqual(NOTHING_LEFT);
    await expect(disconnect()).rejects.toMatchObject(
      refusal("CHANNEL_NOT_FOUND", /Reload/),
    );
  });

  it("isn't for an admin of another publication", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    await lose(channelId);
    const { driveId: theirs } = await api.create(stranger);
    await expect(
      run("mastheadDisconnect", { channelId, driveId: theirs }, stranger),
    ).rejects.toMatchObject(refusal("CHANNEL_NOT_FOUND", /Reload/));
    expect(leftOver()).toEqual(ONE_LEFT);
  });

  it("is taken down at the start, and no other", async () => {
    const [stays, goes] = [await addChannel(), await addChannel()];
    await connect(stays);
    await connect(goes);
    await lose(goes);
    await prepareChannels(host());
    expect(leftOver()).toEqual(ONE_LEFT);
    expect(await run("mastheadCheckChannel", { channelId: stays })).toEqual({
      ...NOTHING,
      state: "CONNECTED",
      account: "@ada",
    });
  });

  it("is taken down at the start if its whole publication was deleted", async () => {
    await connect(await addChannel());
    const { driveId: other } = await api.create(stranger);
    const theirs = { driveId: other, moduleId: "webhook", name: "Theirs" };
    const channelId = await api.run<string>(
      "mastheadAddChannel",
      theirs,
      stranger,
    );
    await api.run(
      "mastheadConnect",
      { driveId: other, channelId, fields: FIELDS },
      stranger,
    );
    expect(leftOver()).toEqual({ secrets: 6, connections: 2, workflows: 2 });
    const { write } = switchboard().client;
    await (
      await write.deleteDocument(driveId)
    ).readable;
    // The start deletes the publication, and then its connections go.
    await start();
    await prepareChannels(host());
    expect(leftOver()).toEqual(ONE_LEFT);
    expect(
      await api.run(
        "mastheadCheckChannel",
        { driveId: other, channelId },
        stranger,
      ),
    ).toMatchObject({ state: "CONNECTED" });
  });

  it("stays if the start sees its publication as it was before", async () => {
    const { read } = switchboard().client;
    const id = api.documents("masthead/publication")[0].header.id;
    const [old] = await read.getMany([id]);
    const channelId = await addChannel();
    await connect(channelId);
    const getMany = read.getMany.bind(read);
    const late = vi
      .spyOn(read, "getMany")
      .mockImplementation(async (ids, ...rest) =>
        (await getMany(ids, ...rest)).map((one) =>
          one.header.id === id ? old : one,
        ),
      );
    await prepareChannels(host());
    late.mockRestore();
    expect(leftOver()).toEqual(ONE_LEFT);
    expect(vi.mocked(console.error).mock.calls.flat().join()).toMatch(
      /earlier state/,
    );
    expect(await run("mastheadCheckChannel", { channelId })).toMatchObject({
      state: "CONNECTED",
    });
  });

  it("is named in the log when it is taken down", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    await lose(channelId);
    await prepareChannels(host());
    expect(vi.mocked(console.error).mock.calls.flat().join()).toMatch(
      new RegExp(`${channelId}.*isn't there any more.*deleted`),
    );
  });

  it("is looked for among Masthead's own documents only", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    const { read } = switchboard().client;
    const planted: string[] = [];
    for (const type of ["masthead/post", "powerhouse/workflow"]) {
      const document = await read.newDocument(type);
      api.addDocument(api.addDrive({ owner: stranger }), document);
      planted.push(document.header.id);
    }
    const loaded: string[] = [];
    for (const name of ["find", "getMany"] as const) {
      const original = read[name].bind(read) as (
        ...args: unknown[]
      ) => Promise<PHDocument[] | { results: PHDocument[] }>;
      vi.spyOn(read, name).mockImplementation((async (...args: unknown[]) => {
        const result = await original(...args);
        const found = "results" in result ? result.results : result;
        loaded.push(...found.map(({ header }) => header.id));
        return result;
      }) as never);
    }
    await prepareChannels(host());
    await run("mastheadDisconnect", { channelId });
    expect(leftOver()).toMatchObject({ secrets: 0, connections: 0 });
    expect(loaded.length).toBeGreaterThan(0);
    for (const id of planted) expect(loaded).not.toContain(id);
  });

  it("is taken down once the engine runs, which takes a while", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    await lose(channelId);
    double.isOn = false;
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const over = vi.fn();
    void prepareChannels(host()).then(over);
    for (let n = 0; n < 20; n++) await vi.advanceTimersByTimeAsync(5000);
    expect(over).not.toHaveBeenCalled();
    expect(leftOver()).toEqual(ONE_LEFT);
    double.isOn = true;
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(5000);
      expect(over).toHaveBeenCalled();
    }, 20_000);
    vi.useRealTimers();
    expect(leftOver()).toEqual(NOTHING_LEFT);
  });

  it("stays, and the log says so, where the engine never runs", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    await lose(channelId);
    double.isOn = false;
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const over = vi.fn();
    void prepareChannels(host()).then(over);
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(5000);
      expect(over).toHaveBeenCalled();
    }, 20_000);
    vi.useRealTimers();
    expect(leftOver()).toEqual(ONE_LEFT);
    expect(vi.mocked(console.error).mock.calls.flat().join()).toMatch(
      /set PH_WORKFLOWS_ENABLED=true.*without a channel is still there: /,
    );
  });

  describe("can't be told from one in use by a look that sees too little:", () => {
    /** Changes what the Switchboard gets when it reads the publication. */
    async function publicationReadsAs(
      change: (publication: PHDocument) => PHDocument[],
      times = Infinity,
    ) {
      const { publicationId } = await run<{ publicationId: string }>(
        "mastheadMe",
      );
      const { read } = switchboard().client;
      let count = 0;
      const changed = (found: PHDocument[]) =>
        found.flatMap((one) =>
          one.header.id === publicationId && count++ < times
            ? change(structuredClone(one))
            : [one],
        );
      const [find, getMany] = [read.find.bind(read), read.getMany.bind(read)];
      vi.spyOn(read, "find").mockImplementation(async (...args) => {
        const page = await find(...args);
        return { ...page, results: changed(page.results) };
      });
      vi.spyOn(read, "getMany").mockImplementation(async (...args) =>
        changed(await getMany(...args)),
      );
    }
    const without = (channelId: string) => (one: PHDocument) => {
      const { global } = one.state as unknown as {
        global: { channels: { id: string }[] };
      };
      global.channels = global.channels.filter(({ id }) => id !== channelId);
      return [one];
    };

    it("one that doesn't find the publication", async () => {
      const [used, lost] = [await addChannel(), await addChannel()];
      await connect(used);
      await connect(lost);
      await lose(lost);
      const before = leftOver();
      await publicationReadsAs(() => []);
      await prepareChannels(host());
      expect(leftOver()).toEqual(before);
    });

    it("one that finds it without its content, or something else", async () => {
      const channelId = await addChannel();
      await connect(channelId);
      for (const change of [
        ({ state, ...one }: PHDocument) => [
          { ...one, state: { auth: state.auth } as PHDocument["state"] },
        ],
        (one: PHDocument) => [
          ...without(channelId)({
            ...one,
            header: { ...one.header, id: "with-its-id-as-its-slug" },
          }),
        ],
      ]) {
        await publicationReadsAs(change);
        await prepareChannels(host());
        vi.restoreAllMocks();
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        expect(leftOver()).toEqual(ONE_LEFT);
      }
    });

    it("one that was wrong only the first time", async () => {
      const channelId = await addChannel();
      await connect(channelId);
      await publicationReadsAs(without(channelId), 1);
      await prepareChannels(host());
      expect(leftOver()).toEqual(ONE_LEFT);
    });

    it("one that fails", async () => {
      const [used, lost] = [await addChannel(), await addChannel()];
      await connect(used);
      await connect(lost);
      const before = leftOver();
      await publicationReadsAs(() => {
        throw new Error("two documents go by this name");
      });
      await prepareChannels(host());
      expect(leftOver()).toEqual(before);
      expect(vi.mocked(console.error).mock.calls.flat().join()).toMatch(
        /couldn't be checked: two documents/,
      );
    });
  });
});

describe("whether only connecting again with keys helps", () => {
  const app = [
    { name: "client_id", value: "app" },
    { name: "client_secret", value: "s" },
  ];
  /** A channel that people sign in to on its own page. */
  const signedIn = async () => {
    const channelId = await addChannel("x");
    await connect(channelId, app);
    return channelId;
  };
  const check = (channelId: string) =>
    run("mastheadCheckChannel", { channelId });

  it("is so once Masthead has lost what it signs its posts with", async () => {
    const channelId = await signedIn();
    await sealKeys().remove(channelId);
    expect(await check(channelId)).toEqual({
      ...NOTHING,
      state: "NEEDS_RECONNECT",
      problem: expect.stringMatching(/lost its key/) as string,
      needsKeys: true,
    });
  });

  it("is so if connecting again broke off", async () => {
    const channelId = await signedIn();
    double.before = (mutation) => {
      if (mutation === "createSecret") throw new Error("the database is gone");
    };
    await expect(connect(channelId, app)).rejects.toThrow();
    double.before = () => undefined;
    expect(await check(channelId)).toMatchObject({ needsKeys: true });
  });

  it.each([
    [`No secret found for ref "secret://v1:${"0a".repeat(16)}"`],
    [`Secret "secret://v1:${"0a".repeat(16)}" has been deleted`],
    [
      "The secrets master key is not the one this database's secrets were stored with. Set PH_WORKFLOWS_SECRETS_MASTER_KEY to that key; if it is lost, the stored secrets cannot be recovered.",
    ],
    [
      "Refreshing the OAuth2 token failed; reconnect: The service refused (invalid_client)",
    ],
  ])("is so if the keys can't be used: %s", async (detail) => {
    const channelId = await signedIn();
    double.account = () => Promise.resolve({ ok: false, detail });
    const answer = (await check(channelId)) as { problem: string };
    expect(answer).toMatchObject({ state: "NEEDS_RECONNECT", needsKeys: true });
    // In words for people, and without where the secret is.
    expect(answer.problem).toMatch(/Connect the channel again/);
    expect(answer.problem).not.toMatch(/secret:|master key/);
  });

  it.each([
    ["This OAuth2 connection is not signed in yet"],
    [
      "Refreshing the OAuth2 token failed; reconnect: No longer valid (invalid_grant)",
    ],
    ["Refreshing the OAuth2 token failed; reconnect: fetch failed"],
    ["Mastodon doesn't answer. Try again in a moment."],
  ])("isn't so for what passes, or a sign-in mends: %s", async (detail) => {
    const channelId = await signedIn();
    double.account = () => Promise.resolve({ ok: false, detail });
    expect(await check(channelId)).toMatchObject({
      state: "NEEDS_RECONNECT",
      needsKeys: false,
    });
  });
});

describe("mastheadConnectForm", () => {
  it("has what the piece asks for", async () => {
    expect(await run("mastheadConnectForm", { moduleId: "webhook" })).toEqual({
      description: expect.stringMatching(/ping/) as string,
      redirectUri: null,
      signIn: false,
      fields: [
        {
          name: "address",
          label: "Address",
          description: expect.stringMatching(/https/) as string,
          required: true,
          secret: true,
          type: "TEXT",
          options: [],
          defaultValue: null,
        },
        expect.objectContaining({ name: "secret", secret: true }),
      ],
    });
  });

  it("offers the choices", async () => {
    const form = await run("mastheadConnectForm", { moduleId: "mastodon" });
    const { fields } = form as { fields: { name: string }[] };
    expect(fields.find(({ name }) => name === "visibility")).toMatchObject({
      type: "CHOICE",
      required: false,
      secret: false,
      defaultValue: "public",
      options: [
        { label: "Everyone", value: "public" },
        { label: "Everyone, but not in public feeds", value: "unlisted" },
        { label: "Followers only", value: "private" },
      ],
    });
  });

  it("shows the address to register with a developer app", async () => {
    const form = await run("mastheadConnectForm", { moduleId: "x" });
    expect(form).toMatchObject({
      signIn: true,
      redirectUri: double.callback,
      fields: [
        { name: "client_id", label: "Client ID", secret: false },
        { name: "client_secret", label: "Client Secret", secret: true },
        { name: "longPosts", type: "CHOICE" },
      ],
    });
  });

  it.each([
    "webhook",
    "mastodon",
    "bluesky",
    "telegram",
    "discord",
    "slack",
    "x",
    "linkedin",
    "mailchimp",
    "buttondown",
  ])("works for %s", async (moduleId) => {
    const form = await run("mastheadConnectForm", { moduleId });
    const { fields } = form as { fields: { secret: boolean }[] };
    expect(fields.some(({ secret }) => secret)).toBe(true);
  });

  it("says why there is none", async () => {
    const ask = (moduleId: string, person?: string) =>
      api.run("mastheadConnectForm", { moduleId }, person);
    await expect(ask("webhook")).rejects.toMatchObject(
      refusal("UNAUTHENTICATED", /Sign in/),
    );
    await expect(ask("blog", admin)).rejects.toMatchObject(
      refusal("NO_CONNECTION_NEEDED", /no connection/),
    );
    double.isOn = false;
    await expect(ask("webhook", admin)).rejects.toMatchObject(
      refusal("WORKFLOWS_OFF", /Workflows aren't running here/),
    );
  });
});

describe("mastheadFeatures", () => {
  it("says whether channels can be connected, and what is missing", async () => {
    expect(await api.run("mastheadFeatures")).toMatchObject({
      ready: true,
      workflows: true,
      workflowsMissing: null,
    });
    double.isOn = false;
    expect(await api.run("mastheadFeatures")).toMatchObject({
      // The blog and hand-offs work without.
      ready: true,
      workflows: false,
      workflowsMissing: expect.stringMatching(
        /Workflows aren't running/,
      ) as string,
    });
  });
});

describe("a master key that the engine can't use", () => {
  // As the engine of 6.3.9 says it.
  it.each([
    "PH_WORKFLOWS_SECRETS_MASTER_KEY must be set: this host's secrets outlive its working directory, so a generated key would be lost on restart.",
    "Secrets master key must be 64 hex chars (32 bytes)",
  ])("is said, and nothing is saved: %s", async (trouble) => {
    const channelId = await addChannel();
    double.secretsTrouble = trouble;
    const answer: { workflowsMissing: string } =
      await api.run("mastheadFeatures");
    expect(answer).toMatchObject({ ready: true, workflows: false });
    expect(answer.workflowsMissing).toMatch(
      /their keys can't be kept safe here yet/,
    );
    await expect(connect(channelId)).rejects.toMatchObject({
      message: answer.workflowsMissing,
      extensions: { code: "WORKFLOWS_OFF" },
    });
    expect(double.secrets.size).toBe(0);
  });

  it("is not taken for any other trouble with the secrets", async () => {
    double.secretsTrouble = "the database is busy";
    expect(await api.run("mastheadFeatures")).toMatchObject({
      workflows: true,
      workflowsMissing: null,
    });
  });
});

describe("a send that needs a new sign-in", () => {
  it("marks the channel, for the publisher", async () => {
    const channelId = await addChannel();
    await connect(channelId);
    await needsReconnect(driveId as DriveId, channelId);
    expect(channel(channelId)).toMatchObject({
      connectionState: "NEEDS_RECONNECT",
      accountLabel: "@ada",
    });
    // Somebody may have removed or disconnected it in the meantime.
    await run("mastheadDisconnect", { channelId });
    await needsReconnect(driveId as DriveId, channelId);
    expect(channel(channelId)?.connectionState).toBe("DISCONNECTED");
    await run("mastheadRemoveChannel", { id: channelId });
    await needsReconnect(driveId as DriveId, channelId);
  });
});
