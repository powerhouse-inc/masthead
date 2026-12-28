/**
 * A change of the slots that broke off is taken back. Until then its posts have
 * times that nobody has decided, and none of them goes out by those.
 */
import { Post } from "../../../document-models/post/index.js";
import { PEOPLE, testDatabase } from "../testing.js";
import { postTables } from "../post-tables.js";
import { erase } from "../permissions/by-id.js";
import { switchboard } from "../permissions/switchboard.js";
import type { RoomAnswer } from "../../../lib/page-copy.js";
import { clockText, forgetSettled } from "../replans.js";
import { settleSwap, settleSwaps } from "./swaps.js";
import { createWorld, day, unsettledRead, type World } from "./testing.js";

const { admin, editor } = PEOPLE;
let world: World;
let x: string;
let slotId: string;
const gone = () => {
  throw new Error("the database is gone");
};
const run = <T>(name: string, args: object, who: string = admin) =>
  world.api.run<T>(name, { driveId: world.driveId, ...args }, who);
const slotAt = (id: string) => world.stateOf(id).schedule?.slotAt;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
  vi.spyOn(console, "error").mockImplementation(() => {});
  world = await createWorld();
  x = await world.channel("x");
  await run("mastheadUpdateSettings", { timezone: "UTC" });
  slotId = await run<string>("mastheadSaveSlot", {
    ...{ weekday: 1, time: "12:00" },
  });
});
afterEach(() => {
  world.api.beforeEveryWrite(() => {});
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const later = (time: string, weeks: number) =>
  new Date(Date.parse(time) + weeks * 7 * 86_400_000).toISOString();

/** An approved post in the slot, at noon, or so many weeks later. */
async function planned(weeks = 0): Promise<string> {
  const id = await world.post({ to: [[x, "POST"]], slotAt: null });
  const time = { slotAt: later(day("12:00"), weeks), slotId };
  await run("mastheadSchedule", { postId: id, ...time }, editor);
  return id;
}
/** The slot moves to ten. The post has that time already when all stops. */
async function breaksOff(id: string): Promise<void> {
  const slot = { id: slotId, weekday: 1, time: "10:00" };
  const seen = [{ postId: id, at: day("12:00"), to: day("10:00") }];
  const goOn = world.api.stopAt(1, true);
  await run("mastheadReplan", { slot, seen }).catch(() => undefined);
  goOn();
  forgetSettled();
  world.restart();
  expect(slotAt(id)).toBe(day("10:00"));
}

it("a post gets its own time back before it could go out at the other one", async () => {
  const id = await planned();
  await breaksOff(id);
  await world.at("10:00", id);
  expect(world.engine.tries).toEqual([]);
  expect(slotAt(id)).toBe(day("12:00"));
  await world.at("12:00", id);
  expect(world.engine.arrived).toHaveLength(1);
});

it("no post goes out at a time that is about to be taken back, and admins see why", async () => {
  const id = await planned();
  const other = await world.post({ to: [[x, "POST"]], slotAt: day("09:55") });
  await breaksOff(id);
  world.api.beforeEveryWrite((written) => written === id && gone());
  const next = await world.at("10:00", id);
  expect(world.engine.tries).toEqual([]);
  expect(world.stateOf(id).status).toBe("APPROVED");
  // Asked again soon, and nobody has to do anything for that.
  expect(next).toBeLessThanOrEqual(Date.parse(day("10:01")));
  expect(await run("mastheadHeld", {})).toMatchObject([
    {
      ...{ postId: id, passes: true },
      reason: expect.stringMatching(/change of the slots/) as string,
    },
  ]);
  // It holds up nothing else.
  await world.at("10:00", other);
  expect(world.engine.arrived).toHaveLength(1);

  world.api.beforeEveryWrite(() => {});
  await world.at("10:02", id);
  expect(slotAt(id)).toBe(day("12:00"));
  expect(await run("mastheadHeld", {})).toEqual([]);
  expect(world.engine.arrived).toHaveLength(1);
  await world.at("12:00", id);
  expect(world.engine.arrived).toHaveLength(2);
});

it("nothing goes while the publication can't be found, and what broke off isn't forgotten", async () => {
  const id = await planned();
  await breaksOff(id);
  const { read } = switchboard().client;
  const search = vi.spyOn(read, "find");
  search.mockResolvedValue({ results: [] } as never);
  await world.at("09:00", id);
  search.mockRestore();
  await world.at("10:00", id);
  expect(world.engine.tries).toEqual([]);
  expect(slotAt(id)).toBe(day("12:00"));
});

const documentOf = async (id: string) =>
  (await switchboard().client.read.getMany([id]))[0];

describe("a post that the reactor doesn't show as it is", () => {
  it.each(["not at all", "as it was before"])(
    "%s, stays noted and held until it has its own time back",
    async (how) => {
      const id = await planned();
      const second = await planned(1);
      const before = await documentOf(id);
      const slot = { id: slotId, weekday: 1, time: "10:00" };
      const seen = [id, second].map((postId, weeks) => ({
        ...{ postId, at: later(day("12:00"), weeks) },
        to: later(day("10:00"), weeks),
      }));
      const goOn = world.api.stopAt(2, true);
      await run("mastheadReplan", { slot, seen }).catch(() => undefined);
      goOn();
      forgetSettled();
      world.restart();
      const isOlder = how === "as it was before";
      const isRead = unsettledRead(id, isOlder ? before : undefined);
      await world.at("09:00", second);
      // The other one doesn't wait for it.
      expect(slotAt(second)).toBe(later(day("12:00"), 1));
      const warning = async (who: string) =>
        (await run<RoomAnswer>("mastheadRoom", {}, who)).around!.warning;
      expect(await warning(admin)).toBeNull();
      world.clock("09:06");
      expect(await warning(admin)).toMatch(/change of the slots broke off/);
      expect(await warning(editor)).toBeNull();
      isRead();

      // Found again, but it can't be written yet.
      world.api.beforeEveryWrite((written) => written === id && gone());
      await world.at("10:00", id);
      expect(world.engine.tries).toEqual([]);
      expect(await run("mastheadHeld", {})).toMatchObject([{ postId: id }]);
      world.api.beforeEveryWrite(() => {});
      await world.at("10:01", id);
      expect(slotAt(id)).toBe(day("12:00"));
      expect(world.engine.tries).toEqual([]);
      expect(await warning(admin)).toBeNull();
    },
  );

  it("is noted no longer once it is deleted", async () => {
    const id = await planned();
    await breaksOff(id);
    await erase(id);
    // Nobody can change a slot while anything is noted.
    await run("mastheadSaveSlot", { id: slotId, weekday: 1, time: "14:00" });
    const { slots } = world.api.publication(world.driveId);
    expect(slots.map(({ time }) => time)).toEqual(["14:00"]);
  });

  it("isn't left behind by the change itself", async () => {
    const id = await planned();
    const db = await postTables({ relationalDb: testDatabase });
    const { read } = switchboard().client;
    const real = read.getMany.bind(read) as (
      ...args: unknown[]
    ) => Promise<never[]>;
    let isLost = false;
    // Every check before finds it, and the one that is to move it doesn't.
    vi.spyOn(read, "getMany").mockImplementation(
      async (...args: [string[]]) => {
        const notes = await db
          .selectFrom("replans")
          .selectAll()
          .where("publication_id", "=", world.publicationId)
          .execute();
        if (!isLost && notes.length > 0 && args[0].includes(id)) {
          isLost = true;
          return [];
        }
        return real(...args);
      },
    );
    const slot = { id: slotId, weekday: 1, time: "10:00" };
    const seen = [{ postId: id, at: day("12:00"), to: day("10:00") }];
    await expect(run("mastheadReplan", { slot, seen })).rejects.toThrow();
    expect(isLost).toBe(true);
    expect(slotAt(id)).toBe(day("12:00"));
    const { slots } = world.api.publication(world.driveId);
    expect(slots.map(({ time }) => time)).toEqual(["12:00"]);
  });
});

it("a change of the slots that is done isn't taken back by an older state of the publication", async () => {
  const id = await planned();
  const before = await documentOf(world.publicationId);
  const slot = { id: slotId, weekday: 1, time: "10:00" };
  const seen = [{ postId: id, at: day("12:00"), to: day("10:00") }];
  await run("mastheadReplan", { slot, seen });
  // As if it had stopped before its note was gone.
  const db = await postTables({ relationalDb: testDatabase });
  const time = { slotAt: day("12:00"), slotId };
  const moves = [
    { postId: id, from: time, to: { ...time, slotAt: day("10:00") } },
  ];
  await db
    .insertInto("replans")
    .values({
      ...{ publication_id: world.publicationId, by_id: admin },
      clock: clockText(world.api.publication(world.driveId)),
      moves: JSON.stringify(moves),
    })
    .execute();
  forgetSettled();
  world.restart();
  const { read } = switchboard().client;
  const search = vi.spyOn(read, "find");
  search.mockResolvedValue({ results: [before] } as never);
  const isRead = unsettledRead(world.publicationId, before);
  await world.at("09:00", id).catch(() => undefined);
  search.mockRestore();
  isRead();
  expect(slotAt(id)).toBe(day("10:00"));
});

it("a swap that was cut in half isn't finished with a time that is being taken back", async () => {
  const db = await postTables({ relationalDb: testDatabase });
  world.parts.settleSwap = (id, publication) => settleSwap(db, id, publication);
  const id = await planned();
  const other = await world.post({ to: [[x, "POST"]], slotAt: day("14:00") });
  await breaksOff(id);
  // As if a swap from the same moment had only its first change.
  await db
    .insertInto("swaps")
    .values({
      ...{ post_a: other, post_b: id, by_id: editor },
      first: JSON.stringify({ slotAt: day("14:00"), slotId: null }),
      second: JSON.stringify({ slotAt: day("10:00"), slotId }),
    })
    .execute();
  await world.api.write(
    other,
    Post.actions.schedule({
      ...{ slotAt: day("10:00"), slotId, by: { id: editor } },
      at: new Date().toISOString(),
    }),
  );
  world.api.beforeEveryWrite((written) => written === id && gone());
  await settleSwaps(db);
  await world.at("10:00", other);
  expect(slotAt(id)).toBe(day("10:00"));
  expect(world.engine.tries).toEqual([]);
});
