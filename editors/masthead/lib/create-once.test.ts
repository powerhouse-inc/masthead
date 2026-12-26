import { beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { atDesk, done, refusal, value } from "../dev/testing.js";
import {
  createOnce,
  freshAttempt,
  oursIn,
  withoutOurs,
  type Wanted,
} from "./create-once.js";
import type { MemoryNewsroom } from "./memory-newsroom.js";

const SUNDAY = { at: Date.parse("2027-01-17T10:00:00Z"), slotId: "7-10:00" };
const NEXT = { at: Date.parse("2027-01-19T16:00:00Z"), slotId: "2-16:00" };

const wanted = (change: Partial<Wanted> = {}): Wanted => ({
  title: "A toaster",
  brief: "Springs.",
  status: "DRAFT",
  destinations: [
    { channelId: "blog", role: "MAIN", delayMinutes: 0 },
    { channelId: "x", role: "TEASER", delayMinutes: 30 },
  ],
  slot: null,
  ...change,
});

let newsroom: MemoryNewsroom;
let before: number;
const latest = () => newsroom.snapshot();
const count = () => latest().posts.length - before;
const made = (id: string) => latest().posts.find((one) => one.id === id)!.state;

beforeEach(() => {
  vi.useFakeTimers({ now: SAMPLE_NOW });
  newsroom = sampleNewsroom();
  before = latest().posts.length;
});

describe("a post that is tried again", () => {
  it("is made once if the first try got through unheard", async () => {
    const attempt = freshAttempt();
    newsroom.loseNextAnswer();
    const first = await done(createOnce(latest, wanted(), attempt));
    expect(first.ok).toBe(false);
    expect(count()).toBe(1);
    const second = await value(createOnce(latest, wanted(), attempt));
    expect(count()).toBe(1);
    expect(made(second.postId).title).toBe("A toaster");
  });

  it("is made once if the first try never got there", async () => {
    const attempt = freshAttempt();
    newsroom.setOnline(false);
    expect((await refusal(createOnce(latest, wanted(), attempt))).code).toBe(
      "OFFLINE",
    );
    newsroom.setOnline(true);
    await value(createOnce(latest, wanted(), attempt));
    expect(count()).toBe(1);
  });

  it("takes what was changed between two tries", async () => {
    const attempt = freshAttempt();
    newsroom.loseNextAnswer();
    await done(createOnce(latest, wanted(), attempt));
    const change = wanted({
      title: "Two toasters",
      brief: "",
      destinations: [{ channelId: "x", role: "POST", delayMinutes: 0 }],
      slot: SUNDAY,
    });
    const { postId } = await value(createOnce(latest, change, attempt));
    expect(count()).toBe(1);
    expect(made(postId)).toMatchObject({
      title: "Two toasters",
      brief: "",
      destinations: [{ channelId: "x", role: "POST" }],
      schedule: { slotAt: "2027-01-17T10:00:00.000Z", slotId: "7-10:00" },
    });
  });

  it("goes on where the change broke off", async () => {
    const attempt = freshAttempt();
    newsroom.loseNextAnswer();
    await done(createOnce(latest, wanted(), attempt));
    const change = wanted({ title: "Two toasters", slot: SUNDAY });
    const { actions } = latest();
    // The title arrives, and the slot doesn't.
    const broken = () => ({
      ...latest(),
      actions: {
        ...actions,
        schedule: () =>
          Promise.resolve({
            ok: false as const,
            error: { code: "OFFLINE" as const, message: "Offline." },
          }),
      },
    });
    expect((await refusal(createOnce(broken, change, attempt))).code).toBe(
      "OFFLINE",
    );
    const last = wanted({ title: "Three toasters", slot: NEXT });
    const { postId } = await value(createOnce(latest, last, attempt));
    expect(count()).toBe(1);
    expect(made(postId).title).toBe("Three toasters");
    expect(made(postId).schedule?.slotId).toBe("2-16:00");
  });

  it("gives back a slot that isn't wanted any more", async () => {
    const attempt = freshAttempt();
    newsroom.loseNextAnswer();
    await done(createOnce(latest, wanted({ slot: SUNDAY }), attempt));
    const { postId } = await value(createOnce(latest, wanted(), attempt));
    expect(made(postId).schedule).toBeNull();
  });

  it("leaves alone what somebody has written in it meanwhile", async () => {
    const attempt = freshAttempt();
    newsroom.loseNextAnswer();
    await done(createOnce(latest, wanted(), attempt));
    const first = latest().posts.at(-1)!;
    const { actions } = latest();
    await value(
      actions.editPost(
        first.id,
        { body: "Springs, mostly." },
        first.state.contentRevision,
      ),
    );
    // The same wish again is that post.
    const same = await value(createOnce(latest, wanted(), attempt));
    expect(same.postId).toBe(first.id);
    // Another one is another post.
    const other = wanted({ title: "A kettle" });
    const { postId } = await value(createOnce(latest, other, attempt));
    expect(postId).not.toBe(first.id);
    expect(count()).toBe(2);
    expect(made(first.id)).toMatchObject({
      title: "A toaster",
      body: "Springs, mostly.",
    });
    // And that one is made once, too.
    expect((await value(createOnce(latest, other, attempt))).postId).toBe(
      postId,
    );
    expect(count()).toBe(2);
  });
});

it("doesn't take the slot of a try for somebody else's", async () => {
  const attempt = freshAttempt();
  expect(withoutOurs(latest().posts, attempt, "noor")).toBe(latest().posts);
  newsroom.loseNextAnswer();
  await done(createOnce(latest, wanted({ slot: SUNDAY }), attempt));
  expect(count()).toBe(1);
  expect(withoutOurs(latest().posts, attempt, "noor").length).toBe(before);
  expect(withoutOurs(latest().posts, attempt, "dario").length).toBe(before + 1);
});

describe("the words of the last try", () => {
  // The sewing machine's.
  const taken = { at: Date.parse("2027-01-12T10:00:00Z"), slotId: "2-10:00" };
  const change = { title: "Two toasters", brief: "Four springs." };

  it("arrive also if the slot is taken", async () => {
    const attempt = freshAttempt();
    newsroom.loseNextAnswer();
    await done(createOnce(latest, wanted({ slot: taken }), attempt));
    const { postId, withoutSlot } = await value(
      createOnce(latest, wanted({ ...change, slot: taken }), attempt),
    );
    expect(withoutSlot?.code).toBe("SLOT_TAKEN");
    expect(made(postId)).toMatchObject(change);
    expect(count()).toBe(1);
  });

  it("arrive also if the snapshot is late", async () => {
    const attempt = freshAttempt();
    newsroom.loseNextAnswer();
    await done(createOnce(latest, wanted(), attempt));
    const { id } = latest().posts.at(-1)!;
    const from = Date.now() + 3000;
    const late = () => {
      const ready = latest();
      const posts = ready.posts.filter((one) => one.id !== id);
      return Date.now() >= from ? ready : { ...ready, posts };
    };
    const { postId } = await value(createOnce(late, wanted(change), attempt));
    expect(made(postId)).toMatchObject(change);
  });

  it("aren't said to be there if nobody can look", async () => {
    const attempt = freshAttempt();
    const { posts } = latest();
    const never = () => ({ ...latest(), posts });
    const why = await refusal(createOnce(never, wanted(change), attempt));
    expect(why.code).toBe("FAILED");
    // Which one it is, is known by then.
    expect(attempt.postId).toBe(latest().posts.at(-1)?.id);
  });

  it("aren't dropped if somebody changes the post at the same time", async () => {
    const attempt = freshAttempt();
    newsroom.loseNextAnswer();
    await done(createOnce(latest, wanted(), attempt));
    const first = latest().posts.at(-1)!;
    const { actions } = latest();
    const racing = () => ({
      ...latest(),
      actions: {
        ...actions,
        async editPost(...input: Parameters<typeof actions.editPost>) {
          await actions.editPost(
            first.id,
            { body: "Somebody else’s." },
            first.state.contentRevision,
          );
          return actions.editPost(...input);
        },
      },
    });
    const other = wanted(change);
    expect((await refusal(createOnce(racing, other, attempt))).code).toBe(
      "CONFLICT",
    );
    // The next try can't be in that post any more, so it gets one of its own.
    const { postId } = await value(createOnce(latest, other, attempt));
    expect(postId).not.toBe(first.id);
    expect(made(postId)).toMatchObject(change);
    expect(made(first.id).body).toBe("Somebody else’s.");
  });
});

describe("another wish with the same origin, as from a copy of the tab", () => {
  const copyOf = ({ origin }: { origin: string }) => ({
    ...freshAttempt(),
    origin,
  });
  it("is another post", async () => {
    const attempt = freshAttempt();
    const first = await value(createOnce(latest, wanted(), attempt));
    const other = wanted({ title: "A kettle" });
    const copy = copyOf(attempt);
    const second = await value(createOnce(latest, other, copy));
    expect(second.postId).not.toBe(first.postId);
    expect(made(first.postId).title).toBe("A toaster");
    expect(made(second.postId).title).toBe("A kettle");
  });
  it("is another post also at the second try", async () => {
    const attempt = freshAttempt();
    const first = await value(createOnce(latest, wanted(), attempt));
    const other = wanted({ title: "A kettle" });
    const copy = copyOf(attempt);
    newsroom.setOnline(false);
    await done(createOnce(latest, other, copy));
    newsroom.setOnline(true);
    const second = await value(createOnce(latest, other, copy));
    expect(second.postId).not.toBe(first.postId);
    expect(count()).toBe(2);
  });
});

describe("a slot that the post doesn't have any more", () => {
  it("isn't taken again against an editor, and the person is told", async () => {
    const attempt = freshAttempt();
    newsroom.loseNextAnswer();
    await done(createOnce(latest, wanted({ slot: SUNDAY }), attempt));
    const { id } = latest().posts.at(-1)!;
    await value(latest().actions.unschedule(id));
    const again = await value(
      createOnce(latest, wanted({ slot: SUNDAY }), attempt),
    );
    expect(again.postId).toBe(id);
    expect(made(id).schedule).toBeNull();
    expect(again.withoutSlot?.message).toBe(
      "Somebody has taken it out of its slot meanwhile.",
    );
  });

  it("is still asked for if the try with it never arrived", async () => {
    const attempt = freshAttempt();
    // Made without a slot, and nobody hears of it.
    newsroom.loseNextAnswer();
    await done(createOnce(latest, wanted(), attempt));
    newsroom.setOnline(false);
    const change = wanted({ slot: SUNDAY });
    expect((await refusal(createOnce(latest, change, attempt))).code).toBe(
      "OFFLINE",
    );
    newsroom.setOnline(true);
    const { postId, withoutSlot } = await value(
      createOnce(latest, change, attempt),
    );
    expect(withoutSlot).toBeNull();
    expect(made(postId).schedule?.slotId).toBe(SUNDAY.slotId);
  });

  it("is still asked for if only that step broke off", async () => {
    const attempt = freshAttempt();
    newsroom.setOnline(false);
    await done(createOnce(latest, wanted({ slot: SUNDAY }), attempt));
    newsroom.setOnline(true);
    const { actions } = latest();
    const broken = () => ({
      ...latest(),
      actions: {
        ...actions,
        schedule: () =>
          Promise.resolve({
            ok: false as const,
            error: { code: "FAILED" as const, message: "No." },
          }),
      },
    });
    await refusal(createOnce(broken, wanted({ slot: SUNDAY }), attempt));
    const { postId, withoutSlot } = await value(
      createOnce(latest, wanted({ slot: SUNDAY }), attempt),
    );
    expect(withoutSlot).toBeNull();
    expect(made(postId).schedule?.slotId).toBe("7-10:00");
    expect(count()).toBe(1);
  });
});

it("doesn't take an older post with the same words for its own", async () => {
  const older = await value(
    createOnce(latest, wanted({ slot: SUNDAY }), freshAttempt()),
  );
  const attempt = freshAttempt();
  newsroom.loseNextAnswer();
  await done(createOnce(latest, wanted({ slot: NEXT }), attempt));
  const mine = oursIn(latest().posts, attempt, "noor");
  expect(mine?.id).toBe(latest().posts.at(-1)?.id);
  expect(mine?.id).not.toBe(older.postId);
  const blank = freshAttempt();
  newsroom.setOnline(false);
  await done(createOnce(latest, wanted({ slot: SUNDAY }), blank));
  expect(oursIn(latest().posts, blank, "noor")).toBeNull();
});

describe("a slot that somebody else has taken", () => {
  const taken = wanted({
    // The sewing machine's.
    slot: { at: Date.parse("2027-01-12T10:00:00Z"), slotId: "2-10:00" },
  });
  it("doesn't cost the post", async () => {
    const { postId, withoutSlot } = await value(
      createOnce(latest, taken, freshAttempt()),
    );
    expect(withoutSlot?.code).toBe("SLOT_TAKEN");
    expect(made(postId).schedule).toBeNull();
  });
  it("is told also if the first answer got lost", async () => {
    const attempt = freshAttempt();
    newsroom.loseNextAnswer();
    await done(createOnce(latest, taken, attempt));
    const again = await value(createOnce(latest, taken, attempt));
    expect(again.withoutSlot?.code).toBe("SLOT_TAKEN");
    expect(count()).toBe(1);
  });
});

it("lets an author try again, who can't choose a slot", async () => {
  atDesk(newsroom, "mika");
  const attempt = freshAttempt();
  newsroom.loseNextAnswer();
  await done(createOnce(latest, wanted(), attempt));
  const change = wanted({ title: "Two toasters" });
  const { postId } = await value(createOnce(latest, change, attempt));
  expect(made(postId).title).toBe("Two toasters");
  expect(count()).toBe(1);
});
