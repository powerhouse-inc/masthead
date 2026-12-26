import { beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import type { MemoryNewsroom } from "./memory-newsroom.js";
import { openDraft } from "./new-draft.js";
import { createOutbox } from "./outbox.js";
import { placeIn } from "./place.js";
import { roomOf } from "./room.js";
import { createSheet, type Sheet } from "./sheet.js";
import { createTray, type TrayStore } from "./tray.js";
import { draftSays, type RowButton } from "./tray-words.js";

const SLOW = 1000;
let newsroom: MemoryNewsroom;
let tray: TrayStore;
let sheet: Sheet;
let before: number;
const kept = new Map<string, string>();
const latest = () => newsroom.snapshot();
const pass = (milliseconds: number) =>
  vi.advanceTimersByTimeAsync(milliseconds);
const words = () =>
  latest()
    .posts.slice(before)
    .map(({ state }) => `${state.title}/${state.brief}`);

/** Somebody comes to the screen, or comes back. */
function arrive() {
  sheet = createSheet({
    latest,
    tray,
    outbox: createOutbox(latest, tray, "noor"),
    open: (draft) =>
      openDraft({
        place: placeIn("#/new"),
        kept: draft,
        last: null,
        room: roomOf(latest()),
      }),
  });
}
const type = (title: string, brief = "") => sheet.change({ title, brief });
const rows = () =>
  tray
    .get()
    .drafts.filter(({ draft }) => draft.id !== sheet.get().draft.id)
    .map((item) => ({
      item,
      ...draftSays(item, {
        posts: latest().posts,
        room: roomOf(latest()),
        now: SAMPLE_NOW,
        mayStartAnother: sheet.mayStartAnother(),
      }),
    }));
async function press(does: RowButton) {
  const [{ item, buttons }] = rows();
  expect(buttons.map((one) => one.does)).toContain(does);
  const pressed = sheet.press(item.draft.id, does);
  if (pressed.isSent) void sheet.send();
  await pass(4 * SLOW);
  return pressed;
}

beforeEach(async () => {
  vi.useFakeTimers({ now: SAMPLE_NOW });
  newsroom = sampleNewsroom({ delay: SLOW });
  before = latest().posts.length;
  kept.clear();
  tray = createTray(
    () => ({
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
      removeItem: (key) => void kept.delete(key),
    }),
    "tray",
  );
  arrive();
  // A post that got through, and nobody heard of it.
  type("Post A", "About A.");
  newsroom.loseNextAnswer();
  void sheet.send();
  await pass(SLOW);
});

describe("other words, tried and refused", () => {
  beforeEach(async () => {
    type("Post B", "About B.");
    newsroom.setOnline(false);
    void sheet.send();
    await pass(SLOW);
    newsroom.setOnline(true);
    arrive();
  });

  it("aren't said to be there", () => {
    expect(rows().map(({ text }) => text)).toEqual([
      "Your post “Post B” is there with your earlier text.",
    ]);
  });
  it("can be brought into the post", async () => {
    await press("update");
    expect(words()).toEqual(["Post B/About B."]);
    expect(tray.get().drafts).toEqual([]);
  });
  it("can be another post", async () => {
    await press("apart");
    expect(sheet.get().draft).toMatchObject({
      title: "Post B",
      brief: "About B.",
    });
    void sheet.send();
    await pass(4 * SLOW);
    expect(words()).toEqual(["Post A/About A.", "Post B/About B."]);
  });
  it("stay in the tray if somebody opens the post all the same", async () => {
    // Not offered here. If it ever is, the words outlast it.
    const [{ item }] = rows();
    const { postId } = sheet.press(item.draft.id, "open");
    expect(postId).toBe(latest().posts.at(-1)?.id);
    expect(tray.get().drafts).toHaveLength(1);
    await pass(0);
  });
});

it("Open it takes the draft away once the post has its words", async () => {
  arrive();
  const { postId } = await press("open");
  expect(postId).toBe(latest().posts.at(-1)?.id);
  expect(tray.get().drafts).toEqual([]);
});

it("another time is brought into the post, and Open it keeps it", async () => {
  sheet.change({ when: { kind: "later" } });
  arrive();
  const post = () => latest().posts.at(-1)!.state;
  expect(post().schedule).not.toBeNull();
  const [{ item }] = rows();
  sheet.press(item.draft.id, "open");
  expect(tray.get().drafts).toHaveLength(1);
  await press("update");
  expect(post().schedule).toBeNull();
  expect(words()).toEqual(["Post A/About A."]);
  expect(tray.get().drafts).toEqual([]);
});

it("the next slot, chosen since, is given to a post without one", async () => {
  arrive();
  await press("hide");
  type("Post C");
  sheet.change({ when: { kind: "later" } });
  newsroom.loseNextAnswer();
  void sheet.send();
  await pass(SLOW);
  sheet.change({ when: { kind: "next" } });
  arrive();
  const post = () => latest().posts.at(-1)!.state;
  expect(post().schedule).toBeNull();
  await press("update");
  expect(post().schedule).not.toBeNull();
  expect(tray.get().drafts).toEqual([]);
});

describe("Start another", () => {
  it("keeps the row, and what is on the screen", async () => {
    arrive();
    // There is a fresh one already.
    expect(sheet.mayStartAnother()).toBe(false);
    type("Post C", "About C.");
    await press("another");
    expect(rows().map(({ text }) => text)).toEqual([
      "Your post “Post A” is there already.",
      "Your post “Post C” isn’t finished.",
    ]);
    expect(sheet.get().draft.title).toBe("");
  });
});

it("throwing away gives back what is gone, for an Undo", async () => {
  type("Post B");
  arrive();
  const { gone } = await press("throw");
  expect(tray.get().drafts).toEqual([]);
  sheet.back(gone!);
  expect(rows()).toHaveLength(1);
});

describe("Start over", () => {
  it("isn't there while nobody knows how the try ended", () => {
    expect(sheet.mayStartOver()).toBe(false);
    expect(sheet.startOver()).toBeNull();
    expect(tray.get().drafts).toHaveLength(1);
  });
  it("is there for what is surely no post", async () => {
    sheet.another();
    type("Post B");
    arrive();
    expect(sheet.get()).toMatchObject({ isBack: true });
    expect(sheet.mayStartOver()).toBe(true);
    newsroom.loseNextAnswer();
    void sheet.send();
    expect(sheet.mayStartOver()).toBe(false);
    await pass(SLOW);
    expect(sheet.mayStartOver()).toBe(false);
  });
});

describe("a draft that has become a post, while the screen is still there", () => {
  beforeEach(async () => {
    sheet.another();
    type("Post B", "About B.");
    void sheet.send();
    await pass(4 * SLOW);
  });
  it("isn't sent again", async () => {
    expect(await sheet.send()).toBeNull();
    await pass(4 * SLOW);
    expect(words()).toEqual(["Post A/About A.", "Post B/About B."]);
  });
  it("lets the next words begin another one", async () => {
    sheet.change({ title: "Post C" });
    void sheet.send();
    await pass(4 * SLOW);
    expect(words()).toEqual([
      "Post A/About A.",
      "Post B/About B.",
      "Post C/About B.",
    ]);
  });
});
