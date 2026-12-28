import { up } from "../../../processors/post-index/migrations.js";
import { shareIndex } from "../../../processors/post-index/queries.js";
import type { DB } from "../../../processors/post-index/schema.js";
import { PEOPLE, refusal, testDatabase } from "../testing.js";
import {
  beginPublishing,
  isTurnedOff,
  startPublishing,
  stopPublishing,
  wake,
  type Host,
} from "./runtime.js";
import type { Scheduler } from "./scheduler.js";
import {
  createWorld,
  day,
  NOT_SENT,
  REFUSED,
  SENT,
  unclear,
  type Fate,
  type Place,
  type World,
} from "./testing.js";

const { fetchPublic } = vi.hoisted(() => ({ fetchPublic: vi.fn() }));
vi.mock("./files.js", async (original) => ({
  ...(await original()),
  fetchPublic,
}));

const { admin, editor, author, reader, stranger } = PEOPLE;
let world: World;
let x: string;
let hook: string;
let letter: string;
let scheduler: Scheduler;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetchPublic.mockImplementation((url: string) =>
    Promise.resolve({ answer: new Response("ok"), url }),
  );
  world = await createWorld();
  x = await world.channel("x");
  hook = await world.channel("webhook");
  letter = await world.channel("substack", "https://daily.substack.com");
  const host = { relationalDb: testDatabase } as unknown as Host;
  scheduler = await startPublishing(host, world.parts);
});
afterEach(async () => {
  await stopPublishing();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A post that is due at 09:00, and what became of its tries so far. */
async function sent(to: Place[], ...fates: Fate[]) {
  const id = await world.post({ to });
  world.engine.fate = () => fates.shift() ?? SENT;
  world.clock("09:00");
  await scheduler.wake(id);
  await scheduler.idle();
  return id;
}
const run = async <T>(name: string, args: object, person: string = editor) => {
  const result = await world.api.run<T>(name, { ...args }, person);
  await scheduler.idle();
  return result;
};
/** From now on the clock runs, for what lies a moment ahead. */
const runClock = () =>
  vi.useFakeTimers({
    ...{ toFake: ["Date"], now: Date.now() },
    ...{ shouldAdvanceTime: true, advanceTimeDelta: 2 },
  });
/** The delivery as a person has it before them. */
const seen = (postId: string, channelId = x) => ({
  ...{ postId, channelId },
  seenAt: world.deliveryOf(postId, channelId).at,
});
const status = (id: string, channelId = x) =>
  world.deliveryOf(id, channelId).status;

describe("sending again", () => {
  it("goes out at once, with the person's name on it", async () => {
    const id = await sent([[x, "POST"]], REFUSED, SENT);
    expect(status(id)).toBe("FAILED");
    const answer = await run("mastheadRetryDelivery", seen(id));
    expect(answer).toMatchObject({ postId: id });
    expect(status(id)).toBe("SENT");
    const found = world.api
      .documents("masthead/post")
      .find(({ header }) => header.id === id)!;
    const inputs = found.operations.global.map(({ action }) => action.input);
    expect(inputs).toContainEqual(
      expect.objectContaining({ status: "QUEUED", by: { id: editor } }),
    );
  });

  it("counts from then on, too, if a crash came before there were any notes", async () => {
    await world.enable(x, false);
    const id = await world.post({ to: [[x, "POST"]] });
    const begin = vi.spyOn(world.ledger, "begin");
    begin.mockRejectedValueOnce(new Error("the process is gone"));
    world.clock("09:00");
    await scheduler.wake(id);
    expect(status(id)).toBe("FAILED");
    expect(await world.ledger.rowsOf(id)).toEqual([]);
    await world.enable(x, true);
    world.clock("15:00");
    await run("mastheadRetryDelivery", seen(id));
    expect(status(id)).toBe("SENT");
  });

  it("counts from then on, however late it was", async () => {
    const id = await sent([[x, "POST"]], REFUSED);
    world.clock("15:00");
    world.engine.isOn = false;
    await run("mastheadRetryDelivery", seen(id));
    expect(status(id)).toBe("QUEUED");
    world.engine.isOn = true;
    world.clock("16:59");
    await scheduler.wake(id);
    await scheduler.idle();
    expect(status(id)).toBe("SENT");
  });

  it("isn't given up on when a send hangs: it can be left out, and says so", async () => {
    world.engine.accounts.set(x, "@ada");
    const id = await world.post({
      to: [
        [x, "POST"],
        [hook, "POST"],
      ],
    });
    world.engine.fate = ({ channelId }) =>
      channelId === x ? new Promise(() => {}) : SENT;
    world.clock("09:00");
    await scheduler.wake(id);
    await vi.waitFor(() => expect(status(id, hook)).toBe("SENT"));
    world.clock("10:01");
    await scheduler.wake(id);
    expect(status(id)).toBe("UNCLEAR");
    await world.api.run("mastheadSkipDelivery", seen(id), editor);
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "SKIPPED",
      error: expect.stringMatching(/^This may be out on My x/) as string,
    });
    expect(world.stateOf(id).status).toBe("PUBLISHED");
  });

  it("counts once, however often it is pressed", async () => {
    world.engine.accounts.set(x, "@ada");
    const id = await sent([[x, "POST"]], unclear(true));
    let go = (_: Fate) => {};
    world.engine.fate = () => new Promise((resolve) => (go = resolve));
    const args = seen(id);
    const press = () =>
      world.api
        .run("mastheadRetryDelivery", args, editor)
        .catch((error: unknown) => error);
    await Promise.all([press(), press(), press()]);
    await vi.waitFor(() => expect(world.engine.tries).toHaveLength(2));
    // One that was slow to arrive, after another "unclear".
    go(unclear(true));
    await scheduler.idle();
    expect(status(id)).toBe("UNCLEAR");
    world.clock("09:05");
    expect(await press()).toMatchObject(
      refusal("CONFLICT", /Look at it again/),
    );
    expect(world.engine.tries).toHaveLength(2);
  });

  it("is refused where there is nothing to send again, and says why", async () => {
    const out: Fate = { arrives: true, says: { kind: "sent" } };
    const id = await sent(
      [
        [hook, "MAIN"],
        [x, "TEASER"],
        [letter, "COPY"],
      ],
      out,
    );
    for (const [channelId, code, why] of [
      [hook, "OUT_ALREADY", /is out already/],
      [letter, "INVALID", /by hand/],
    ] as const) {
      expect(status(id, channelId)).toBe("NEEDS_ACTION");
      await expect(
        run("mastheadRetryDelivery", seen(id, channelId)),
      ).rejects.toMatchObject(refusal(code, why));
    }
    const done = await sent([[x, "POST"]]);
    await expect(
      run("mastheadRetryDelivery", seen(done)),
    ).rejects.toMatchObject(refusal("DELIVERY_FINAL", /settled already/));
    // What is on its way already goes on.
    await expect(run("mastheadRetryDelivery", seen(id))).resolves.toBeTruthy();
    expect(world.engine.arrived).toHaveLength(2);
  });

  it("asks for a place by hand again whose channel was switched off", async () => {
    await world.enable(letter, false);
    const id = await sent([[letter, "MAIN"]]);
    expect(status(id, letter)).toBe("FAILED");
    await world.enable(letter, true);
    const { deliveries } = await run<{ deliveries: object[] }>(
      "mastheadDeliveries",
      { postId: id },
    );
    expect(deliveries).toMatchObject([{ canRetry: true }]);
    await run("mastheadRetryDelivery", seen(id, letter));
    expect(status(id, letter)).toBe("NEEDS_ACTION");
  });

  it("isn't offered for a teaser whose article was taken down", async () => {
    const id = await sent(
      [
        ["blog", "MAIN"],
        [x, "TEASER"],
      ],
      REFUSED,
    );
    await run("mastheadTakeOffBlog", { postId: id });
    expect(status(id)).toBe("SKIPPED");
    const other = await sent(
      [
        ["blog", "MAIN"],
        [x, "TEASER"],
      ],
      unclear(true),
    );
    await run("mastheadTakeOffBlog", { postId: other });
    expect(status(other)).toBe("UNCLEAR");
    await expect(
      run("mastheadRetryDelivery", seen(other)),
    ).rejects.toMatchObject(refusal("ONLY_SKIP", /Leave it out/));
    await run("mastheadSkipDelivery", seen(other));
    expect(world.stateOf(other).status).toBe("PUBLISHED");
  });
});

describe("a person's word that it is there", () => {
  /** With a link on a channel whose address nobody knows, so they are asked. */
  const confirm = async (args: object) => {
    await expect(run("mastheadConfirmDelivery", args)).rejects.toMatchObject(
      refusal("LINK_UNSURE", /this link is on/),
    );
    return run("mastheadConfirmDelivery", { ...args, hasOpened: true });
  };

  it("ends an unclear delivery, with the link if there is one", async () => {
    const id = await sent(
      [
        [x, "POST"],
        [hook, "POST"],
      ],
      unclear(true),
      unclear(true),
    );
    await run("mastheadConfirmDelivery", seen(id));
    const url = "https://social.example/found";
    await confirm({ ...seen(id, hook), url });
    expect(world.stateOf(id)).toMatchObject({
      status: "PUBLISHED",
      deliveries: [
        { status: "SENT", url: null },
        { status: "SENT", url },
      ],
    });
    world.clock("10:00");
    await scheduler.wake(id);
    expect(world.engine.tries).toHaveLength(2);
  });

  it("needs the link if others wait for it", async () => {
    const id = await sent(
      [
        [hook, "MAIN"],
        [x, "TEASER"],
      ],
      unclear(true),
    );
    const args = seen(id, hook);
    await expect(run("mastheadConfirmDelivery", args)).rejects.toMatchObject(
      refusal("LINK_NEEDED", /wait for its link/),
    );
    const url = "https://daily.example/1";
    await confirm({ ...args, url });
    expect(world.engine.arrived.at(-1)?.input.text).toBe(`Read ${url}`);
    expect(world.stateOf(id).status).toBe("PUBLISHED");
  });

  it("counts once, however often it is pressed", async () => {
    const id = await sent([[letter, "MAIN"]]);
    const url = "https://daily.substack.com/p/1";
    const args = { ...seen(id, letter), url };
    world.clock("09:01");
    await run("mastheadSaveLink", args);
    const before = world.api.snapshot();
    await run("mastheadSaveLink", args);
    await run("mastheadConfirmDelivery", { ...args, url: null });
    expect(world.api.snapshot()).toEqual(before);
    // Another link isn't the same.
    const other = { ...args, url: "https://daily.substack.com/p/2" };
    await expect(run("mastheadSaveLink", other)).rejects.toMatchObject(
      refusal("CONFLICT", /Look at it again/),
    );
  });

  it("isn't taken while it is on its way", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    world.engine.fate = () => new Promise(() => {});
    world.clock("09:00");
    await scheduler.wake(id);
    await vi.waitFor(() => expect(status(id)).toBe("SENDING"));
    for (const name of ["mastheadConfirmDelivery", "mastheadSkipDelivery"]) {
      await expect(world.api.run(name, seen(id), editor)).rejects.toMatchObject(
        refusal("SENDING", /on its way/),
      );
    }
  });
});

describe("the link of what was published by hand", () => {
  const link = "https://daily.substack.com/p/our-day";

  it("lets the teasers go", async () => {
    const id = await sent([
      [letter, "MAIN"],
      [x, "TEASER"],
    ]);
    expect([status(id, letter), status(id)]).toEqual([
      "NEEDS_ACTION",
      "WAITING",
    ]);
    await run("mastheadSaveLink", { ...seen(id, letter), url: link });
    expect(world.engine.arrived[0].input.text).toBe(`Read ${link}`);
    expect(world.stateOf(id).status).toBe("PUBLISHED");
  });

  it("is checked first, without holding anything up", async () => {
    const id = await sent([
      [letter, "MAIN"],
      [x, "TEASER"],
    ]);
    const args = seen(id, letter);
    await expect(
      run("mastheadSaveLink", { ...args, url: "https://evil.example/p/1" }),
    ).rejects.toMatchObject(refusal("LINK", /isn't on https:\/\/daily/));
    // The other server takes its time, and others go on working.
    let answer = () => {};
    fetchPublic.mockImplementationOnce(
      (url: string) =>
        new Promise((go) => {
          answer = () => go({ answer: new Response("ok"), url });
        }),
    );
    const saving = run("mastheadSaveLink", { ...args, url: link });
    await vi.waitFor(() => expect(fetchPublic).toHaveBeenCalled());
    await run(
      "mastheadUpdateSettings",
      { driveId: world.driveId, name: "B" },
      admin,
    );
    answer();
    await saving;
    expect(world.deliveryOf(id, letter)).toMatchObject({
      status: "SENT",
      url: link,
    });
  });

  it("can be saved although the server lets nobody look, if somebody has", async () => {
    const id = await sent([[letter, "MAIN"]]);
    fetchPublic.mockImplementation((url: string) =>
      Promise.resolve({ answer: new Response("", { status: 403 }), url }),
    );
    const args = { ...seen(id, letter), url: link };
    await expect(run("mastheadSaveLink", args)).rejects.toMatchObject(
      refusal("LINK_UNSURE", /private window/),
    );
    await run("mastheadSaveLink", { ...args, hasOpened: true });
    expect(status(id, letter)).toBe("SENT");
  });
});

describe("leaving a place out", () => {
  it("ends it, and with a main place what waits for that", async () => {
    const id = await sent(
      [
        [hook, "MAIN"],
        [x, "TEASER"],
        [letter, "COPY"],
      ],
      REFUSED,
    );
    await run("mastheadSkipDelivery", seen(id, hook));
    expect([status(id, hook), status(id), status(id, letter)]).toEqual([
      ...["SKIPPED", "SKIPPED", "NEEDS_ACTION"],
    ]);
    await run("mastheadSkipDelivery", seen(id, letter));
    // Nothing went out, so it is a draft again.
    expect(world.stateOf(id)).toMatchObject({
      ...{ status: "DRAFT", returnReason: null, deliveries: [] },
    });
  });

  it("isn't possible for what is out already", async () => {
    const out: Fate = { arrives: true, says: { kind: "sent" } };
    const id = await sent(
      [
        [hook, "MAIN"],
        [x, "TEASER"],
      ],
      out,
    );
    await expect(
      run("mastheadSkipDelivery", seen(id, hook)),
    ).rejects.toMatchObject(refusal("OUT_ALREADY", /Leave out the places/));
    await run("mastheadSkipDelivery", seen(id));
    expect(world.stateOf(id).status).toBe("PUBLISHED");
  });

  it("keeps a place that is out as sent, also once nobody waits for its link", async () => {
    const out: Fate = { arrives: true, says: { kind: "sent" } };
    const id = await sent(
      [
        [hook, "MAIN"],
        [x, "TEASER"],
      ],
      out,
    );
    const [main, teaser] = [seen(id, hook), seen(id)];
    // Without the publisher, which would settle it in between.
    await stopPublishing();
    await run("mastheadSkipDelivery", teaser);
    await run("mastheadSkipDelivery", main);
    expect(world.stateOf(id)).toMatchObject({
      status: "PUBLISHED",
      deliveries: [{ status: "SENT", url: null }, { status: "SKIPPED" }],
    });
    // Pressed twice, it counts once.
    await run("mastheadSkipDelivery", main);
    expect(world.engine.arrived).toHaveLength(1);
  });

  it("says that a place may be out, and so does the draft that is left", async () => {
    const id = await sent(
      [
        [x, "POST"],
        [hook, "POST"],
      ],
      unclear(true),
      REFUSED,
    );
    const [unsure, failed] = [
      ...world
        .stateOf(id)
        .deliveries.toSorted((a) => (a.status === "UNCLEAR" ? -1 : 1)),
    ].map(({ channelId }) => channelId);
    await run("mastheadSkipDelivery", seen(id, unsure));
    const why =
      /may be out on My \w+, .*It was tried on 5 January at 10:00.* Look there/;
    expect(world.deliveryOf(id, unsure)).toMatchObject({
      ...{ status: "SKIPPED", error: expect.stringMatching(why) as string },
    });
    await run("mastheadSkipDelivery", seen(id, failed));
    expect(world.stateOf(id)).toMatchObject({
      status: "DRAFT",
      returnReason: expect.stringMatching(why) as string,
    });
  });

  it("also of one that was to be sent again after an unclear try", async () => {
    const id = await sent([[x, "POST"]], unclear(true));
    world.engine.isOn = false;
    await run("mastheadRetryDelivery", seen(id));
    expect(status(id)).toBe("QUEUED");
    await run("mastheadSkipDelivery", seen(id));
    expect(world.stateOf(id).returnReason).toMatch(/may be out on My x/);
  });

  it("lets the post go out anew, as another round", async () => {
    const id = await sent([[x, "POST"]], REFUSED);
    const before = await world.row(id, x);
    await run("mastheadSkipDelivery", seen(id));
    expect(world.stateOf(id).status).toBe("DRAFT");
    const { Post } = await import("../../../document-models/post/index.js");
    const who = { by: { id: author }, at: new Date().toISOString() };
    await world.api.write(id, Post.actions.submit(who));
    await world.approve(id);
    runClock();
    await run("mastheadPublishNow", { postId: id });
    expect(world.stateOf(id)).toMatchObject({
      status: "PUBLISHED",
      publishRound: 2,
    });
    const after = await world.row(id, x);
    expect(after).toMatchObject({ round: 2, unsure: false, sends: 1 });
    expect(after.delivery_id).not.toBe(before.delivery_id);
    expect(world.engine.tries.at(-1)!.input).not.toHaveProperty("repeat");
  });
});

describe("a changed text", () => {
  it("is sealed anew once it is approved, and then goes, and the old one stays", async () => {
    const { Post } = await import("../../../document-models/post/index.js");
    const { destinationFingerprint } =
      await import("../../../document-models/post/fingerprint.js");
    const id = await sent(
      [
        [x, "POST"],
        [hook, "POST"],
      ],
      REFUSED,
      SENT,
    );
    const failed = world
      .stateOf(id)
      .deliveries.find((d) => d.status === "FAILED")!;
    const { channelId } = failed;
    const now = () => new Date().toISOString();
    const { reopenDestination, reviewDestination } = Post.actions;
    await world.api.write(
      id,
      reopenDestination({
        channelId,
        text: "Shorter",
        by: { id: author },
        at: now(),
      }),
    );
    await scheduler.wake(id);
    expect(status(id, channelId)).toBe("NEEDS_APPROVAL");
    await expect(
      run("mastheadRetryDelivery", seen(id, channelId)),
    ).rejects.toMatchObject(refusal("DELIVERY_NOT_APPROVED", /isn't approved/));
    await world.api.write(
      id,
      reviewDestination({
        ...{ channelId, verdict: "APPROVE", rules: world.rulesNow() },
        contentHash: destinationFingerprint(world.stateOf(id), channelId),
        ...{ by: { id: editor }, at: now() },
      }),
    );
    world.history.mockClear();
    await scheduler.wake(id);
    await scheduler.idle();
    expect(status(id, channelId)).toBe("SENT");
    expect(world.history).toHaveBeenCalled();
    expect(world.engine.arrived.at(-1)?.input.text).toBe("Shorter");
    const copies = await world.ledger.copiesOf(id, 1);
    expect(
      copies.filter((one) => one.channel_id === channelId).map((o) => o.number),
    ).toEqual([2, 1]);
  });
});

describe("taking an article off the blog", () => {
  it("is noted beside the copies, and finished if a crash comes between", async () => {
    const id = await sent([
      ["blog", "MAIN"],
      [x, "TEASER", { delayMinutes: 60 }],
    ]);
    world.api.beforeNextWrite(() => {
      throw new Error("the process is gone");
    });
    await expect(run("mastheadTakeOffBlog", { postId: id })).rejects.toThrow();
    expect(world.stateOf(id).offBlogAt).toBeNull();
    // The readers' pages go by this.
    expect((await world.row(id, "blog")).off_at).not.toBeNull();
    expect(await world.unfinished()).toContain(id);
    await scheduler.wake(id);
    expect(world.stateOf(id)).toMatchObject({
      status: "PUBLISHED",
      offBlogAt: expect.any(String) as string,
    });
    expect(status(id)).toBe("SKIPPED");
    expect(await world.unfinished()).not.toContain(id);
    await expect(
      run("mastheadTakeOffBlog", { postId: id }),
    ).rejects.toMatchObject(refusal("NOT_ON_BLOG", /isn't on the blog/));
  });
});

it("a teaser that may be out says so when its article is taken off the blog", async () => {
  world.engine.accounts.set(x, "@ada");
  const id = await sent(
    [
      ["blog", "MAIN"],
      [x, "TEASER"],
    ],
    unclear(true),
  );
  expect(status(id)).toBe("UNCLEAR");
  // Wanted once more, and it can't go yet.
  world.engine.isOn = false;
  await run("mastheadRetryDelivery", seen(id));
  expect(status(id)).toBe("QUEUED");
  await run("mastheadTakeOffBlog", { postId: id });
  expect(world.deliveryOf(id, x)).toMatchObject({
    status: "SKIPPED",
    error: expect.stringMatching(
      /^This may be out on My x, .*tried on 5 January at 10:00, as @ada/,
    ) as string,
  });
  expect(world.stateOf(id)).toMatchObject({
    ...{ status: "PUBLISHED", offBlogAt: expect.any(String) as string },
  });
  expect(world.engine.tries).toHaveLength(1);
});

it("and also if a crash comes in between", async () => {
  const id = await sent(
    [
      ["blog", "MAIN"],
      [x, "TEASER"],
    ],
    unclear(true),
  );
  world.engine.isOn = false;
  await run("mastheadRetryDelivery", seen(id));
  world.api.beforeNextWrite(() => {
    throw new Error("the process is gone");
  });
  await expect(run("mastheadTakeOffBlog", { postId: id })).rejects.toThrow();
  await scheduler.wake(id);
  expect(world.deliveryOf(id, x)).toMatchObject({
    status: "SKIPPED",
    error: expect.stringMatching(/may be out on My x/) as string,
  });
});

describe("mastheadDeliveries", () => {
  it("gives what a person needs to decide", async () => {
    world.engine.accounts.set(x, "@ada");
    const to: Place[] = [
      [letter, "MAIN"],
      [x, "TEASER"],
      [hook, "POST"],
    ];
    const id = await sent(to, unclear(true));
    const { held, deliveries } = await run<{
      held: unknown;
      deliveries: Record<string, unknown>[];
    }>("mastheadDeliveries", { postId: id });
    expect(held).toBeNull();
    const by = (channelId: string) =>
      deliveries.find((one) => one.channelId === channelId);
    expect(by(letter)).toMatchObject({
      ...{ status: "NEEDS_ACTION", canRetry: false, canSkip: true },
      ...{ canConfirm: true, needsLink: true },
      where: "https://daily.substack.com",
      steps: expect.arrayContaining([
        expect.stringMatching(/Publish the post/),
      ]) as string[],
      copy: expect.objectContaining({
        title: "News",
        text: "Some news.",
      }) as object,
    });
    expect(by(hook)).toMatchObject({
      ...{ status: "UNCLEAR", canRetry: true, canConfirm: true },
      ...{ needsLink: false, attempts: 1, triedAt: day("09:00") },
    });
    expect(by(x)).toMatchObject({
      ...{ status: "WAITING", canRetry: false, canSkip: true, copy: null },
    });
  });

  it("says when it is tried again, with which account it was tried, and why a post is held", async () => {
    world.engine.accounts.set(x, "@ada");
    const id = await sent([[x, "POST"]], NOT_SENT);
    const { deliveries } = await run<{ deliveries: object[] }>(
      "mastheadDeliveries",
      { postId: id },
    );
    expect(deliveries).toEqual([
      expect.objectContaining({
        ...{ status: "QUEUED", account: "@ada" },
        nextTryAt: "2099-01-05T09:00:30.000Z",
      }),
    ]);
    world.history.mockResolvedValue({ ok: false, reason: "Changed." });
    const other = await sent([[x, "POST"]]);
    const answer = await run("mastheadDeliveries", { postId: other });
    expect(answer).toMatchObject({
      held: { postId: other, reason: "Changed.", passes: false },
      deliveries: [],
    });
    const { driveId } = world;
    const all = await run<object[]>("mastheadHeld", { driveId }, admin);
    expect(all).toEqual([expect.objectContaining({ postId: other })]);
    await expect(run("mastheadHeld", { driveId })).rejects.toMatchObject(
      refusal("FORBIDDEN", /admin/),
    );
  });
});

describe("a post that is held back", () => {
  const held = async () => {
    const all = await run<{ postId: string }[]>(
      ...(["mastheadHeld", { driveId: world.driveId }, admin] as const),
    );
    return all.map(({ postId }) => postId);
  };
  const holdBack = async () => {
    world.history.mockResolvedValue({ ok: false, reason: "Changed." });
    const id = await sent([[x, "POST"]]);
    expect(await held()).toContain(id);
    return id;
  };

  it("isn't any more once it has another time, or none", async () => {
    const id = await holdBack();
    const slotAt = day("15:00");
    await run("mastheadSchedule", { postId: id, slotAt });
    expect(await held()).not.toContain(id);
    const other = await holdBack();
    await run("mastheadUnschedule", { postId: other });
    expect(await held()).not.toContain(other);
  });

  it("nor once it is archived, also while the drive is open", async () => {
    const id = await holdBack();
    const { Post } = await import("../../../document-models/post/index.js");
    const who = { by: { id: editor }, at: new Date().toISOString() };
    await world.api.write(id, Post.actions.archive(who));
    await world.api.permissions.setDocumentProtection(world.driveId, false);
    await scheduler.wake(id);
    expect(await world.ledger.held(id)).toBeUndefined();
    await world.api.permissions.setDocumentProtection(world.driveId, true);
  });
});

describe("who may", () => {
  it.each([
    "mastheadRetryDelivery",
    "mastheadConfirmDelivery",
    "mastheadSkipDelivery",
    "mastheadSaveLink",
    "mastheadTakeOffBlog",
    "mastheadDeliveries",
  ])("%s: editors and admins", async (name) => {
    const id = await sent([[x, "POST"]], unclear(true));
    const args = { ...seen(id), url: "https://a.example/1" };
    const before = world.api.snapshot();
    for (const [person, code] of [
      [author, "FORBIDDEN"],
      [reader, "NOT_A_MEMBER"],
      [stranger, "POST_NOT_FOUND"],
      [undefined, "UNAUTHENTICATED"],
    ] as const) {
      await expect(world.api.run(name, args, person)).rejects.toMatchObject({
        extensions: { code },
      });
    }
    expect(fetchPublic).not.toHaveBeenCalled();
    expect(world.api.snapshot()).toEqual(before);
  });
});

describe("what a person has seen", () => {
  it("is what each decision is about", async () => {
    const id = await sent([[x, "POST"]], REFUSED);
    const before = seen(id);
    world.clock("09:05");
    // Somebody has sent it again meanwhile, and nobody knows what came of it.
    world.engine.fate = () => unclear(true);
    await run("mastheadRetryDelivery", before);
    expect(status(id)).toBe("UNCLEAR");
    const url = "https://a.example/1";
    for (const name of [
      ...["mastheadConfirmDelivery", "mastheadRetryDelivery"],
      ...["mastheadSkipDelivery", "mastheadSaveLink"],
    ]) {
      expect(world.api.argumentsOf(name)).toContain("seenAt");
      await expect(run(name, { ...before, url })).rejects.toMatchObject(
        refusal("CONFLICT", /Look at it again/),
      );
      await expect(
        run(name, { postId: id, channelId: x, url }),
      ).rejects.toThrow(/seenAt/);
    }
    expect(status(id)).toBe("UNCLEAR");
  });
});

describe("with MASTHEAD_PUBLISHING=off", () => {
  beforeEach(() => vi.stubEnv("MASTHEAD_PUBLISHING", "off"));
  afterEach(() => vi.unstubAllEnvs());

  it("nothing is started, sent or retried, and what is claimed stays", async () => {
    vi.unstubAllEnvs();
    const [unsure, claimed] = [
      await sent(
        [
          ["blog", "MAIN"],
          [x, "TEASER"],
        ],
        unclear(true),
      ),
      await world.post({ to: [[x, "POST"]], slotAt: day("09:10") }),
    ];
    const due = await world.post({ to: [[x, "POST"]], slotAt: day("09:20") });
    world.engine.fate = () => new Promise(() => {});
    world.clock("09:10");
    await scheduler.wake(claimed);
    await vi.waitFor(() =>
      expect(world.engine.tries.at(-1)?.input.text).toBe("Some news."),
    );
    expect(status(claimed)).toBe("SENDING");
    const row = await world.row(claimed, x);
    const { length } = world.engine.tries;

    vi.stubEnv("MASTHEAD_PUBLISHING", "off");
    const log = vi.mocked(console.error);
    log.mockClear();
    const host = { relationalDb: testDatabase } as unknown as Host;
    expect(await beginPublishing(host, world.parts)).toBeUndefined();
    expect(log.mock.calls).toEqual([
      [expect.stringMatching(/MASTHEAD_PUBLISHING/)],
    ]);
    world.clock("09:30");
    for (const [name, args] of [
      ["mastheadRetryDelivery", seen(unsure)],
      ["mastheadPublishNow", { postId: due }],
    ] as const) {
      await expect(world.api.run(name, args, editor)).rejects.toMatchObject(
        refusal("PUBLISHING_OFF", /turned off/),
      );
    }
    for (const id of [unsure, claimed, due]) wake(id);
    expect(status(unsure)).toBe("UNCLEAR");
    expect(world.stateOf(due).status).toBe("APPROVED");
    expect(await world.row(claimed, x)).toEqual(row);
    expect(world.engine.tries).toHaveLength(length);
    // An article can be taken down in an emergency: that sends nothing.
    const { api } = world;
    await api.run("mastheadTakeOffBlog", { postId: unsure }, editor);
    expect(world.stateOf(unsure).offBlogAt).not.toBeNull();
    expect((await world.row(unsure, "blog")).off_at).not.toBeNull();
    expect(world.engine.tries).toHaveLength(length);
    expect(await world.api.run("mastheadFeatures", {})).toMatchObject({
      publishing: false,
      publishingTroubles: [expect.stringMatching(/turned off/)],
    });
  });

  /** Publishing is turned off, as after a restore, with what is there. */
  const turnOff = async () => {
    vi.stubEnv("MASTHEAD_PUBLISHING", "off");
    const host = { relationalDb: testDatabase } as unknown as Host;
    await beginPublishing(host, world.parts);
  };
  const turnOn = async () => {
    vi.unstubAllEnvs();
    const host = { relationalDb: testDatabase } as unknown as Host;
    scheduler = (await beginPublishing(host, world.parts))!;
  };

  it("somebody can say of whatever isn't sent that it is there, and it doesn't go again", async () => {
    vi.unstubAllEnvs();
    const id = await sent([
      [hook, "MAIN"],
      [x, "TEASER", { delayMinutes: 5 }],
    ]);
    const waiting = await sent([
      [letter, "MAIN"],
      [x, "TEASER"],
    ]);
    // On its way at the moment of the backup.
    const going = await world.post({ to: [[x, "POST"]], slotAt: day("09:01") });
    world.engine.fate = () => new Promise(() => {});
    world.clock("09:01");
    await scheduler.wake(going);
    // The first one of `id`, and this one.
    await vi.waitFor(() => expect(world.engine.tries).toHaveLength(2));
    expect(status(going)).toBe("SENDING");
    const word = (postId: string, more: object = {}, channelId = x) =>
      world.api.run(
        "mastheadConfirmDelivery",
        { ...seen(postId, channelId), ...more },
        editor,
      );
    // While it is on, they haven't gone out yet, and nobody can say so.
    await expect(word(id)).rejects.toMatchObject(
      refusal("INVALID", /hasn't been sent yet/),
    );

    await turnOff();
    const { deliveries } = await world.api.run<{ deliveries: object[] }>(
      ...(["mastheadDeliveries", { postId: waiting }, editor] as const),
    );
    expect(deliveries[1]).toMatchObject({
      ...{ status: "WAITING", canConfirm: true, needsLink: false },
    });
    await word(id);
    await word(going);
    // Its main place has its teaser waiting, which is out as well.
    await word(waiting);
    await word(waiting, { url: "https://daily.substack.com/p/1" }, letter);
    for (const post of [id, waiting, going]) {
      expect(world.stateOf(post).status).toBe("PUBLISHED");
    }

    await turnOn();
    world.clock("09:30");
    await scheduler.round();
    for (const post of [id, waiting, going]) await scheduler.wake(post);
    expect(world.engine.tries).toHaveLength(2);
  });

  // What people publish by hand is out from their word on, as the spec has it. So
  // `docs/operations.md` says to leave those teasers out first.
  it.each([
    ["webhook", "asks, and doesn't go days later"],
    ["substack", "goes, as after every link that somebody saves"],
  ])(
    "with the link of a main place on %s, a teaser that was overlooked %s",
    async (moduleId) => {
      vi.unstubAllEnvs();
      const main = moduleId === "webhook" ? hook : letter;
      const id = await world.post({
        to: [
          [main, "MAIN"],
          [x, "TEASER", { delayMinutes: 10 }],
        ],
      });
      world.engine.isOn = false;
      world.clock("09:00");
      await scheduler.wake(id);
      await turnOff();
      vi.setSystemTime(Date.parse(day("09:00")) + 72 * 60 * 60_000);
      const url = "https://daily.substack.com/p/1";
      const word = { ...seen(id, main), url };
      // Asked about its link once, as nobody knows the webhook's address.
      await world.api
        .run("mastheadConfirmDelivery", word, editor)
        .catch(() => {});
      await world.api
        .run("mastheadConfirmDelivery", { ...word, hasOpened: true }, editor)
        .catch(() => {});
      expect(status(id, main)).toBe("SENT");
      world.engine.isOn = true;
      await turnOn();
      world.clock(11);
      await scheduler.wake(id);
      await scheduler.idle();
      if (main === letter) {
        expect(world.engine.tries).toHaveLength(1);
        return;
      }
      expect(world.engine.tries).toEqual([]);
      expect(world.deliveryOf(id, x)).toMatchObject({
        status: "FAILED",
        error: expect.stringMatching(
          /^This was due on 5 January at 10:10\. /,
        ) as string,
      });
    },
  );

  it("what was tried twice counts from the first time for its teasers", async () => {
    vi.unstubAllEnvs();
    const id = await sent(
      [
        [hook, "MAIN"],
        [x, "TEASER"],
      ],
      unclear(true),
      unclear(false),
    );
    world.clock("10:30");
    await run("mastheadRetryDelivery", seen(id, hook));
    expect(status(id, hook)).toBe("UNCLEAR");
    world.clock("11:30");
    const word = { ...seen(id, hook), url: "https://a.example/1" };
    await world.api
      .run("mastheadConfirmDelivery", word, editor)
      .catch(() => {});
    await run("mastheadConfirmDelivery", { ...word, hasOpened: true });
    expect(status(id, hook)).toBe("SENT");
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "FAILED",
      error: expect.stringMatching(
        /^This was due on 5 January at 10:00\. /,
      ) as string,
    });
  });

  it("the link is needed for what others wait for, also then", async () => {
    vi.unstubAllEnvs();
    const id = await world.post({
      to: [
        [hook, "MAIN"],
        [x, "TEASER"],
      ],
    });
    world.engine.isOn = false;
    world.clock("09:00");
    await scheduler.wake(id);
    expect(status(id, hook)).toBe("QUEUED");
    await turnOff();
    await expect(
      world.api.run("mastheadConfirmDelivery", seen(id, hook), editor),
    ).rejects.toMatchObject(refusal("LINK_NEEDED", /Other places wait/));
  });

  it.each(["OFF", " off ", "false", "0", "of"])("%j is off, too", (value) => {
    vi.stubEnv("MASTHEAD_PUBLISHING", value);
    expect(isTurnedOff()).toBe(true);
  });

  it.each(["", "on", "true", "1"])("%j isn't", (value) => {
    vi.stubEnv("MASTHEAD_PUBLISHING", value);
    expect(isTurnedOff()).toBe(false);
  });
});

it("publishing now goes out at once", async () => {
  const id = await world.post({ to: [[x, "POST"]], slotAt: null });
  runClock();
  await run("mastheadPublishNow", { postId: id });
  expect(world.stateOf(id).status).toBe("PUBLISHED");
});

it("is in mastheadFeatures: whether posts go out, and what may keep them", async () => {
  const features = await run("mastheadFeatures", {});
  expect(features).toMatchObject({ publishing: true, publishingTroubles: [] });
  await stopPublishing();
  expect(await run("mastheadFeatures", {})).toMatchObject({
    publishing: false,
  });
});

it("admins hear of a post that can't be found for long, and nobody else does", async () => {
  const store = await testDatabase.createNamespace<DB>("lost_posts");
  await up(store);
  const ago = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000).toISOString();
  const { publicationId: publication_id, driveId } = world;
  await store
    .insertInto("missing")
    .values([
      { id: "lost", publication_id, since: ago(6) },
      { id: "just-now", publication_id, since: ago(1) },
      { id: "theirs", publication_id: "another", since: ago(6) },
      { id: publication_id, publication_id, since: ago(6) },
    ])
    .execute();
  shareIndex(store);
  const ask = (who: string) => world.api.run("mastheadHeld", { driveId }, who);
  try {
    expect(await ask(PEOPLE.admin)).toEqual([
      {
        ...{ postId: "lost", since: ago(6), passes: true },
        reason: expect.stringMatching(/can't find this post/) as string,
      },
    ]);
    await expect(ask(editor)).rejects.toMatchObject(refusal("FORBIDDEN", /./));
  } finally {
    shareIndex(undefined as never);
  }
});
