import { describe, expect, it } from "vitest";
import type { Kept } from "./draft.js";
import { forgetPeople } from "../../lib/sign-out.js";
import { createKeeper, forgetOthers } from "./keeper.js";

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
    expect(await second.older("kettle")).toEqual([]);
    alive.delete("a");
    const [old] = await second.older("kettle");
    expect(old.kept.title).toBe("Mine");
    expect(await second.older("tram")).toEqual([]);
    // Its own words don't take the place of the old ones.
    second.keep("kettle", kept("New"));
    second.keep("kettle", null);
    expect(await second.older("kettle")).toHaveLength(1);
    second.forget(old.key);
    expect(await second.older("kettle")).toEqual([]);
  });

  it("shows nobody the words of another person", async () => {
    const { alive, page } = device();
    page("a", "dario").keep("kettle", kept("Dario’s"));
    alive.delete("a");
    expect(await page("b", "noor").older("kettle")).toEqual([]);
  });

  it("is empty after somebody has signed out", async () => {
    const { items, storage, alive, page } = device();
    items.set("ph:theme", "dark");
    items.set("masthead:letters", "off");
    items.set("masthead:tray:putright:noor", "{}");
    page("a").keep("kettle", kept("Mine"));
    forgetPeople(storage);
    expect([...items.keys()]).toEqual(["ph:theme", "masthead:letters"]);
    // Somebody else had signed in here, and their page is gone.
    page("a", "dario").keep("kettle", kept("Dario’s"));
    page("b", "mika").keep("kettle", kept("Mika’s"));
    alive.delete("a");
    await forgetOthers(storage, "noor", (one) =>
      Promise.resolve(alive.has(one)),
    );
    expect([...items.keys()].filter((key) => /dario/.test(key))).toEqual([]);
    expect([...items.keys()].filter((key) => /mika/.test(key))).toHaveLength(1);
  });

  it("does without a storage that is full or broken", async () => {
    const { storage, items, page } = device();
    items.set("masthead:words:put%3Aright:noor:kettle:x", "{broken");
    const keeper = page("a");
    storage.setItem = () => {
      throw new DOMException("Full", "QuotaExceededError");
    };
    expect(keeper.keep("kettle", kept("Mine"))).toBe(false);
    expect(await keeper.older("kettle")).toEqual([]);
  });
});
