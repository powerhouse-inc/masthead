/**
 * A change of the slots that broke off is taken back. Until then its posts have
 * times that nobody has decided, and none of them goes out by those.
 */
import { Post } from "../../../document-models/post/index.js";
import { PEOPLE, testDatabase } from "../testing.js";
import { postTables } from "../post-tables.js";
import { switchboard } from "../permissions/switchboard.js";
import { forgetSettled } from "../replans.js";
import { settleSwap, settleSwaps } from "./swaps.js";
import { createWorld, day, type World } from "./testing.js";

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

/** An approved post in the slot, at noon. */
async function planned(): Promise<string> {
  const id = await world.post({ to: [[x, "POST"]], slotAt: null });
  const time = { slotAt: day("12:00"), slotId };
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
