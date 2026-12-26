import { describe, expect, it } from "vitest";
import { DAYS_KEPT, personIsHere, personLeft } from "./sign-out.js";

const DAY = 24 * 3_600_000;
const nobodyElse = () => Promise.resolve(false);

function storageWith(...keys: string[]) {
  const items = new Map(keys.map((key) => [key, "{}"]));
  const storage: Storage = {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, value),
  };
  const keysOf = () =>
    [...items.keys()].filter((key) => key !== "masthead:left").toSorted();
  return { storage, items, keysOf };
}

const NOOR = [
  "masthead:last-post:p:noor",
  "masthead:made:p:noor",
  "masthead:no-address:p:noor",
  "masthead:tray:p:noor",
  "masthead:words:p:noor:kettle:s1",
  "masthead:words:p:noor:kettle%2Fnote:s1",
];
const DARIO = ["masthead:tray:p:dario", "masthead:words:p:dario:kettle:s2"];
const DEVICE = ["masthead:letters", "ph:theme"];

describe("what stays on a device after somebody has signed out", () => {
  it("is all theirs for seven days, and then nothing", async () => {
    const { storage, keysOf } = storageWith(...NOOR, ...DARIO, ...DEVICE);
    const all = keysOf();
    personLeft(storage, "noor", 0);
    await personIsHere(storage, "dario", DAYS_KEPT * DAY - 1, nobodyElse);
    expect(keysOf()).toEqual(all);
    await personIsHere(storage, "dario", DAYS_KEPT * DAY + 1, nobodyElse);
    expect(keysOf()).toEqual([...DARIO, ...DEVICE].toSorted());
  });

  it("is there for them if they come back in time, however often", async () => {
    const { storage, items, keysOf } = storageWith(...NOOR);
    personLeft(storage, "noor", 0);
    await personIsHere(storage, "noor", 6 * DAY, nobodyElse);
    expect(items.has("masthead:left")).toBe(false);
    // The days count from the last time that they left.
    personLeft(storage, "noor", 7 * DAY);
    await personIsHere(storage, "noor", 13 * DAY, nobodyElse);
    expect(keysOf()).toEqual(NOOR.toSorted());
    personLeft(storage, "noor", 13 * DAY);
    personLeft(storage, "noor", 19 * DAY);
    await personIsHere(storage, "noor", 21 * DAY, nobodyElse);
    expect(keysOf()).toEqual([]);
  });

  it("counts from when somebody else is seen, if nobody saw them leave", async () => {
    const { storage, keysOf } = storageWith(...NOOR, ...DARIO);
    await personIsHere(storage, "dario", 100 * DAY, nobodyElse);
    expect(keysOf()).toHaveLength(8);
    await personIsHere(storage, "dario", 106 * DAY, nobodyElse);
    expect(keysOf()).toHaveLength(8);
    await personIsHere(storage, "dario", 108 * DAY, nobodyElse);
    expect(keysOf()).toEqual(DARIO.toSorted());
  });

  it("never goes for somebody who stays signed in", async () => {
    const { storage, keysOf } = storageWith(...NOOR);
    await personIsHere(storage, "noor", 0, nobodyElse);
    await personIsHere(storage, "noor", 300 * DAY, nobodyElse);
    expect(keysOf()).toEqual(NOOR.toSorted());
  });

  it("doesn't go while a page of theirs is open, or with a broken note of it", async () => {
    const { storage, items, keysOf } = storageWith(...NOOR);
    personLeft(storage, "noor", 0);
    const isAlive = (page: string) => Promise.resolve(page === "s1");
    await personIsHere(storage, "dario", 9 * DAY, isAlive);
    expect(keysOf()).toEqual(NOOR.slice(4).toSorted());
    items.set("masthead:left", "{broken");
    await personIsHere(storage, "dario", 9 * DAY, nobodyElse);
    expect(keysOf()).toHaveLength(2);
  });

  it("knows people whose id has a colon", async () => {
    const id = "did:pkh:0x1";
    const { storage, keysOf } = storageWith(
      `masthead:tray:p:${id}`,
      `masthead:words:p:${encodeURIComponent(id)}:kettle:s1`,
    );
    personLeft(storage, id, 0);
    await personIsHere(storage, id, 1 * DAY, nobodyElse);
    expect(keysOf()).toHaveLength(2);
    personLeft(storage, id, 0);
    await personIsHere(storage, "dario", 8 * DAY, nobodyElse);
    expect(keysOf()).toEqual([]);
  });
});
