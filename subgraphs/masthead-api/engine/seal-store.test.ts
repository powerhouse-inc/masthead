import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { relationalSealKeys } from "./seal-store.js";

let db: IRelationalDb;
beforeEach(() => {
  db = createTestRelationalDb();
});
afterEach(() => db.destroy());

const channel = (channelId: string, publicationId = "daily") => ({
  channelId,
  publicationId,
});

describe("the table of seal keys", () => {
  it("keeps one key for each channel, also for the next process", async () => {
    const keys = relationalSealKeys(db);
    expect(await keys.get("one")).toBeUndefined();
    await keys.set(channel("one"), "a");
    await keys.set(channel("one"), "b");
    await keys.set(channel("two"), "c");
    const again = relationalSealKeys(db);
    expect(await again.channels()).toEqual(
      expect.arrayContaining([channel("one"), channel("two")]),
    );
    expect(await again.get("one")).toBe("b");
    await again.remove("one");
    expect(await keys.get("one")).toBeUndefined();
    expect(await keys.get("two")).toBe("c");
    expect(await keys.channels()).toEqual([channel("two")]);
  });

  it("is there again once the database is", async () => {
    const create = vi
      .spyOn(db, "createNamespace")
      .mockRejectedValueOnce(new Error("the database is starting"));
    const keys = relationalSealKeys(db);
    await expect(keys.get("one")).rejects.toThrow(/starting/);
    await keys.set(channel("one"), "a");
    expect(await keys.get("one")).toBe("a");
    expect(create).toHaveBeenCalledTimes(2);
  });
});
