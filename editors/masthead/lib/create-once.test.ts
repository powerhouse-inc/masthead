import { beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { atDesk, done, refusal, value } from "../dev/testing.js";
import {
  createOnce,
  freshAttempt,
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
