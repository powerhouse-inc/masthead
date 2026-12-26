import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { relationalTries, triesInMemory, type Tries } from "./tries.js";

const db = createTestRelationalDb();
afterAll(() => db.destroy());

describe.each<[string, () => Tries]>([
  ["in the database", () => relationalTries(db)],
  ["in memory", triesInMemory],
])("the notes of all tries, %s", (_where, make) => {
  it("count the runs of each delivery, from its first try on", async () => {
    const tries = make();
    expect(await tries.runsOf("one", "d1")).toBeUndefined();
    // One that wasn't there from the first try on stays unknown.
    await tries.began("one", "d1", 1);
    expect(await tries.runsOf("one", "d1")).toBeUndefined();

    await tries.expect("one", "d1", 0);
    expect(await tries.runsOf("one", "d1")).toBe(0);
    await tries.began("one", "d1", 2);
    // A later send doesn't make it look new.
    await tries.expect("one", "d1", 0);
    expect(await tries.runsOf("one", "d1")).toBe(2);
    // Of this one, somebody else has begun a run before.
    await tries.expect("one", "d3", 1);
    expect(await tries.runsOf("one", "d3")).toBe(1);
    expect(await tries.runsOf("two", "d1")).toBeUndefined();
    expect(await tries.runsOf("one", "d2")).toBeUndefined();
  });
});
