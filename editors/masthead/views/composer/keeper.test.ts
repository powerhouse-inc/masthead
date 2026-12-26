import { describe, expect, it } from "vitest";
import type { Kept } from "./draft.js";
import { createKeeper } from "./keeper.js";

const kept = (title: string): Kept => ({
  at: 1,
  title,
  mine: { title },
  base: { title: "" },
  sent: {},
  leftovers: [],
});

/** A device with several pages, of which some have crashed. */
function device() {
  const items = new Map<string, string>();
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
  const alive = new Set<string>();
  const page = (session: string, personId = "noor") => {
    alive.add(session);
    return createKeeper({
      storage,
      publicationId: "put:right",
      personId,
      session,
      isAlive: (other) => Promise.resolve(alive.has(other)),
    });
  };
  return { items, storage, alive, page };
}

describe("what the device keeps", () => {
  it("offers the words of a page that is gone, never of one that is open", async () => {
    const { alive, page } = device();
    const first = page("a");
    first.keep("kettle", kept("Mine"));
    const second = page("b");
    expect(await second.all()).toEqual([]);
    alive.delete("a");
    const [old] = await second.all();
    expect(old.kept.title).toBe("Mine");
    expect(old.postId).toBe("kettle");
    // Its own words don't take the place of the old ones.
    second.keep("kettle", kept("New"));
    second.keep("kettle", null);
    expect(await second.all()).toHaveLength(1);
    second.forget(old);
    expect(await second.all()).toEqual([]);
  });

  it("shows nobody the words of another person", async () => {
    const { alive, page } = device();
    page("a", "dario").keep("kettle", kept("Dario’s"));
    alive.delete("a");
    expect(await page("b", "noor").all()).toEqual([]);
  });

  it("comes back after an Undo, also if there is no room for it by then", async () => {
    const { storage, alive, page } = device();
    page("a").keep("kettle", kept("Mine"));
    alive.delete("a");
    const keeper = page("b");
    const [old] = await keeper.all();
    const back = keeper.forget(old);
    expect(await keeper.all()).toEqual([]);
    storage.setItem = () => {
      throw new DOMException("Full", "QuotaExceededError");
    };
    back();
    expect(await keeper.all()).toMatchObject([{ kept: { title: "Mine" } }]);
    keeper.forget((await keeper.all())[0]);
    expect(await keeper.all()).toEqual([]);
  });

  it("does without a storage that is full or broken", async () => {
    const { storage, items, page } = device();
    items.set("masthead:words:put%3Aright:noor:kettle:x", "{broken");
    const keeper = page("a");
    storage.setItem = () => {
      throw new DOMException("Full", "QuotaExceededError");
    };
    expect(keeper.keep("kettle", kept("Mine"))).toBe(false);
    expect(await keeper.all()).toEqual([]);
  });
});
