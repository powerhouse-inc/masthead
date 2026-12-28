/** Slots that change together with their posts: all of it or nothing. */
import { Post } from "../../document-models/post/index.js";
import { clockOf, plannedIn, seenIn } from "../../lib/planned.js";
import { rulesOf } from "../../lib/publication.js";
import { replanned } from "../../lib/replan.js";
import type { RoomAnswer } from "../../lib/page-copy.js";
import { postTables } from "./post-tables.js";
import { forgetSettled } from "./replans.js";
import { Room } from "./room/copy.js";
import { afterChange } from "./room/news.js";
import { forgetRooms } from "./room/rooms.js";
import { furnished, PEOPLE, refusal, testDatabase } from "./testing.js";

const { admin, editor, author } = PEOPLE;
const HOUR = 3_600_000;
const log = vi.spyOn(console, "error").mockImplementation(() => {});
afterEach(() => {
  log.mockClear();
  vi.useRealTimers();
});
afterAll(() => log.mockRestore());

/** The Mondays at nine in Berlin that come after the next one. */
const monday = (weeks: number, hour = 9) => {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() + ((8 - day.getUTCDay()) % 7 || 7));
  day.setUTCDate(day.getUTCDate() + 7 * weeks);
  day.setUTCHours(hour, 0, 0, 0);
  const shown = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Berlin",
    hour: "numeric",
    hour12: false,
  }).format(day);
  day.setUTCHours(hour - (Number(shown) - hour));
  return day.toISOString();
};

/** The Daily, with a slot on Mondays at nine and two posts in it. */
async function planned(count = 2) {
  const { api, driveId, slotId } = await furnished({
    relationalDb: testDatabase,
  });
  const run = <T = boolean>(name: string, args: object, who: string = admin) =>
    api.run<T>(name, { driveId, ...args }, who);
  const newPost = async (slotAt?: string, inSlot = true) => {
    const { postId } = await run<{ postId: string }>(
      "mastheadCreatePost",
      { origin: crypto.randomUUID(), title: "News", status: "DRAFT" },
      author,
    );
    if (slotAt) {
      const slot = inSlot ? { slotId } : {};
      await run("mastheadSchedule", { postId, slotAt, ...slot }, editor);
    }
    return postId;
  };
  const posts: string[] = [];
  for (let week = 1; week <= count; week++) {
    posts.push(await newPost(monday(week)));
  }
  const room = () => run<RoomAnswer>("mastheadRoom", {});
  const timeOf = (postId: string) => {
    const post = api
      .documents("masthead/post", driveId)
      .find(({ header }) => header.id === postId);
    if (!Post.utils.isDocumentOfType(post)) throw new Error("no post");
    return post.state.global.schedule;
  };
  /** What an admin has before them, as the page works it out. */
  const seenWith = async (change: object) => {
    const { publication, posts: all } = await room();
    const { state } = publication!;
    const now = Date.now();
    const { posts: plan, taken } = plannedIn(all, rulesOf(state), now);
    const next = { ...state, ...change };
    const fates = replanned(plan, clockOf(state), clockOf(next), now, taken);
    return seenIn(fates).map(({ postId, at, to }) => ({
      ...{ postId, at: at.toISOString(), to: to?.toISOString() ?? null },
    }));
  };
  /** Mondays at ten instead, or at another time. */
  const slot = { id: slotId, weekday: 1, time: "10:00" };
  const later = (time = slot.time) =>
    seenWith({ slots: [{ ...slot, time, label: null, presetId: null }] });
  const moveTo = async (time: string) =>
    run("mastheadReplan", { slot: { ...slot, time }, seen: await later(time) });
  /** Everything stops after so many writes, and starts again. */
  const crashAfter = async (writes: number) => {
    const seen = await later();
    const goOn = api.stopAt(writes, true);
    await run("mastheadReplan", { slot, seen }).catch(() => undefined);
    goOn();
    restart();
  };
  /** What the publisher does past this branch. */
  const publish = (postId: string, status = "PUBLISHING") => {
    const post = api
      .documents("masthead/post", driveId)
      .find(({ header }) => header.id === postId)!;
    const { global } = post.state as unknown as { global: object };
    const state = {
      ...post.state,
      global: { ...global, status },
    };
    api.addDocument(driveId, { ...post, state });
    afterChange(postId);
  };
  const hours = () => ({
    slot: api.publication(driveId).slots[0].time,
    posts: posts.map((id, index) =>
      [9, 10].find((hour) => timeOf(id)?.slotAt === monday(index + 1, hour)),
    ),
  });
  return {
    ...{ api, driveId, slotId, run, newPost, posts, room, timeOf },
    ...{ seenWith, slot, later, moveTo, crashAfter, publish, hours },
  };
}

/** What was in memory is gone. */
function restart() {
  forgetRooms();
  forgetSettled();
}

const tables = () => postTables({ relationalDb: testDatabase });
const gone = () => {
  throw new Error("the database is gone");
};
const agree = { slot: "09:00", posts: [9, 9] };

describe("mastheadReplan", () => {
  it("changes a slot, and moves its posts along", async () => {
    const { api, driveId, run, posts, room, timeOf, slot, later, newPost } =
      await planned();
    const other = await newPost(monday(1, 15), false);
    const seen = await later();
    expect(seen).toHaveLength(2);
    await expect(run("mastheadReplan", { slot, seen })).resolves.toBe(true);
    expect(api.publication(driveId).slots).toMatchObject([slot]);
    expect(posts.map(timeOf)).toEqual(
      [1, 2].map((week) => ({ slotAt: monday(week, 10), slotId: slot.id })),
    );
    expect(timeOf(other)?.slotAt).toBe(monday(1, 15));
    const { publication, posts: all } = await room();
    expect(publication!.state.slots).toMatchObject([slot]);
    expect(all.find(({ id }) => id === posts[0])?.state.schedule?.slotAt).toBe(
      monday(1, 10),
    );

    // Their new times are taken now, and the old ones free.
    const late = await newPost();
    await expect(
      run("mastheadSchedule", { postId: late, slotAt: monday(1, 10) }, editor),
    ).rejects.toMatchObject(refusal("SLOT_TAKEN", /slot/));
    await run("mastheadSchedule", { postId: late, slotAt: monday(1) }, editor);
  });

  it("does the same for another time zone, with the other settings", async () => {
    const { api, driveId, run, posts, timeOf, seenWith } = await planned();
    const settings = { timezone: "Europe/London", tagline: "Further west" };
    const seen = await seenWith({ timezone: "Europe/London" });
    await run("mastheadReplan", { settings, seen });
    expect(api.publication(driveId)).toMatchObject(settings);
    const after = Date.parse(timeOf(posts[0])!.slotAt);
    expect(after - Date.parse(monday(1))).toBe(HOUR);
  });

  it("lets those stay that can't move, if the person has seen that", async () => {
    const { run, posts, timeOf, slot, later, newPost } = await planned(1);
    const inTheWay = await newPost(monday(1, 10), false);
    const seen = await later();
    expect(seen).toEqual([{ postId: posts[0], at: monday(1), to: null }]);
    await run("mastheadReplan", { slot, seen });
    expect(timeOf(posts[0])?.slotAt).toBe(monday(1));
    expect(timeOf(inTheWay)?.slotAt).toBe(monday(1, 10));
  });

  it("changes nothing if a post isn't as the person has seen it", async () => {
    const { api, run, posts, slot, later, newPost } = await planned();
    const [first, second] = posts;
    const seen = await later();
    const refused = async (postId: string, message: RegExp) => {
      const before = api.snapshot();
      const error = await run("mastheadReplan", { slot, seen }).catch(
        (thrown: unknown) => thrown,
      );
      expect(error).toMatchObject(refusal("REFUSED", message));
      expect(error).toMatchObject({ extensions: { postId } });
      expect(api.snapshot()).toEqual(before);
    };
    const move = { postId: first, slotAt: monday(5), slotId: slot.id };
    await run("mastheadSchedule", move, editor);
    await refused(first, /another time since you looked/);
    await run("mastheadUnschedule", { postId: first }, editor);
    await refused(first, /no time any more/);
    await run("mastheadSchedule", { ...move, slotAt: monday(1) }, editor);
    const third = await newPost(monday(3));
    await refused(third, /in one of these slots now/);
    await run("mastheadUnschedule", { postId: third }, editor);
    // Its new time is somebody else's by now.
    await newPost(monday(2, 10), false);
    await refused(second, /another time than you saw/);
  });

  it("is for admins, and for one change at a time", async () => {
    const { run, slot, later } = await planned();
    const seen = await later();
    for (const who of [editor, author]) {
      await expect(
        run("mastheadReplan", { slot, seen }, who),
      ).rejects.toMatchObject(refusal("FORBIDDEN", /Only an admin/));
    }
    await expect(
      run("mastheadReplan", { slot, seen }, PEOPLE.stranger),
    ).rejects.toMatchObject(refusal("FORBIDDEN", /can't open/));
    const settings = { timezone: "Europe/London" };
    for (const args of [{ seen }, { slot, settings, seen }]) {
      await expect(run("mastheadReplan", args)).rejects.toMatchObject(
        refusal("INVALID", /either/),
      );
    }
  });

  it("refuses what can't be saved before it moves anything", async () => {
    const { api, run, slot, seenWith } = await planned();
    const before = api.snapshot();
    for (const [args, code] of [
      [{ slot: { ...slot, id: "gone" } }, "SLOT_NOT_FOUND"],
      [{ slot: { ...slot, time: "25:00" } }, "INVALID_TIME"],
      [{ slot: { ...slot, label: "x".repeat(1000) } }, "TOO_MUCH"],
      [{ settings: { timezone: "Mars/Base" } }, "UNKNOWN_TIMEZONE"],
      [
        { settings: { timezone: "Europe/London", slug: "A B" } },
        "INVALID_SLUG",
      ],
    ] as const) {
      await expect(
        run("mastheadReplan", { ...args, seen: await seenWith({}) }),
      ).rejects.toMatchObject({ extensions: { code } });
      expect(api.snapshot()).toEqual(before);
    }
  });

  it("counts once if it is sent twice", async () => {
    const { api, run, slot, later } = await planned();
    const seen = await later();
    await run("mastheadReplan", { slot, seen });
    const after = api.snapshot();
    await expect(run("mastheadReplan", { slot, seen })).resolves.toBe(true);
    expect(api.snapshot()).toEqual(after);
  });

  it("takes everything back if a write fails", async () => {
    for (const failing of [1, 2, 3]) {
      const { api, driveId, run, posts, timeOf, slot, later } = await planned();
      const seen = await later();
      let count = 0;
      api.beforeEveryWrite(() => {
        count++;
        if (count === failing) throw new Error("the database is gone");
      });
      await expect(run("mastheadReplan", { slot, seen })).rejects.toMatchObject(
        refusal("INTERNAL_SERVER_ERROR", /Try again/),
      );
      api.beforeEveryWrite(() => undefined);
      expect(posts.map((id) => timeOf(id)?.slotAt)).toEqual(
        [1, 2].map((week) => monday(week)),
      );
      expect(api.publication(driveId).slots[0].time).toBe("09:00");
      // Nothing is in its way the next time.
      await run("mastheadReplan", { slot, seen });
      expect(timeOf(posts[1])?.slotAt).toBe(monday(2, 10));
    }
  });

  it("is all there or not at all after a crash at any step", async () => {
    const outcomes = new Set<string>();
    for (const isDone of [false, true]) {
      for (const step of [1, 2, 3]) {
        const { api, driveId, run, posts, timeOf, room, slot, later } =
          await planned();
        const seen = await later();
        const goOn = api.stopAt(step, isDone);
        await run("mastheadReplan", { slot, seen }).catch(() => undefined);
        goOn();
        // What was in memory is gone.
        forgetRooms();
        forgetSettled();
        const { publication, posts: all } = await room();
        const hour = Number(publication!.state.slots[0].time.slice(0, 2));
        outcomes.add(`${hour}`);
        const wanted = [1, 2].map((week) => monday(week, hour));
        expect(posts.map((id) => timeOf(id)?.slotAt)).toEqual(wanted);
        expect(api.publication(driveId).slots[0].time).toBe(
          publication!.state.slots[0].time,
        );
        expect(
          posts.map(
            (id) => all.find((post) => post.id === id)?.state.schedule?.slotAt,
          ),
        ).toEqual(wanted);
        // The same call again ends well in any case.
        await run("mastheadReplan", { slot, seen });
        expect(timeOf(posts[0])?.slotAt).toBe(monday(1, 10));
      }
    }
    expect([...outcomes].sort()).toEqual(["10", "9"]);
  });

  it("is settled before anybody changes one of the posts", async () => {
    const { api, run, posts, timeOf, slot, later } = await planned();
    const seen = await later();
    const goOn = api.stopAt(1, true);
    await run("mastheadReplan", { slot, seen }).catch(() => undefined);
    goOn();
    expect(timeOf(posts[0])?.slotAt).toBe(monday(1, 10));
    forgetRooms();
    forgetSettled();
    // The very first call after the start.
    const [postA, postB] = posts;
    await run("mastheadSwapSlots", { postA, postB }, editor);
    expect(posts.map((id) => timeOf(id)?.slotAt)).toEqual([
      ...[monday(2), monday(1)],
    ]);
  });

  it("shows nobody half of it", async () => {
    const { api, run, room, slot, later } = await planned();
    const seen = await later();
    await room();
    const middle: RoomAnswer[] = [];
    api.beforeEveryWrite(async () => {
      middle.push(await room());
    });
    await run("mastheadReplan", { slot, seen });
    expect(middle).toHaveLength(3);
    for (const { publication, posts: all } of middle) {
      expect(publication!.state.slots[0].time).toBe("09:00");
      const times = all.map(({ state }) => state.schedule!.slotAt);
      expect(times.toSorted((a, b) => a.localeCompare(b))).toEqual([
        monday(1),
        monday(2),
      ]);
    }
  });

  describe("if putting it back fails", () => {
    it("tries again, whatever else has changed in the publication", async () => {
      const { api, run, crashAfter, hours, room } = await planned();
      await crashAfter(2);
      expect(hours()).toEqual({ slot: "09:00", posts: [10, 10] });
      // The first call after the start, and one write fails.
      api.beforeNextWrite(gone);
      await run("mastheadUpdateSettings", { tagline: "Every day" });
      restart();
      await room();
      expect(hours()).toEqual(agree);
      expect((await room()).publication!.state.tagline).toBe("Every day");
    });

    it("puts back every post that it can, and tries again without a restart", async () => {
      const { api, run, crashAfter, hours, posts, room } = await planned();
      await crashAfter(2);
      api.beforeEveryWrite((id) => id === posts[0] && gone());
      await room();
      expect(hours()).toEqual({ slot: "09:00", posts: [10, 9] });
      api.beforeEveryWrite(() => undefined);
      // Pages ask all the time, so it isn't tried with every question,
      await room();
      expect(hours().posts).toEqual([10, 9]);
      // but with each change, and after a while.
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 10_000 });
      await room();
      expect(hours()).toEqual(agree);
      await run("mastheadUpdateSettings", { tagline: "Every day" });
    });

    it("refuses until then what belongs to it, and nothing else", async () => {
      const { api, run, crashAfter, hours, posts, newPost, ...rest } =
        await planned();
      const { slot, slotId, moveTo } = rest;
      const [first, second] = posts;
      const other = await newPost(monday(5), false);
      await crashAfter(2);
      api.beforeEveryWrite((id) => id === first && gone());
      const [at, moved] = [monday(1), monday(1, 10)];
      const before = api.snapshot();
      for (const [name, args] of [
        ["mastheadSaveSlot", { ...slot, time: "11:00" }],
        ["mastheadSaveSlot", { weekday: 3, time: "11:00" }],
        ["mastheadRemoveSlot", { id: slotId }],
        ["mastheadReplan", { slot, seen: [] }],
        ["mastheadUpdateSettings", { timezone: "Europe/London" }],
        ["mastheadSchedule", { postId: first, slotAt: monday(4) }],
        ["mastheadSchedule", { postId: second, slotAt: monday(4) }],
        ["mastheadUnschedule", { postId: first }],
        ["mastheadPublishNow", { postId: first }],
        ["mastheadSwapSlots", { postA: other, postB: first }],
        // The time that it had, and the one that it has.
        ["mastheadSchedule", { postId: other, slotAt: at }],
        ["mastheadSchedule", { postId: other, slotAt: moved }],
      ] as const) {
        const { id: _, ...withoutId } = args as { id?: string };
        const isOther = name === "mastheadSaveSlot" && !("id" in args);
        await expect(
          run(name, isOther ? withoutId : args),
          `${name} ${JSON.stringify(args)}`,
        ).rejects.toMatchObject(refusal("BUSY", /change of the slots/));
      }
      const after = api.snapshot();
      // Only the second post is back where it was.
      expect(hours()).toEqual({ slot: "09:00", posts: [10, 9] });
      expect(after.grants).toEqual(before.grants);

      const settings = { tagline: "On", timezone: "Europe/Berlin" };
      await run("mastheadUpdateSettings", settings);
      await run("mastheadSavePreset", { name: "None", destinations: [] });
      await run("mastheadSchedule", { postId: other, slotAt: monday(6) });
      await newPost(monday(7));

      api.beforeEveryWrite(() => undefined);
      await run("mastheadUpdateSettings", settings);
      expect(hours()).toEqual(agree);
      await moveTo("10:00");
      expect(hours()).toEqual({ slot: "10:00", posts: [10, 10] });
    });

    it("leaves a post that is going out where it is, and tells admins which", async () => {
      const { run, crashAfter, publish, hours, posts, room, moveTo } =
        await planned();
      await crashAfter(2);
      publish(posts[0]);
      await room();
      // It holds up nobody.
      expect(hours()).toEqual({ slot: "09:00", posts: [10, 9] });
      const warningFor = async (who: string) =>
        (await run<RoomAnswer>("mastheadRoom", {}, who)).around!.warning;
      const day = new Intl.DateTimeFormat("en-GB", {
        ...({ dateStyle: "long", timeZone: "Europe/Berlin" } as const),
      }).format(new Date(monday(1)));
      const words = `“News” (${day} at 10:00)`;
      expect(await warningFor(admin)).toContain(words);
      for (const who of [editor, author]) {
        expect(await warningFor(who)).toBeNull();
      }
      restart();
      expect(await warningFor(admin)).toContain(words);
      // Slots can change again.
      await moveTo("10:00");
      expect(hours()).toEqual({ slot: "10:00", posts: [10, 10] });

      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 8 * 24 * HOUR });
      expect(await warningFor(admin)).toBeNull();
    });

    it("tells admins again if the same post stays behind a second time", async () => {
      const { run, crashAfter, publish, hours, posts, room, moveTo } =
        await planned();
      const [first, second] = posts;
      const warning = async () => (await room()).around!.warning;
      await crashAfter(2);
      publish(second);
      expect(await warning()).toContain("at 10:00");
      // Nothing of it went out after all, and everything is right again.
      publish(second, "DRAFT");
      await moveTo("10:00");
      await moveTo("09:00");
      expect(hours()).toEqual(agree);
      // Then only the other one moves.
      await run("mastheadUnschedule", { postId: first });
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 8 * 24 * HOUR });
      expect(await warning()).toBeNull();
      await run("mastheadUpdateSettings", { tagline: "A week later" });

      await crashAfter(1);
      publish(second);
      expect(await warning()).toContain("at 10:00");
    });
  });

  it("goes on with later ones if only its note stays", async () => {
    const { moveTo, hours, api, driveId, run } = await planned();
    const db = await tables();
    const spy = vi.spyOn(db, "deleteFrom").mockImplementationOnce(gone);
    // All is done, so nobody is told.
    await expect(moveTo("10:00")).resolves.toBe(true);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect(log).toHaveBeenCalledOnce();
    expect(hours()).toEqual({ slot: "10:00", posts: [10, 10] });
    for (const time of ["11:00", "12:00", "09:00"]) {
      await expect(moveTo(time)).resolves.toBe(true);
      expect(api.publication(driveId).slots[0].time).toBe(time);
    }
    expect(hours()).toEqual(agree);
    await run("mastheadSaveSlot", { weekday: 2, time: "09:00" });
  });

  it("goes on with later ones if one failed before it began", async () => {
    const { moveTo, hours } = await planned();
    const hold = vi.spyOn(Room.prototype, "hold");
    hold.mockRejectedValueOnce(new Error("it can't be read"));
    await expect(moveTo("10:00")).rejects.toMatchObject(
      refusal("INTERNAL_SERVER_ERROR", /Try again/),
    );
    hold.mockRestore();
    expect(hours()).toEqual(agree);
    const db = await tables();
    const insert = db.insertInto.bind(db);
    const spy = vi.spyOn(db, "insertInto");
    spy.mockImplementation((table) =>
      (table as string) === "replans" ? gone() : insert(table),
    );
    await expect(moveTo("10:00")).rejects.toThrow();
    spy.mockRestore();
    expect(hours()).toEqual(agree);
    await expect(moveTo("10:00")).resolves.toBe(true);
    expect(hours()).toEqual({ slot: "10:00", posts: [10, 10] });
  });

  it("takes only a slot that is there", async () => {
    const { run, slot, later } = await planned();
    const { id: _, ...unnamed } = slot;
    const seen = await later();
    await expect(
      run("mastheadReplan", { slot: unnamed, seen }),
    ).rejects.toThrow(/id/);
  });
});
