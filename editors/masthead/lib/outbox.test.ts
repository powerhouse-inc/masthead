import { beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import type { MemoryNewsroom } from "./memory-newsroom.js";
import { openDraft, type NewDraft } from "./new-draft.js";
import { createOutbox, type Outbox } from "./outbox.js";
import { placeIn } from "./place.js";
import { roomOf } from "./room.js";
import { createTray, draftFor, putDraft, type TrayStore } from "./tray.js";

const SLOW = 2500;

/** What `sessionStorage` does. */
function shelf() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
}

let newsroom: MemoryNewsroom;
let store: ReturnType<typeof shelf>;
let tray: TrayStore;
let outbox: Outbox;
let before: number;
const latest = () => newsroom.snapshot();
const added = () => latest().posts.slice(before);
const titles = () => added().map(({ state }) => state.title);
const pass = (milliseconds: number) =>
  vi.advanceTimersByTimeAsync(milliseconds);
const reload = () => {
  tray = createTray(() => store, "tray");
  outbox = createOutbox(latest, tray, "noor");
};
/** What a screen begins with, as if it was opened now. */
const opened = (change: Partial<NewDraft> = {}) => {
  const { draft } = openDraft({
    place: placeIn("#/new"),
    kept: draftFor(tray.get()),
    last: null,
    room: roomOf(latest()),
  });
  return { ...draft, ...change };
};
const put = (draft: NewDraft) => tray.set((all) => putDraft(all, draft));
const items = () =>
  tray.get().drafts.map(({ draft, state }) => `${draft.title}: ${state}`);

beforeEach(() => {
  vi.useFakeTimers({ now: SAMPLE_NOW });
  newsroom = sampleNewsroom({ delay: SLOW });
  before = latest().posts.length;
  store = shelf();
  reload();
});

describe("a draft that is on its way", () => {
  it("isn't what the next screen begins with", async () => {
    const a = opened({ title: "Post A", brief: "About A." });
    put(a);
    void outbox.sendDraft(a.id);
    await pass(100);
    const b = opened();
    expect(b.title).toBe("");
    expect(b.attempt.origin).not.toBe(a.attempt.origin);
    put({ ...b, title: "Post B" });
    void outbox.sendDraft(b.id);
    await pass(2 * SLOW);
    expect(titles()).toEqual(["Post A", "Post B"]);
    expect(added()[0].state.brief).toBe("About A.");
    expect(tray.get().drafts).toEqual([]);
  });

  it("takes only itself away once it is a post", async () => {
    const a = opened({ title: "Post A" });
    put(a);
    void outbox.sendDraft(a.id);
    await pass(100);
    const b = opened({ title: "Post B, half" });
    put(b);
    await pass(SLOW);
    expect(titles()).toEqual(["Post A"]);
    expect(items()).toEqual(["Post B, half: open"]);
    expect(opened().title).toBe("Post B, half");
    // Also over a reload.
    reload();
    expect(opened().title).toBe("Post B, half");
  });

  it("takes along what is changed meanwhile", async () => {
    const a = opened({ title: "Post A" });
    put(a);
    const sent = outbox.sendDraft(a.id);
    await pass(100);
    put({ ...a, title: "Post A, longer" });
    await pass(4 * SLOW);
    expect((await sent)?.ok).toBe(true);
    expect(titles()).toEqual(["Post A, longer"]);
  });

  it("is sent once, however often somebody asks for it", async () => {
    const a = opened({ title: "Post A" });
    put(a);
    const all = [outbox.sendDraft(a.id), outbox.sendDraft(a.id)];
    await pass(2 * SLOW);
    expect((await Promise.all(all)).filter(Boolean)).toHaveLength(1);
    expect(titles()).toEqual(["Post A"]);
  });
});

describe("a draft that nobody has heard of", () => {
  it("stays beside the next one, and is the same post again", async () => {
    const a = opened({ title: "Post A" });
    put(a);
    newsroom.loseNextAnswer();
    void outbox.sendDraft(a.id);
    await pass(SLOW);
    expect(items()).toEqual(["Post A: unheard"]);
    expect(opened().title).toBe("");
    void outbox.sendDraft(a.id);
    await pass(SLOW);
    expect(titles()).toEqual(["Post A"]);
    expect(tray.get().drafts).toEqual([]);
  });

  it("takes what is changed on the screen, which knows nothing of the try", async () => {
    const a = opened({ title: "Post A" });
    put(a);
    newsroom.loseNextAnswer();
    void outbox.sendDraft(a.id);
    await pass(SLOW);
    put({ ...a, title: "Post A, longer" });
    expect(tray.get().drafts[0].draft.attempt.tries).toHaveLength(1);
    void outbox.sendDraft(a.id);
    await pass(4 * SLOW);
    expect(titles()).toEqual(["Post A, longer"]);
  });

  it("stays unheard if the next try is refused", async () => {
    const a = opened({ title: "Post A" });
    put(a);
    newsroom.loseNextAnswer();
    void outbox.sendDraft(a.id);
    await pass(SLOW);
    newsroom.setOnline(false);
    void outbox.sendDraft(a.id);
    await pass(SLOW);
    expect(items()).toEqual(["Post A: unheard"]);
    // Changing it doesn't make it a new one either.
    put({ ...tray.get().drafts[0].draft, title: "Post A2" });
    expect(items()).toEqual(["Post A2: unheard"]);
  });

  it("is one that a reload has cut off", async () => {
    const a = opened({ title: "Post A" });
    put(a);
    void outbox.sendDraft(a.id);
    await pass(100);
    reload();
    expect(items()).toEqual(["Post A: unheard"]);
    await pass(SLOW);
    void outbox.sendDraft(a.id);
    await pass(SLOW);
    expect(titles()).toEqual(["Post A"]);
  });
});

it("a draft that was refused is what the next screen begins with", async () => {
  const a = opened({ title: "Post A" });
  put(a);
  newsroom.setOnline(false);
  void outbox.sendDraft(a.id);
  await pass(SLOW);
  expect(items()).toEqual(["Post A: refused"]);
  expect(tray.get().drafts[0].why).toMatch(/^You are offline/);
  expect(opened().title).toBe("Post A");
  put({ ...a, title: "Post A2" });
  expect(items()).toEqual(["Post A2: open"]);
});

it("a copy of the tab makes posts of its own", async () => {
  const a = opened({ title: "Post A" });
  put(a);
  const [first, firstOutbox] = [tray, outbox];
  reload();
  const copy = opened();
  expect(copy.title).toBe("Post A");
  void firstOutbox.sendDraft(a.id);
  await pass(SLOW);
  expect(first.get().drafts).toEqual([]);
  put({ ...copy, title: "Post B" });
  void outbox.sendDraft(copy.id);
  await pass(2 * SLOW);
  expect(titles()).toEqual(["Post A", "Post B"]);
});

it("a copy of the tab has tries of its own also after a refusal", async () => {
  const a = opened({ title: "Post A" });
  put(a);
  newsroom.setOnline(false);
  void outbox.sendDraft(a.id);
  await pass(SLOW);
  newsroom.setOnline(true);
  const firstOutbox = outbox;
  reload();
  const copy = opened();
  expect(copy.title).toBe("Post A");
  void firstOutbox.sendDraft(a.id);
  await pass(4 * SLOW);
  put({ ...copy, title: "Post B" });
  void outbox.sendDraft(copy.id);
  await pass(4 * SLOW);
  expect(titles()).toEqual(["Post A", "Post B"]);
});

it("the next draft isn't offered the slot of one that is on its way", async () => {
  const a = opened({ title: "Post A" });
  put(a);
  void outbox.sendDraft(a.id);
  await pass(100);
  const b = opened({ title: "Post B" });
  put(b);
  const sent = outbox.sendDraft(b.id);
  await pass(4 * SLOW);
  const answer = await sent;
  expect(answer?.ok && answer.value.withoutSlot).toBeNull();
  const [first, second] = added().map(({ state }) => state.schedule?.slotAt);
  expect(first).toBeTruthy();
  expect(second).toBeTruthy();
  expect(second).not.toBe(first);
});

describe("an action that throws", () => {
  const broken = () => {
    const ready = latest();
    const createPost = () => Promise.reject(new Error("Broken."));
    return { ...ready, actions: { ...ready.actions, createPost } };
  };
  it("is a try that nobody has heard of", async () => {
    outbox = createOutbox(broken, tray, "noor");
    const a = opened({ title: "Post A" });
    put(a);
    const sent = outbox.sendDraft(a.id);
    const idea = outbox.saveIdea("Lint");
    await pass(SLOW);
    expect((await sent)?.ok).toBe(false);
    expect((await idea)?.ok).toBe(false);
    expect(items()).toEqual(["Post A: unheard"]);
    expect(tray.get().ideas[0].state).toBe("unheard");
  });
});

describe("somebody else at the same page", () => {
  it("sends nothing that isn't theirs", async () => {
    void outbox.saveIdea("First idea");
    void outbox.saveIdea("Second idea");
    const a = opened({ title: "Post A" });
    put(a);
    await pass(100);
    // The first is on its way, and the second hasn't left yet.
    newsroom.become("dario");
    void outbox.sendDraft(a.id);
    await pass(20 * SLOW);
    expect(titles()).toEqual(["First idea"]);
    expect(added()[0].state.author?.id).toBe("noor");
    // Nobody could look whether the first is right, so it waits for Noor.
    const left = tray.get().ideas.map(({ title, state }) => [title, state]);
    expect(left).toEqual([
      ["First idea", "unheard"],
      ["Second idea", "refused"],
    ]);
    expect(items()).toEqual(["Post A: refused"]);
    newsroom.become("noor");
    void outbox.sendDraft(a.id);
    await pass(4 * SLOW);
    expect(titles()).toContain("Post A");
  });
});

describe("ideas", () => {
  const ideas = () =>
    tray.get().ideas.map(({ title, state }) => `${title}: ${state}`);

  it("keep their order, though one waits for the other", async () => {
    void outbox.saveIdea("First idea");
    await pass(100);
    void outbox.saveIdea("Second idea");
    void outbox.saveIdea("Third idea");
    await pass(4 * SLOW);
    expect(titles()).toEqual(["First idea", "Second idea", "Third idea"]);
    expect(ideas()).toEqual([]);
  });

  it("that fail stay, and the others go on", async () => {
    newsroom.loseNextAnswer();
    void outbox.saveIdea("First idea");
    void outbox.saveIdea("Second idea");
    await pass(2 * SLOW);
    expect(ideas()).toEqual(["First idea: unheard"]);
    const [{ id }] = tray.get().ideas;
    void outbox.retryIdea(id);
    void outbox.retryIdea(id);
    await pass(2 * SLOW);
    expect(ideas()).toEqual([]);
    expect(titles()).toEqual(["First idea", "Second idea"]);
  });

  it("are there after a reload, sent or not", async () => {
    void outbox.saveIdea("First idea");
    void outbox.saveIdea("Second idea");
    await pass(100);
    reload();
    // The second hadn't left yet.
    expect(ideas()).toEqual(["First idea: unheard", "Second idea: refused"]);
  });
});

it("reads only what this version of the app has kept", () => {
  for (const other of ["{", "3", '{"drafts":[{}],"ideas":[],"line":""}']) {
    store.setItem("tray", other);
    reload();
    expect(tray.get()).toEqual({ drafts: [], ideas: [], line: "" });
  }
});
