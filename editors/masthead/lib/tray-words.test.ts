import { beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { done } from "../dev/testing.js";
import { createOnce, freshAttempt } from "./create-once.js";
import type { MemoryNewsroom } from "./memory-newsroom.js";
import { openDraft, wantedFrom, type NewDraft } from "./new-draft.js";
import { freeFor } from "./outbox.js";
import { placeIn } from "./place.js";
import { roomOf } from "./room.js";
import type { DraftItem } from "./tray.js";
import { draftSays, ideaSays, type RowView } from "./tray-words.js";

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
const viewOf = (change: Partial<RowView> = {}): RowView => ({
  posts: latest().posts,
  room: roomOf(latest()),
  now: SAMPLE_NOW,
  mayStartAnother: true,
  ...change,
});
const says = (item: Omit<DraftItem, "why"> & { why?: string | null }) =>
  draftSays({ why: null, ...item }, viewOf());

beforeEach(() => {
  vi.useFakeTimers({ now: SAMPLE_NOW });
  newsroom = sampleNewsroom();
});

const buttons = (item: DraftItem, view = viewOf()) =>
  draftSays(item, view).buttons.map(({ label }) => label);
/** The try got through, and nobody heard of it. */
async function unheard(zips = draft({ brief: "Sliders." })) {
  const attempt = freshAttempt();
  newsroom.loseNextAnswer();
  const room = roomOf(latest());
  const free = freeFor(latest().posts, [], room, SAMPLE_NOW);
  const wanted = wantedFrom(zips, free, room, SAMPLE_NOW);
  await done(createOnce(latest, wanted, attempt));
  const item: DraftItem = {
    draft: { ...zips, attempt },
    state: "unheard",
    why: null,
  };
  return { item, post: latest().posts.at(-1)! };
}

describe("a draft beside the one on the screen", () => {
  it("says how far it is", () => {
    const item = { draft: draft(), why: null };
    expect(says({ ...item, state: "sending" })).toEqual({
      text: "Your post “Zips” is on its way.",
      buttons: [],
      postId: null,
    });
    expect(says({ ...item, state: "open" }).text).toBe(
      "Your post “Zips” isn’t finished.",
    );
    const why = "This time has passed. Choose a later one.";
    expect(says({ ...item, state: "refused", why }).text).toBe(
      `Your post “Zips” isn’t there yet. ${why}`,
    );
  });

  it("has a name also without a title", () => {
    const untitled = draft({ title: " ", brief: "" });
    expect(says({ draft: untitled, state: "open" }).text).toBe(
      "Your post without a title isn’t finished.",
    );
    const brief = "Why the slider fails before the teeth, and how to check it.";
    const long = draft({ title: "", brief });
    expect(says({ draft: long, state: "open" }).text).toBe(
      "Your post “Why the slider fails before the teeth…” isn’t finished.",
    );
  });

  it("names what would be thrown away", () => {
    const last = (change: Partial<NewDraft>) =>
      buttons({ draft: draft(change), state: "open", why: null }).at(-1);
    expect(last({ brief: "Sliders." })).toBe("Throw away title and brief");
    expect(last({})).toBe("Throw away the title");
    expect(last({ title: "", brief: "Sliders." })).toBe("Throw away the brief");
    expect(last({ title: "" })).toBe("Throw away this draft");
  });

  it("may be there as long as nobody can see it", () => {
    const item = { draft: draft(), state: "unheard", why: null } as const;
    expect(says(item)).toMatchObject({
      text: "Your post “Zips” may be there already.",
      postId: null,
    });
    expect(buttons(item)).toEqual([
      "Try again",
      "Start another",
      "Throw away the title",
    ]);
  });

  it("is there if the post has the same words", async () => {
    const { item, post } = await unheard();
    expect(says(item)).toMatchObject({
      text: "Your post “Zips” is there already.",
      postId: post.id,
    });
    expect(buttons(item)).toEqual(["Open it", "Start another", "Hide this"]);
  });

  it("is there with the earlier text, whatever else was tried", async () => {
    const { item, post } = await unheard();
    const changed = { ...item.draft, title: "Buttons", brief: "Holes." };
    // Tried as well, and refused: these words are in no post.
    const wanted = wantedFrom(changed, [], roomOf(latest()), SAMPLE_NOW);
    changed.attempt = {
      ...changed.attempt,
      tries: [...changed.attempt.tries, wanted],
    };
    const later = { ...item, draft: changed };
    expect(says(later)).toMatchObject({
      text: "Your post “Buttons” is there with your earlier text.",
      postId: post.id,
    });
    expect(buttons(later)).toEqual([
      "Bring it up to date",
      "Keep it as another post",
      "Throw away title and brief",
    ]);
  });

  it("doesn't offer another one while the one on the screen is untouched", async () => {
    const { item } = await unheard();
    const view = viewOf({ mayStartAnother: false });
    expect(buttons(item, view)).toEqual(["Open it", "Hide this"]);
    const lost = { ...item, draft: draft() };
    expect(buttons(lost, view)).toEqual(["Try again", "Throw away the title"]);
  });

  describe("with its words, but another time", () => {
    const at = Date.parse("2027-01-17T10:00:00Z");
    const slotId = "7-10:00";
    const sunday = { kind: "at", at, slotId } as const;

    it("is still planned, though it was to wait", async () => {
      const { item } = await unheard(draft({ when: sunday }));
      expect(says(item).text).toBe("Your post “Zips” is there already.");
      const later = { ...item.draft, when: { kind: "later" as const } };
      const changed = { ...item, draft: later };
      expect(says(changed).text).toBe(
        "Your post “Zips” is there already, but still planned on Sun 17 Jan at 10:00.",
      );
      expect(buttons(changed)).toEqual([
        "Bring it up to date",
        "Open it",
        "Start another",
        "Hide this",
      ]);
    });
    it("has no slot, though it was to have one", async () => {
      const { item } = await unheard(draft({ when: { kind: "later" } }));
      const planned = { ...item, draft: { ...item.draft, when: sunday } };
      expect(says(planned).text).toBe(
        "Your post “Zips” is there already, but without a slot.",
      );
    });
    it("has no slot, though the next one was chosen since", async () => {
      const { item } = await unheard(draft({ when: { kind: "later" } }));
      const next = { kind: "next" } as const;
      const changed = { ...item, draft: { ...item.draft, when: next } };
      expect(says(changed).text).toBe(
        "Your post “Zips” is there already, but without a slot.",
      );
      expect(buttons(changed)[0]).toBe("Bring it up to date");
    });
    it("is as wanted if the publication has no slot to be next", async () => {
      const { item } = await unheard(draft({ when: { kind: "later" } }));
      const next = { kind: "next" } as const;
      const changed = { ...item, draft: { ...item.draft, when: next } };
      const room = roomOf(latest());
      const none = { ...room, publication: { ...room.publication, slots: [] } };
      expect(draftSays(changed, viewOf({ room: none })).text).toBe(
        "Your post “Zips” is there already.",
      );
    });
    it("was moved by somebody, and stays where they put it", async () => {
      const { item, post } = await unheard(draft({ when: sunday }));
      const to = Date.parse("2027-02-02T10:00:00Z");
      await done(latest().actions.schedule(post.id, { at: new Date(to) }));
      expect(says(item).text).toBe(
        "Your post “Zips” is there already, but has been moved: it is planned on Tue 2 Feb at 10:00.",
      );
      expect(buttons(item)).toEqual(["Open it", "Start another", "Hide this"]);
      // With another text to bring, the row says it, too.
      const brief = "Holes.";
      const changed = { ...item, draft: { ...item.draft, brief } };
      expect(says(changed).text).toBe(
        "Your post “Zips” is there with your earlier text, and has been moved: it is planned on Tue 2 Feb at 10:00.",
      );
      expect(buttons(changed)[0]).toBe("Bring it up to date");
    });
    it("is nothing to tell an author, who can't choose one", async () => {
      newsroom.become("mika");
      const { item } = await unheard(draft({ when: sunday }));
      expect(says(item).text).toBe("Your post “Zips” is there already.");
    });
  });

  it("says so if the post was changed since", async () => {
    const { item, post } = await unheard();
    const attempt = { ...item.draft.attempt, postId: post.id };
    const known = { ...item, draft: { ...item.draft, attempt } };
    const { contentRevision } = post.state;
    await done(
      latest().actions.editPost(post.id, { title: "Zip!" }, contentRevision),
    );
    expect(says(known).text).toBe(
      "Your post “Zips” is there, and was changed since.",
    );
    expect(buttons(known)).toEqual([
      "Open it",
      "Keep it as another post",
      "Throw away title and brief",
    ]);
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
