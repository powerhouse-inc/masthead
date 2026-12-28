import { postTables } from "../post-tables.js";
import { PEOPLE, testDatabase } from "../testing.js";
import { switchboard } from "../permissions/switchboard.js";
import { settleSwap, settleSwaps } from "./swaps.js";
import { createWorld, day, unsettledRead, type World } from "./testing.js";

let world: World;
let x: string;
let ids: [string, string];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
  world = await createWorld();
  x = await world.channel("x");
  const db = await postTables({ relationalDb: testDatabase });
  world.parts.settleSwap = (id, publication) => settleSwap(db, id, publication);
  const post = (time: string) =>
    world.post({ to: [[x, "POST"]], slotAt: day(time) });
  ids = [await post("09:00"), await post("10:00")];
});
afterEach(() => vi.useRealTimers());

/** The Switchboard stops between the two changes of a swap. */
async function cutInHalf() {
  let writes = 0;
  world.api.beforeEveryWrite(() => {
    if (++writes > 1) throw new Error("the process is gone");
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const [postA, postB] = ids;
  await expect(
    world.api.run("mastheadSwapSlots", { postA, postB }, PEOPLE.editor),
  ).rejects.toThrow();
  log.mockRestore();
  world.api.beforeEveryWrite(() => {});
  expect(times()).toEqual([day("10:00"), day("10:00")]);
}
const times = () => ids.map((id) => world.stateOf(id).schedule?.slotAt);
const swaps = async () => {
  const db = await postTables({ relationalDb: testDatabase });
  const rows = await db.selectFrom("swaps").selectAll().execute();
  return rows.filter(({ post_a }) => post_a === ids[0]);
};

describe("a swap that was cut in half", () => {
  it("is finished at the start", async () => {
    await cutInHalf();
    await settleSwaps(await postTables({ relationalDb: testDatabase }));
    expect(times()).toEqual([day("10:00"), day("09:00")]);
    expect(await swaps()).toEqual([]);
  });

  it("is finished before either of the two goes out", async () => {
    for (const which of [0, 1]) {
      await cutInHalf();
      await world.at("10:00", ids[which]);
      expect(times()).toEqual([day("10:00"), day("09:00")]);
      // Back to the beginning, for the other one.
      await world.schedule(ids[0], day("09:00"));
      await world.schedule(ids[1], day("10:00"));
      world.clock("08:00");
    }
    expect(world.engine.arrived).toEqual([]);
  });

  it("takes a time away as well as it gives one", async () => {
    ids[0] = await world.post({ to: [[x, "POST"]], slotAt: null });
    await cutInHalf();
    await world.at("10:00", ids[1]);
    expect(times()).toEqual([day("10:00"), undefined]);
  });

  it("holds both back if the time is gone, until a person has decided", async () => {
    const { driveId } = world;
    const slot = { driveId, weekday: 1, time: "10:00" };
    const slotId = await world.api.run("mastheadSaveSlot", slot, PEOPLE.admin);
    await cutInHalf();
    // In Berlin, that is 9 o'clock here.
    const other = await world.post({ to: [[x, "POST"]], slotAt: null });
    const plan = { postId: other, slotAt: day("09:00"), slotId };
    await world.api.run("mastheadSchedule", plan, PEOPLE.editor);
    for (const id of ids) {
      await world.at("10:00", id);
      expect((await world.ledger.held(id))?.reason).toMatch(
        /both have the same/,
      );
    }
    expect(world.engine.arrived).toEqual([]);
    await world.schedule(ids[0], day("10:30"));
    await world.at("10:01", ids[1]);
    expect(world.stateOf(ids[1]).status).toBe("PUBLISHED");
    expect(await world.ledger.held(ids[1])).toBeUndefined();
  });

  it.each([
    ["the first", 0, "can't be found"],
    ["the second", 1, "can't be found"],
    ["the first", 0, "is shown as it was"],
    ["the second", 1, "is shown as it was"],
  ])(
    "holds the other one back while %s one (%i) %s for a moment",
    async (_which, which, how) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const { read } = switchboard().client;
      if (which === 1) await world.schedule(ids[1], day("11:00"));
      const [before] = await read.getMany([ids[which]]);
      if (which === 1) await world.schedule(ids[1], day("10:00"));
      await cutInHalf();
      const isOlder = how === "is shown as it was";
      const isRead = unsettledRead(ids[which], isOlder ? before : undefined);
      await settleSwaps(await postTables({ relationalDb: testDatabase }));
      expect(await swaps()).toHaveLength(1);
      const other = ids[1 - which];
      await world.at("10:00", other);
      expect(world.engine.tries).toEqual([]);
      expect(await world.ledger.held(other)).toMatchObject({
        ...{ passes: true, reason: expect.stringMatching(/swapped/) as string },
      });
      isRead();
      await world.at("10:01", other);
      expect(times()).toEqual([day("10:00"), day("09:00")]);
      expect(await swaps()).toEqual([]);
      log.mockRestore();
    },
  );

  it("waits for nobody once a person has given the post another time", async () => {
    await cutInHalf();
    await world.schedule(ids[0], day("10:30"));
    const isRead = unsettledRead(ids[1]);
    await world.at("10:30", ids[0]);
    isRead();
    expect(world.stateOf(ids[0]).status).toBe("PUBLISHED");
  });

  it("is over once somebody has given one of them another time", async () => {
    await cutInHalf();
    await world.schedule(ids[1], day("11:00"));
    await world.at("10:00", ids[0]);
    expect(world.stateOf(ids[0]).status).toBe("PUBLISHED");
    expect(times()[1]).toBe(day("11:00"));
    expect(await swaps()).toEqual([]);
  });
});
