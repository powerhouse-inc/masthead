import { describe, expect, it } from "vitest";
import { roomFor } from "../dev/testing.js";
import { createKeeper } from "../views/composer/keeper.js";
import { createMade } from "./made.js";
import { openDraft } from "./new-draft.js";
import { placeIn } from "./place.js";
import {
  openIn,
  createTray,
  itemOf,
  putDraft,
  takeLine,
  typeLine,
  type TrayStore,
} from "./tray.js";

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
    const tray = createTray(
      tab.storage,
      "tray",
      keeper.small("new", "tray"),
      createMade(device.storage, `masthead:made:putright:${personId}`),
    );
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

  it("is there with every idea that was half typed, of however many tabs", async () => {
    const { open } = browser();
    const lines = ["A lamp", "A kettle", "A radio"];
    const tabs = await Promise.all(lines.map((line) => open(line)));
    for (const [index, { tray }] of tabs.entries()) {
      tray.set((all) => typeLine(all, lines[index]));
    }
    for (const { close } of tabs) close();
    const { tray } = await open("next");
    const { line, ideas } = tray.get();
    const all = [line, ...ideas.map(({ title }) => title)];
    expect(all.toSorted()).toEqual(lines.toSorted());
    expect(ideas.every(({ state }) => state === "refused")).toBe(true);
  });

  it("doesn’t take the place of what is typed meanwhile", async () => {
    const { open } = browser();
    const first = await open("a");
    first.tray.set((all) => typeLine(all, "A lamp"));
    const second = await open("b");
    second.tray.set((all) => typeLine(all, "A kettle"));
    first.close();
    await second.tray.look();
    await second.tray.look();
    expect(second.tray.get()).toMatchObject({
      line: "A kettle",
      ideas: [{ title: "A lamp" }],
    });
  });

  it("is all there after a tab was copied and both have gone on", async () => {
    const { open } = browser();
    const first = await open("a");
    const toaster = begun("A toaster");
    first.tray.set((all) => putDraft(all, toaster));
    // The browser copies what the tab has.
    const copy = shelf();
    for (const [key, value] of first.tab.items) copy.items.set(key, value);
    const second = await open("b", copy);
    second.tray.set((all) => putDraft(all, { ...toaster, title: "A grill" }));
    first.close();
    second.close();
    const { tray } = await open("c");
    expect(titles(tray).toSorted()).toEqual(["A grill", "A toaster"]);
    const ids = tray.get().drafts.map(({ draft }) => draft.id);
    expect(new Set(ids).size).toBe(2);
  });

  it("is there once if a copied tab was left as it was", async () => {
    const { open } = browser();
    const first = await open("a");
    first.tray.set((all) => putDraft(all, begun("A toaster")));
    const copy = shelf();
    for (const [key, value] of first.tab.items) copy.items.set(key, value);
    const second = await open("b", copy);
    second.tray.set((all) => ({ ...all }));
    first.close();
    second.close();
    expect(titles((await open("c")).tray)).toEqual(["A toaster"]);
  });

  it("doesn’t come back once it is a post, if its closed tab is restored", async () => {
    const { open } = browser();
    const first = await open("a");
    const toaster = begun("A toaster");
    first.tray.set((all) => putDraft(all, toaster));
    first.tray.set((all) => typeLine(all, "A lamp"));
    first.close();
    // Another tab goes on with both, and makes a post and an idea of them.
    const { tray } = await open("b");
    tray.set((all) => putDraft(all, { ...toaster, brief: "Ask a maker" }));
    expect(itemOf(tray.get(), toaster.id)).toBeDefined();
    tray.made(toaster.id);
    const [next, idea] = takeLine(typeLine(tray.get(), "A lamp and a cup"));
    tray.set(() => next);
    tray.made(idea!.id);
    expect(tray.get()).toMatchObject({ drafts: [], ideas: [], line: "" });
    const again = await open("c", first.tab);
    expect(again.tray.get()).toMatchObject({ drafts: [], ideas: [], line: "" });
  });

  it("comes back if it says something that the post doesn’t have", async () => {
    const { open } = browser();
    const first = await open("a");
    const toaster = begun("A toaster");
    first.tray.set((all) => putDraft(all, toaster));
    first.tray.made(toaster.id);
    first.tray.set((all) => putDraft(all, { ...toaster, title: "A grill" }));
    first.close();
    expect(titles((await open("b")).tray)).toEqual(["A grill"]);
  });

  it("is named before somebody signs out, unless nothing is typed", async () => {
    const { device, open } = browser();
    const { tray } = await open("a");
    tray.set((all) => putDraft(all, begun("")));
    expect(openIn(tray)).toEqual([]);
    tray.set((all) => putDraft(all, begun("A toaster")));
    expect(openIn(tray)).toEqual([
      { text: "“A toaster” isn’t a post yet.", isKept: true },
    ]);
    device.state.isFull = true;
    tray.set((all) => ({ ...all, line: "Half an idea" }));
    expect(openIn(tray)).toMatchObject([
      { isKept: false, text: expect.stringMatching(/can’t keep it/) as string },
      { isKept: false },
    ]);
  });
});
