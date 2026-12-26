import { describe, expect, it } from "vitest";
import { roomFor } from "../dev/testing.js";
import { createKeeper } from "../views/composer/keeper.js";
import { openDraft } from "./new-draft.js";
import { placeIn } from "./place.js";
import { begunIn, createTray, putDraft, type TrayStore } from "./tray.js";

const { room } = roomFor("noor");

/** A tab or a device, that can be full. */
function shelf() {
  const items = new Map<string, string>();
  const state = { isFull: false };
  const storage: Storage = {
    get length() {
      return items.size;
    },
    key: (index) => [...items.keys()].at(index) ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem(key, value) {
      if (state.isFull) throw new DOMException("Full", "QuotaExceededError");
      items.set(key, value);
    },
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
  };
  return { items, state, storage };
}

function browser() {
  const device = shelf();
  const alive = new Set<string>();
  /** Without a tab of its own it is a reload of that one. */
  const open = async (session: string, tab = shelf(), personId = "noor") => {
    alive.add(session);
    const keeper = createKeeper({
      storage: device.storage,
      publicationId: "putright",
      personId,
      session,
      isAlive: (other) => Promise.resolve(alive.has(other)),
    });
    const tray = createTray(tab.storage, "tray", keeper.small("new", "tray"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    return { tray, tab, close: () => void alive.delete(session) };
  };
  return { device, open };
}
const begun = (title: string) => {
  const place = placeIn("#/new");
  const { draft } = openDraft({ place, kept: null, last: null, room });
  return { ...draft, title };
};
const titles = ({ get }: TrayStore) =>
  get().drafts.map(({ draft }) => draft.title);

describe("what somebody has begun on New post", () => {
  it("is there again once the tab is closed, for the same person only", async () => {
    const { device, open } = browser();
    const first = await open("a");
    first.tray.set((tray) => putDraft(tray, begun("A toaster")));
    first.tray.set((tray) => ({ ...tray, line: "Half an idea" }));
    first.close();
    const other = await open("b", shelf(), "dario");
    expect(titles(other.tray)).toEqual([]);
    const next = await open("c");
    expect(titles(next.tray)).toEqual(["A toaster"]);
    expect(next.tray.get().line).toBe("Half an idea");
    // One copy, that of the page that has it now.
    expect(device.items.size).toBe(1);
  });

  it("stays apart in two tabs, and comes once after a reload", async () => {
    const { open } = browser();
    const first = await open("a");
    first.tray.set((tray) => putDraft(tray, begun("A toaster")));
    expect(titles((await open("b")).tray)).toEqual([]);
    first.close();
    const again = await open("c", first.tab);
    expect(titles(again.tray)).toEqual(["A toaster"]);
  });

  it("doesn't come back if it was thrown away right after a reload", async () => {
    const { open } = browser();
    const first = await open("a");
    first.tray.set((tray) => putDraft(tray, begun("A toaster")));
    first.close();
    const again = open("b", first.tab);
    const { tray } = await again;
    tray.set((all) => ({ ...all, drafts: [] }));
    tray.set((all) => ({ ...all, line: "x" }));
    expect(titles((await open("c")).tray)).toEqual([]);
  });

  it("is named before somebody signs out, unless nothing is typed", async () => {
    const { device, open } = browser();
    const { tray } = await open("a");
    tray.set((all) => putDraft(all, begun("")));
    expect(begunIn(tray)).toEqual([]);
    tray.set((all) => putDraft(all, begun("A toaster")));
    expect(begunIn(tray)).toEqual([
      { text: "“A toaster” isn’t a post yet.", isKept: true },
    ]);
    device.state.isFull = true;
    tray.set((all) => ({ ...all, line: "Half an idea" }));
    expect(begunIn(tray)).toMatchObject([
      { isKept: false, text: expect.stringMatching(/can’t keep it/) as string },
      { isKept: false },
    ]);
  });
});
