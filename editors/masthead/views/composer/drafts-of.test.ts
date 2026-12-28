import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleNewsroom, type Person } from "../../dev/sample.js";
import type { Newsroom, Snapshot } from "../../lib/newsroom.js";
import { createDraftsOf } from "./drafts-of.js";
import { createDrafts } from "./open-drafts.js";

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2027-01-12T09:00:00Z") }));
afterEach(() => vi.useRealTimers());

const settled = () => vi.advanceTimersByTimeAsync(20_000);

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, value),
  };
}

/** One tab of Connect, with a newsroom for each person and publication. */
function tab() {
  const inside = sampleNewsroom({ delay: 20 });
  const storage = memoryStorage();
  const alive = new Set<string>();
  let sessions = 0;
  const draftsOf = createDraftsOf({
    storage,
    openPage() {
      const session = `s${++sessions}`;
      alive.add(session);
      return {
        session,
        isAlive: (other) => Promise.resolve(alive.has(other)),
        end: () => void alive.delete(session),
      };
    },
  });
  /** As the one on the API: it is `loading` first, and closed for good. */
  function newsroomOf(who: Person, publicationId = "putright") {
    const desk = inside.deskOf(who);
    const state = { is: "loading" as "loading" | "ready" | "over" };
    const listeners = new Set<() => void>();
    let last: { of: Snapshot; is: Snapshot } | undefined;
    const newsroom: Newsroom = {
      snapshot() {
        if (state.is === "loading") return { status: "loading" };
        if (state.is === "over") {
          return { status: "signed-out", signIn: () => undefined };
        }
        const now = desk.snapshot();
        if (last?.of !== now) {
          const publication = { ...now.publication, id: publicationId };
          last = { of: now, is: { ...now, publication } };
        }
        return last.is;
      },
      subscribe(onChange) {
        listeners.add(onChange);
        const stop = desk.subscribe(onChange);
        return () => {
          listeners.delete(onChange);
          stop();
        };
      },
      isOver: () => state.is === "over",
    };
    const turn = (is: typeof state.is) => {
      state.is = is;
      for (const listener of [...listeners]) listener();
    };
    return { newsroom, turn, listeners, desk };
  }
  const post = (id = "kettle") =>
    inside.snapshot().posts.find((one) => one.id === id)!.state;
  return { inside, draftsOf, newsroomOf, post, alive, storage };
}

describe("the drafts of a newsroom", () => {
  it("aren’t made for nobody, while it is loading", () => {
    const { draftsOf, newsroomOf } = tab();
    const { newsroom, turn } = newsroomOf("noor");
    expect(draftsOf.of(newsroom)).toBeNull();
    expect(() =>
      createDrafts({ newsroom, storage: memoryStorage() }),
    ).toThrow();
    turn("ready");
    const drafts = draftsOf.of(newsroom)!;
    drafts.open("kettle");
    expect(drafts.get("kettle")).not.toBeNull();
    // The same ones, however often the page is drawn.
    expect(draftsOf.of(newsroom)).toBe(drafts);
  });

  it("give a post to somebody who goes to another publication and back, at once", async () => {
    const { draftsOf, newsroomOf } = tab();
    const [one, two] = [
      newsroomOf("noor", "first"),
      newsroomOf("noor", "second"),
    ];
    for (const { turn } of [one, two]) turn("ready");
    let last;
    for (const { newsroom } of [one, two, one, two, one]) {
      const drafts = draftsOf.of(newsroom)!;
      const leave = draftsOf.show(newsroom, drafts);
      drafts.open("kettle");
      expect(drafts.get("kettle")).not.toBeNull();
      expect(drafts).not.toBe(last);
      last = drafts;
      void drafts.leave("kettle");
      leave();
    }
    await settled();
    // Nothing is left open, and both rooms are left alone.
    expect([one.listeners.size, two.listeners.size]).toEqual([0, 0]);
    const again = draftsOf.of(one.newsroom)!;
    again.open("kettle");
    expect(again.get("kettle")).not.toBeNull();
  });
});

describe("whoever leaves Masthead for another part of Connect", () => {
  it("still has the last words saved", async () => {
    const { draftsOf, newsroomOf, post, alive, storage } = tab();
    const { newsroom, turn, listeners } = newsroomOf("noor");
    turn("ready");
    const drafts = draftsOf.of(newsroom)!;
    const leave = draftsOf.show(newsroom, drafts);
    drafts.open("kettle");
    drafts.get("kettle")!.write("excerpt", "Typed right before");
    // React takes the inner parts away after the outer ones.
    leave();
    void drafts.leave("kettle");
    await settled();
    expect(post().excerpt).toBe("Typed right before");
    expect([alive.size, listeners.size, storage.length]).toEqual([0, 0, 0]);
  });

  it("has them saved once the network is back, and finds them until then", async () => {
    const { draftsOf, newsroomOf, post } = tab();
    const { newsroom, turn, desk } = newsroomOf("noor");
    turn("ready");
    const drafts = draftsOf.of(newsroom)!;
    const leave = draftsOf.show(newsroom, drafts);
    drafts.open("kettle");
    desk.setOnline(false);
    drafts.get("kettle")!.write("excerpt", "From the train");
    void drafts.leave("kettle");
    leave();
    await settled();
    expect(draftsOf.flushAll()).toBe(true);
    expect(draftsOf.of(newsroom)).toBe(drafts);
    desk.setOnline(true);
    await settled();
    expect(post().excerpt).toBe("From the train");
    expect(draftsOf.flushAll()).toBe(false);
  });

  it("gets drafts that last, also just before the look that ends them", async () => {
    const { draftsOf, newsroomOf } = tab();
    const { newsroom, turn } = newsroomOf("noor");
    turn("ready");
    const drafts = draftsOf.of(newsroom)!;
    draftsOf.show(newsroom, drafts)();
    await vi.advanceTimersByTimeAsync(999);
    // The view is drawn, and its effect comes a moment later.
    const again = draftsOf.of(newsroom)!;
    await vi.advanceTimersByTimeAsync(10);
    draftsOf.show(newsroom, again);
    expect(again.isOver()).toBe(false);
  });

  it("loses no file that waits for its description", async () => {
    const { draftsOf, newsroomOf } = tab();
    const { newsroom, turn } = newsroomOf("noor");
    turn("ready");
    const drafts = draftsOf.of(newsroom)!;
    const leave = draftsOf.show(newsroom, drafts);
    drafts.uploads("kettle").add([new File(["x"], "a.png")], null);
    leave();
    await settled();
    expect(draftsOf.of(newsroom)).toBe(drafts);
    expect(drafts.uploads("kettle").view()).toHaveLength(1);
  });
});

describe("a sign-out", () => {
  it("ends them at once, and only the same person gets the words again", async () => {
    const { draftsOf, newsroomOf, post, alive } = tab();
    const noor = newsroomOf("noor");
    noor.turn("ready");
    const drafts = draftsOf.of(noor.newsroom)!;
    draftsOf.show(noor.newsroom, drafts);
    drafts.open("kettle");
    const before = post().excerpt;
    drafts.get("kettle")!.write("excerpt", "Noor’s own");
    noor.turn("over");
    expect(drafts.isOver()).toBe(true);
    expect([alive.size, noor.listeners.size]).toEqual([0, 0]);
    const dario = newsroomOf("dario");
    dario.turn("ready");
    const others = draftsOf.of(dario.newsroom)!;
    others.open("kettle");
    await settled();
    expect(await others.unsaved()).toEqual([]);
    expect(await others.older("kettle")).toEqual([]);
    expect(post().excerpt).toBe(before);
    // The same person, in a new newsroom.
    const back = newsroomOf("noor");
    back.turn("ready");
    const again = draftsOf.of(back.newsroom)!;
    again.open("kettle");
    await settled();
    expect(post().excerpt).toBe("Noor’s own");
  });

  it("saves what was left in another publication first", async () => {
    const { draftsOf, newsroomOf } = tab();
    const [one, two] = [
      newsroomOf("noor", "first"),
      newsroomOf("noor", "second"),
    ];
    for (const { newsroom, turn } of [one, two]) {
      turn("ready");
      draftsOf.of(newsroom);
    }
    one.desk.setOnline(false);
    const drafts = draftsOf.of(one.newsroom)!;
    drafts.open("kettle");
    drafts.get("kettle")!.write("excerpt", "In the first one");
    const open = draftsOf.saveAll();
    await settled();
    expect(await open).toHaveLength(1);
  });
});
