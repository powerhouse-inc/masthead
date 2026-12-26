/** Slots that change together with their posts: all of it or nothing. */
import { Post } from "../../document-models/post/index.js";
import { clockOf, plannedIn, seenIn } from "../../lib/planned.js";
import { rulesOf } from "../../lib/publication.js";
import { replanned } from "../../lib/replan.js";
import type { RoomAnswer } from "../../lib/page-copy.js";
import { forgetSettled } from "./replans.js";
import { forgetRooms } from "./room/rooms.js";
import { furnished, PEOPLE, refusal } from "./testing.js";

const { admin, editor, author } = PEOPLE;
const HOUR = 3_600_000;
const log = vi.spyOn(console, "error").mockImplementation(() => {});
afterEach(() => log.mockClear());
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
  const { api, driveId, slotId } = await furnished();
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
  /** Mondays at ten instead. */
  const slot = { id: slotId, weekday: 1, time: "10:00" };
  const later = () =>
    seenWith({ slots: [{ ...slot, label: null, presetId: null }] });
  return {
    ...{ api, driveId, slotId, run, newPost, posts, room, timeOf },
    ...{ seenWith, slot, later },
  };
}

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
});
