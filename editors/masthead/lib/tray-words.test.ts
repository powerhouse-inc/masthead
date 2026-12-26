import { beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { done } from "../dev/testing.js";
import { createOnce, freshAttempt } from "./create-once.js";
import type { MemoryNewsroom } from "./memory-newsroom.js";
import { openDraft, wantedFrom, type NewDraft } from "./new-draft.js";
import { placeIn } from "./place.js";
import { roomOf } from "./room.js";
import type { DraftItem } from "./tray.js";
import { draftSays, ideaSays } from "./tray-words.js";

let newsroom: MemoryNewsroom;
const latest = () => newsroom.snapshot();
const draft = (change: Partial<NewDraft> = {}): NewDraft => ({
  ...openDraft({
    place: placeIn("#/new"),
    kept: null,
    last: null,
    room: roomOf(latest()),
  }).draft,
  title: "Zips",
  ...change,
});
const says = (item: Omit<DraftItem, "why"> & { why?: string }) =>
  draftSays({ why: null, ...item }, latest().posts, "noor");

beforeEach(() => {
  vi.useFakeTimers({ now: SAMPLE_NOW });
  newsroom = sampleNewsroom();
});

describe("a draft beside the one on the screen", () => {
  it("says how far it is", () => {
    expect(says({ draft: draft(), state: "sending" })).toEqual({
      text: "Your post “Zips” is on its way.",
      next: null,
      postId: null,
    });
    expect(says({ draft: draft(), state: "open" })).toMatchObject({
      text: "Your post “Zips” isn’t finished.",
      next: "go-on",
    });
    const why = "This time has passed. Choose a later one.";
    expect(says({ draft: draft(), state: "refused", why })).toMatchObject({
      text: `Your post “Zips” isn’t there yet. ${why}`,
      next: "go-on",
    });
  });

  it("has a name also without a title", () => {
    const untitled = draft({ title: " ", brief: "" });
    expect(says({ draft: untitled, state: "open" }).text).toBe(
      "Your post without a title isn’t finished.",
    );
    const brief = "Why the slider fails before the teeth, and how to check it.";
    expect(
      says({ draft: draft({ title: "", brief }), state: "open" }).text,
    ).toBe(
      "Your post “Why the slider fails before the teeth…” isn’t finished.",
    );
  });

  it("says that it may be there, and once it is", async () => {
    const zips = draft();
    const attempt = freshAttempt();
    const item = { draft: { ...zips, attempt }, state: "unheard" as const };
    const may = {
      text: "Your post “Zips” may be there already.",
      next: "retry",
      postId: null,
    };
    expect(says(item)).toEqual(may);
    newsroom.loseNextAnswer();
    const wanted = wantedFrom(zips, [], roomOf(latest()), SAMPLE_NOW);
    await done(createOnce(latest, wanted, attempt));
    const { id } = latest().posts.at(-1)!;
    expect(says(item)).toEqual({
      text: "Your post “Zips” is there already.",
      next: "open",
      postId: id,
    });
    // What was changed after the try isn't in it.
    const changed = { ...item, draft: { ...item.draft, title: "Zips, again" } };
    expect(says(changed)).toEqual({
      text: "Your post “Zips, again” is there already, but without your last changes.",
      next: "retry",
      postId: id,
    });
  });
});

it("an idea that isn't saved, or may be", () => {
  const idea = { id: "1", title: "Lint", attempt: freshAttempt() };
  expect(ideaSays({ ...idea, state: "refused", why: "You are offline." })).toBe(
    "Not saved: “Lint”. You are offline.",
  );
  expect(
    ideaSays({
      ...idea,
      state: "unheard",
      why: "We couldn’t hear whether that worked.",
    }),
  ).toBe("Maybe not saved: “Lint”. We couldn’t hear whether that worked.");
});
