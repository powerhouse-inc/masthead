import { postTables } from "../post-tables.js";
import { PEOPLE, testDatabase } from "../testing.js";
import { settleSwap, settleSwaps } from "./swaps.js";
import { createWorld, day, type World } from "./testing.js";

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

  it("is over once somebody has given one of them another time", async () => {
    await cutInHalf();
    await world.schedule(ids[1], day("11:00"));
    await world.at("10:00", ids[0]);
    expect(world.stateOf(ids[0]).status).toBe("PUBLISHED");
    expect(times()[1]).toBe(day("11:00"));
    expect(await swaps()).toEqual([]);
  });
});
