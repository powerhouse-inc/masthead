import { fingerprint } from "../../document-models/post/fingerprint.js";
import { Post } from "../../document-models/post/index.js";
import { rulesOf } from "../../lib/publication.js";
import { furnished, PEOPLE, refusal } from "./testing.js";

const { actions } = Post;
const { admin, editor, author } = PEOPLE;

/** The two Mondays at nine in Berlin that come next, the first in a week. */
const monday = (weeks: number) => {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() + ((8 - day.getUTCDay()) % 7 || 7));
  day.setUTCDate(day.getUTCDate() + 7 * weeks);
  day.setUTCHours(9, 0, 0, 0);
  const shown = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Berlin",
    hour: "numeric",
    hour12: false,
  }).format(day);
  day.setUTCHours(9 - (Number(shown) - 9));
  return day.toISOString();
};
const FIRST = monday(1);
const SECOND = monday(2);
const log = vi.spyOn(console, "error").mockImplementation(() => {});
afterAll(() => log.mockRestore());

/** The Daily, with a slot on Mondays at nine, and what people do there. */
async function newsroom() {
  const { api, driveId, slotId } = await furnished();
  const run = (name: string, args: object, person: string = editor) =>
    api.run<{ postId: string }>(name, { ...args }, person);
  const stateOf = (postId: string) => {
    const post = api
      .documents("masthead/post", driveId)
      .find(({ header }) => header.id === postId);
    if (!Post.utils.isDocumentOfType(post)) throw new Error("no post");
    return post.state.global;
  };
  const newPost = async () => {
    const args = { driveId, origin: crypto.randomUUID(), title: "News" };
    const { postId } = await run(
      "mastheadCreatePost",
      { ...args, status: "DRAFT" },
      author,
    );
    return postId;
  };
  /** Whatever anybody signs. Dated right after what is there. */
  const play = async (postId: string, by: string, ...steps: object[]) => {
    const at = new Date().toISOString();
    for (const step of steps) {
      const { type, input } = step as { type: string; input: object };
      const action = { ...step, type, input: { ...input, by: { id: by }, at } };
      await api.write(postId, action as never);
    }
  };
  const at = new Date(0).toISOString();
  const by = { id: author };
  const rulesNow = () => {
    const rules = rulesOf(api.publication(driveId));
    return { ...rules, reviewers: [...rules.reviewers] };
  };
  const approve = async (postId: string, slug: string | null = "news") => {
    await play(
      postId,
      author,
      actions.editContent({ title: "News", body: "Text", slug, by, at }),
      actions.setDestinations({
        destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
        by,
        at,
      }),
      actions.submit({ by, at }),
    );
    await play(
      postId,
      editor,
      actions.review({
        id: crypto.randomUUID(),
        verdict: "APPROVE",
        contentHash: fingerprint(stateOf(postId)),
        rules: rulesNow(),
        by,
        at,
      }),
    );
    expect(stateOf(postId).status).toBe("APPROVED");
  };
  const schedule = (postId: string, slotAt: string, slotId?: string) =>
    run("mastheadSchedule", { postId, slotAt, slotId });
  return {
    ...{ api, driveId, slotId, run, stateOf, newPost, play, rulesNow },
    ...{ approve, schedule },
  };
}
type Room = Awaited<ReturnType<typeof newsroom>>;
const timeOf = ({ stateOf }: Room, postId: string) =>
  stateOf(postId).schedule?.slotAt ?? null;

/** Expects this answer, and everything as it was. */
async function expectRefused(
  { api }: Room,
  call: () => Promise<unknown>,
  code: string,
  message = /\. [A-Z].*\.$/,
) {
  const before = api.snapshot();
  const error = await call().catch((thrown: unknown) => thrown);
  expect(error).toMatchObject(refusal(code, message));
  expect(api.snapshot()).toEqual(before);
  return (error as { extensions: Record<string, unknown> }).extensions;
}

describe("a post's time", () => {
  it("is set and taken away by an editor, long before the approval", async () => {
    const room = await newsroom();
    const postId = await room.newPost();
    await expect(
      room.schedule(postId, FIRST, room.slotId),
    ).resolves.toMatchObject({ postId, contentRevision: 0, status: "DRAFT" });
    expect(room.stateOf(postId)).toMatchObject({
      schedule: { slotAt: FIRST, slotId: room.slotId },
      author: { id: author },
    });
    await room.run("mastheadUnschedule", { postId });
    expect(timeOf(room, postId)).toBeNull();
  });

  it("counts once if somebody presses twice", async () => {
    const room = await newsroom();
    const postId = await room.newPost();
    const once = await room.schedule(postId, FIRST, room.slotId);
    await expect(room.schedule(postId, FIRST, room.slotId)).resolves.toEqual(
      once,
    );
    const gone = await room.run("mastheadUnschedule", { postId });
    await expect(room.run("mastheadUnschedule", { postId })).resolves.toEqual(
      gone,
    );
  });

  it("is one form of the same moment", async () => {
    const room = await newsroom();
    const postId = await room.newPost();
    await room.schedule(postId, FIRST.replace(".000Z", "Z"), room.slotId);
    expect(timeOf(room, postId)).toBe(FIRST);
    const other = await room.newPost();
    await expectRefused(
      room,
      () => room.schedule(other, FIRST, room.slotId),
      "SLOT_TAKEN",
    );
  });

  it("isn't for authors", async () => {
    const room = await newsroom();
    const postId = await room.newPost();
    for (const [name, args] of [
      ["mastheadSchedule", { postId, slotAt: FIRST }],
      ["mastheadUnschedule", { postId }],
      ["mastheadPublishNow", { postId }],
      ["mastheadSwapSlots", { postA: postId, postB: postId }],
    ] as const) {
      await expectRefused(
        room,
        () => room.run(name, args, author),
        "FORBIDDEN",
        /Only an editor or admin/,
      );
    }
  });

  it("can't have passed", async () => {
    const room = await newsroom();
    const postId = await room.newPost();
    for (const slotAt of ["2020-01-06T08:00:00Z", new Date().toISOString()]) {
      await expectRefused(
        room,
        () => room.schedule(postId, slotAt),
        "INVALID",
        /has passed\. Choose/,
      );
    }
  });

  it("has to be one that the slot has", async () => {
    const room = await newsroom();
    const postId = await room.newPost();
    const later = new Date(Date.parse(FIRST) + 60_000).toISOString();
    await expectRefused(
      room,
      () => room.schedule(postId, later, room.slotId),
      "INVALID",
      /slot .*Choose/,
    );
    await expectRefused(
      room,
      () => room.schedule(postId, FIRST, "gone"),
      "INVALID",
    );
    await room.schedule(postId, later);
  });

  it("can't change once the post is on its way", async () => {
    const room = await newsroom();
    const postId = await room.newPost();
    await room.approve(postId);
    await room.play(
      postId,
      author,
      actions.archive({ by: { id: "" }, at: "2026-01-01T00:00:00Z" }),
    );
    await expectRefused(room, () => room.schedule(postId, FIRST), "FROZEN");
  });
});

describe("the time of a slot", () => {
  it("holds one post", async () => {
    const room = await newsroom();
    const [one, two] = [await room.newPost(), await room.newPost()];
    await room.schedule(one, FIRST, room.slotId);
    const { postId } = await expectRefused(
      room,
      () => room.schedule(two, FIRST, room.slotId),
      "SLOT_TAKEN",
      /Another post .*Choose/,
    );
    expect(postId).toBe(one);
    await room.schedule(two, SECOND, room.slotId);
  });

  it("holds one post, also if that was put there without the slot", async () => {
    const room = await newsroom();
    const [one, two] = [await room.newPost(), await room.newPost()];
    await room.schedule(one, FIRST);
    await expectRefused(
      room,
      () => room.schedule(two, FIRST, room.slotId),
      "SLOT_TAKEN",
    );
    // Without the slot, they can go out together.
    await room.schedule(two, FIRST);
    await expectRefused(
      room,
      () => room.schedule(two, FIRST, room.slotId),
      "SLOT_TAKEN",
    );
  });

  it("holds one post, also if somebody else names no slot", async () => {
    const room = await newsroom();
    const [one, two] = [await room.newPost(), await room.newPost()];
    await room.schedule(one, FIRST, room.slotId);
    for (const slotAt of [FIRST, FIRST.replace(".000Z", "Z")]) {
      const { postId } = await expectRefused(
        room,
        () => room.schedule(two, slotAt),
        "SLOT_TAKEN",
        /weekly slot .*Choose another/,
      );
      expect(postId).toBe(one);
    }
    await room.schedule(one, SECOND, room.slotId);
    await room.schedule(two, FIRST);
  });

  it("can go to the post that has the time already, without the slot", async () => {
    const room = await newsroom();
    const postId = await room.newPost();
    await room.schedule(postId, FIRST);
    await room.schedule(postId, FIRST, room.slotId);
    expect(room.stateOf(postId).schedule?.slotId).toBe(room.slotId);
  });

  it("is free again once the post has left it", async () => {
    const room = await newsroom();
    const [one, two] = [await room.newPost(), await room.newPost()];
    await room.schedule(one, FIRST, room.slotId);
    await room.schedule(one, SECOND, room.slotId);
    await room.schedule(two, FIRST, room.slotId);
    await room.play(
      two,
      editor,
      actions.archive({ by: { id: "" }, at: "2026-01-01T00:00:00Z" }),
    );
    await room.schedule(one, FIRST, room.slotId);
  });

  it("goes to one of two people who take it at the same moment", async () => {
    const room = await newsroom();
    const posts = await Promise.all([room.newPost(), room.newPost()]);
    const outcomes = await Promise.allSettled([
      room.schedule(posts[0], FIRST, room.slotId),
      room.run(
        "mastheadSchedule",
        { postId: posts[1], slotAt: FIRST, slotId: room.slotId },
        admin,
      ),
    ]);
    expect(outcomes.map(({ status }) => status)).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(posts.map((id) => timeOf(room, id))).toEqual([FIRST, null]);
  });

  it("is told apart by the publication", async () => {
    const [here, there] = [await newsroom(), await newsroom()];
    await here.schedule(await here.newPost(), FIRST, here.slotId);
    await there.schedule(await there.newPost(), FIRST, there.slotId);
  });
});

describe("publishing now", () => {
  it("is a time that has just come, after the approval", async () => {
    const room = await newsroom();
    const postId = await room.newPost();
    await room.approve(postId);
    const before = Date.now();
    await room.run("mastheadPublishNow", { postId });
    const { schedule, approvedAt } = room.stateOf(postId);
    expect(schedule?.slotId).toBeNull();
    const slotAt = Date.parse(schedule?.slotAt ?? "");
    expect(slotAt).toBeGreaterThanOrEqual(before);
    // The dates of new policies run ahead when many are made in a row.
    expect(slotAt).toBeLessThanOrEqual(Date.now() + 500);
    expect(slotAt).toBeGreaterThan(Date.parse(approvedAt ?? ""));
    await room.run("mastheadPublishNow", { postId });
  });

  it("needs an approval that still counts", async () => {
    const room = await newsroom();
    const postId = await room.newPost();
    const now = () => room.run("mastheadPublishNow", { postId });
    await expectRefused(room, now, "NOT_APPROVED", /Ask somebody/);
    await room.approve(postId);
    await room.api.run(
      "mastheadSetReviewRules",
      {
        driveId: room.driveId,
        requiredApprovals: 2,
        allowSelfApproval: false,
      },
      admin,
    );
    await expectRefused(room, now, "NOT_APPROVED", /Ask somebody/);
  });

  it("needs a post without problems, and an address", async () => {
    const room = await newsroom();
    const postId = await room.newPost();
    const now = () => room.run("mastheadPublishNow", { postId });
    await room.approve(postId, null);
    await expectRefused(room, now, "PROBLEMS", /isn't ready/);
    const other = await room.newPost();
    await room.approve(other);
    await room.api.run(
      "mastheadSetChannelEnabled",
      { driveId: room.driveId, id: "blog", enabled: false },
      admin,
    );
    const { problems } = await expectRefused(
      room,
      () => room.run("mastheadPublishNow", { postId: other }),
      "PROBLEMS",
    );
    expect(problems).toMatchObject([
      { channelId: "blog", level: "stop", code: "channel-off" },
    ]);
  });

  it("says so if the post is going out already", async () => {
    const room = await newsroom();
    const postId = await room.newPost();
    await room.approve(postId);
    await room.run("mastheadPublishNow", { postId });
    const post = room.stateOf(postId);
    await room.api.write(
      postId,
      actions.startPublishing({
        deliveries: [{ channelId: "blog", status: "QUEUED" }],
        contentHash: fingerprint(post),
        rules: room.rulesNow(),
        at: post.schedule?.slotAt ?? "",
      }),
    );
    expect(room.stateOf(postId).status).toBe("PUBLISHING");
    await expectRefused(
      room,
      () => room.run("mastheadPublishNow", { postId }),
      "ALREADY_PUBLISHING",
    );
  });
});

describe("two posts that trade their times", () => {
  async function pair(first: string | null, second: string | null) {
    const room = await newsroom();
    const [postA, postB] = [await room.newPost(), await room.newPost()];
    if (first) await room.schedule(postA, first, room.slotId);
    if (second) await room.schedule(postB, second);
    const swap = (more: object = {}) =>
      room.run("mastheadSwapSlots", { postA, postB, ...more });
    const times = () => [timeOf(room, postA), timeOf(room, postB)];
    return { room, postA, postB, swap, times };
  }

  it("get each other's, with the slot", async () => {
    const { room, postA, postB, swap, times } = await pair(FIRST, SECOND);
    await expect(swap()).resolves.toMatchObject([
      { postId: postA },
      { postId: postB },
    ]);
    expect(times()).toEqual([SECOND, FIRST]);
    expect(room.stateOf(postA).schedule?.slotId).toBeNull();
    expect(room.stateOf(postB).schedule?.slotId).toBe(room.slotId);
  });

  it("give theirs away if the other one has none", async () => {
    for (const [first, second] of [
      [FIRST, null],
      [null, FIRST],
    ]) {
      const { swap, times } = await pair(first, second);
      await swap();
      expect(times()).toEqual([second, first]);
    }
  });

  it("need a time to trade, and to be two", async () => {
    const { room, postA, swap } = await pair(null, null);
    await expectRefused(room, swap, "INVALID", /Neither/);
    const seen = { a: null, b: null };
    await expectRefused(room, () => swap({ seen }), "INVALID", /Neither/);
    await room.schedule(postA, FIRST);
    await expectRefused(room, () => swap({ postB: postA }), "INVALID");
    const elsewhere = await newsroom();
    const postB = await elsewhere.newPost();
    // The last one that was created would count otherwise.
    await expectRefused(room, () => swap({ postB }), "POST_NOT_FOUND");
  });

  it("can't trade a time that has passed or isn't the slot's any more", async () => {
    const { room, swap } = await pair(FIRST, SECOND);
    await room.api.run(
      "mastheadSaveSlot",
      { driveId: room.driveId, id: room.slotId, weekday: 2, time: "10:00" },
      admin,
    );
    await expectRefused(room, swap, "INVALID", /slot .*Choose/);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(FIRST) + 1000 });
    try {
      await expectRefused(room, swap, "INVALID", /has passed/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("both change, or neither", async () => {
    const { room, postB, swap, times } = await pair(FIRST, SECOND);
    // The first write works, and the second one fails.
    room.api.beforeNextWrite(() =>
      room.api.beforeNextWrite((id) => {
        expect(id).toBe(postB);
        throw new Error("database is gone");
      }),
    );
    await expect(swap()).rejects.toMatchObject(
      refusal("INTERNAL_SERVER_ERROR", /Try again/),
    );
    expect(times()).toEqual([FIRST, SECOND]);
    await swap();
    expect(times()).toEqual([SECOND, FIRST]);
  });

  describe.each([
    [FIRST, SECOND],
    [FIRST, null],
    [null, SECOND],
  ])("from %s and %s, wherever it broke off,", (a, b) => {
    const seen = { a, b };
    /** The process is gone at this step of the call. */
    async function cut(step: number, isDone: boolean) {
      const both = await pair(a, b);
      const { slotId } = both.room;
      const goOn = both.room.api.stopAt(step, isDone);
      const first = await both.swap({ seen }).catch(() => undefined);
      goOn();
      const slots = () =>
        [both.postA, both.postB].map(
          (id) => both.room.stateOf(id).schedule?.slotId ?? null,
        );
      return { ...both, first, slots, slotId };
    }

    it("have each other's once the same call comes again", async () => {
      for (const [step, isDone] of [
        [1, false],
        [1, true],
        [2, false],
        [2, true],
      ] as const) {
        const { swap, times, slots, slotId, first } = await cut(step, isDone);
        expect(first).toBeUndefined();
        await swap({ seen });
        expect(times()).toEqual([b, a]);
        expect(slots()).toEqual([null, a && slotId]);
        // And once more changes nothing.
        await swap({ seen });
        expect(times()).toEqual([b, a]);
      }
    });

    it("are left alone if one has got another time since", async () => {
      const { room, postB, swap, times } = await cut(1, true);
      const other = monday(5);
      await room.schedule(postB, other);
      await expectRefused(room, () => swap({ seen }), "REFUSED", /meanwhile/);
      expect(times()).toEqual([b, other]);
    });
  });

  it("don't get a time that somebody else took when it broke off", async () => {
    const { room, postB, swap, times } = await pair(FIRST, SECOND);
    const seen = { a: FIRST, b: SECOND };
    const goOn = room.api.stopAt(1, true);
    await expect(swap({ seen })).rejects.toThrow();
    goOn();
    const third = await room.newPost();
    await room.schedule(third, FIRST, room.slotId);
    const { postId } = await expectRefused(
      room,
      () => swap({ seen }),
      "SLOT_TAKEN",
    );
    expect(postId).toBe(third);
    await room.schedule(postB, monday(3));
    expect(times()).toEqual([SECOND, monday(3)]);
  });

  it("aren't taken for half traded if somebody has given them one time", async () => {
    const { room, postA, swap, times } = await pair(null, SECOND);
    await room.schedule(postA, FIRST);
    const seen = { a: FIRST, b: SECOND };
    await room.schedule(postA, SECOND);
    await expectRefused(room, () => swap({ seen }), "REFUSED", /meanwhile/);
    expect(times()).toEqual([SECOND, SECOND]);
  });

  it("don't trade back if somebody presses twice", async () => {
    const { room, swap, times } = await pair(FIRST, SECOND);
    const seen = { a: FIRST, b: SECOND };
    const [once, twice] = await Promise.all([swap({ seen }), swap({ seen })]);
    expect(twice).toEqual(once);
    expect(times()).toEqual([SECOND, FIRST]);
    await expectRefused(
      room,
      () => swap({ seen: { a: FIRST, b: null } }),
      "REFUSED",
      /meanwhile/,
    );
    await swap({ seen: { a: SECOND, b: FIRST } });
    expect(times()).toEqual([FIRST, SECOND]);
  });
});
