import { seenIn } from "../../lib/revision.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleNewsroom, type Person } from "../../dev/sample.js";
import { done, value } from "../../dev/testing.js";
import type { MemoryNewsroom } from "../../lib/memory-newsroom.js";
import { roomOf } from "../../lib/room.js";
import { createDraft } from "./draft.js";
import { createDrafts } from "./open-drafts.js";
import { addPlace, changeMain, takeOut } from "./place-changes.js";
import { asTyped } from "./typed.js";

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2027-01-12T09:00:00Z") }));
afterEach(() => vi.useRealTimers());

const POST = "kettle";
const stored = (newsroom: MemoryNewsroom) =>
  newsroom.snapshot().posts.find((post) => post.id === POST)!;
const placeOf = (newsroom: MemoryNewsroom, id: string) =>
  stored(newsroom).state.destinations.find((one) => one.channelId === id);
const settled = () => vi.advanceTimersByTimeAsync(20_000);

/** Somebody with the post open. */
function writer(newsroom: MemoryNewsroom, who: Person) {
  const desk = newsroom.deskOf(who);
  const draft = createDraft({
    postId: POST,
    ready: () => desk.snapshot(),
    keep: () => true,
  });
  desk.subscribe(() => draft.look());
  const { actions } = desk.snapshot();
  return { draft, actions, room: roomOf(desk.snapshot()) };
}

/** Approve, pressed by somebody who has read all that is on their screen. */
const judge = (
  { draft }: ReturnType<typeof writer>,
  task: Parameters<typeof draft.judge>[1],
) => draft.judge(asTyped(draft.view(), "dario"), task);

/** In review, and approved while the place is out. */
async function approve(newsroom: MemoryNewsroom) {
  if (stored(newsroom).state.status !== "IN_REVIEW") {
    await value(
      newsroom
        .deskOf("noor")
        .snapshot()
        .actions.submit(POST, seenIn(stored(newsroom).state)),
    );
  }
  const { actions, posts } = newsroom.deskOf("dario").snapshot();
  await value(actions.approve(posts.find((one) => one.id === POST)!));
}

describe("a place that goes out and comes back", () => {
  it.each([0, 300, 700, 1000])(
    "has the words that were typed last, %i ms before",
    async (pause) => {
      const newsroom = sampleNewsroom({ delay: 400 });
      const noor = writer(newsroom, "noor");
      noor.draft.write("text:x", "My last words {link}");
      await vi.advanceTimersByTimeAsync(pause);
      const out = takeOut(noor, "x");
      await settled();
      expect(placeOf(newsroom, "x")).toBeUndefined();
      const answer = await out;
      if (!answer.ok || !answer.value) throw new Error("There is no way back.");
      await value(answer.value.go(null));
      expect(placeOf(newsroom, "x")?.text).toBe("My last words {link}");
      expect(noor.draft.view().words["text:x"]).toBe("My last words {link}");
    },
  );

  it("doesn’t take back an approval that nobody knew of, and keeps the words", async () => {
    const newsroom = sampleNewsroom({ delay: 40 });
    const noor = writer(newsroom, "noor");
    const text = placeOf(newsroom, "x")!.text!;
    const way = await value(takeOut(noor, "x"));
    await approve(newsroom);
    const answer = way!.go(null);
    await settled();
    expect(await answer).toMatchObject({ ok: false });
    expect(stored(newsroom).state.status).toBe("APPROVED");
    const { leftovers } = noor.draft.view();
    expect(leftovers).toMatchObject([{ field: "text:x", text: text.trim() }]);
    // Whoever knows of it may.
    await value(way!.go(noor.draft.approval()));
    expect(stored(newsroom).state.status).not.toBe("APPROVED");
    expect(placeOf(newsroom, "x")?.text).toBe(text);
  });

  it("keeps the words beside the post if somebody leaves it out after all", async () => {
    const newsroom = sampleNewsroom({ delay: 40 });
    const noor = writer(newsroom, "noor");
    const text = placeOf(newsroom, "x")!.text!;
    const way = await value(takeOut(noor, "x"));
    way!.leave();
    expect(noor.draft.view().leftovers).toMatchObject([{ text: text.trim() }]);
  });

  it("isn’t approved with a press from before it was on the screen again", async () => {
    const newsroom = sampleNewsroom({ delay: 40 });
    const noor = writer(newsroom, "noor");
    const dario = writer(newsroom, "dario");
    if (stored(newsroom).state.status !== "IN_REVIEW") {
      await value(noor.actions.submit(POST, seenIn(stored(newsroom).state)));
    }
    const way = await value(takeOut(dario, "x"));
    await settled();
    dario.draft.read();
    // The Undo is on its way, and the screen has no text for X yet.
    const back = way!.go(null);
    const pressed = judge(dario, (read) => dario.actions.approve(read));
    await settled();
    expect(await back).toMatchObject({ ok: true });
    expect(await pressed).toMatchObject({ ok: false });
    expect(stored(newsroom).state.status).toBe("IN_REVIEW");
    // Now it is.
    expect(
      await done(judge(dario, (read) => dario.actions.approve(read))),
    ).toMatchObject({ ok: true });
  });

  it("has no way back out of an approved post", async () => {
    const newsroom = sampleNewsroom({ delay: 40 });
    await approve(newsroom);
    const noor = writer(newsroom, "noor");
    expect(await value(takeOut(noor, "x"))).toBeNull();
  });
});

describe("a place that comes back after the post was closed and opened again", () => {
  it("leaves the words on the device that are typed there now", async () => {
    const newsroom = sampleNewsroom({ delay: 400 });
    const desk = newsroom.deskOf("noor");
    const items = new Map<string, string>();
    const drafts = createDrafts({
      newsroom: desk,
      storage: {
        get length() {
          return items.size;
        },
        clear: () => items.clear(),
        getItem: (key) => items.get(key) ?? null,
        key: (index) => [...items.keys()][index] ?? null,
        removeItem: (key) => void items.delete(key),
        setItem: (key, text) => void items.set(key, text),
      },
      openPage: () => ({
        session: "a",
        isAlive: () => Promise.resolve(true),
        end: () => undefined,
      }),
    });
    drafts.open(POST);
    const { actions } = desk.snapshot();
    const room = roomOf(desk.snapshot());
    const way = await value(
      takeOut({ draft: drafts.get(POST)!, actions, room }, "x"),
    );
    void drafts.leave(POST);
    await settled();
    expect(drafts.get(POST)).toBeNull();
    // An Undo, after which somebody types on before the answer is there.
    drafts.open(POST);
    const draft = drafts.get(POST)!;
    const back = way!.go(null);
    draft.write("excerpt", "Typed meanwhile");
    for (let step = 0; step < 40; step++) {
      await vi.advanceTimersByTimeAsync(50);
      const { excerpt } = stored(newsroom).state;
      const there = [excerpt, ...items.values()].join();
      expect(there, `step ${step}`).toContain("Typed meanwhile");
    }
    await settled();
    expect(await back).toMatchObject({ ok: true });
    expect(placeOf(newsroom, "x")).toBeDefined();
    expect(stored(newsroom).state.excerpt).toBe("Typed meanwhile");
  });
});

describe("another main place", () => {
  it("goes back only if nobody has approved it meanwhile", async () => {
    const newsroom = sampleNewsroom({ delay: 40 });
    const noor = writer(newsroom, "noor");
    const main = () =>
      stored(newsroom).state.destinations.find(({ role }) => role === "MAIN")!;
    const { id: other } = noor.room.publication.channels.find(
      ({ id }) =>
        id !== main().channelId &&
        noor.room.moduleOf(id)?.content.roles.includes("MAIN"),
    )!;
    const before = main().channelId;
    const way = await value(changeMain(noor, other));
    expect(main().channelId).toBe(other);
    await approve(newsroom);
    const refused = way!.go(null);
    await settled();
    expect(await refused).toMatchObject({ ok: false });
    expect(main().channelId).toBe(other);
    await value(way!.go(noor.draft.approval()));
    expect(main().channelId).toBe(before);
  });
});

describe("a place that was only just added", () => {
  const add = async (newsroom: MemoryNewsroom) => {
    const noor = writer(newsroom, "noor");
    const { channels } = noor.room.publication;
    const used = stored(newsroom).state.destinations.map((d) => d.channelId);
    const { id } = channels.find(
      (one) =>
        !used.includes(one.id) &&
        noor.room.moduleOf(one.id)?.content.roles.includes("COPY"),
    )!;
    return { noor, id, way: await value(addPlace(noor, id)) };
  };

  it("goes again, unless somebody has written for it since", async () => {
    const newsroom = sampleNewsroom({ delay: 40 });
    const { noor, id, way } = await add(newsroom);
    noor.draft.write(`text:${id}`, "Since then {link}");
    await settled();
    expect(await done(way!.go(null))).toMatchObject({ ok: false });
    expect(placeOf(newsroom, id)?.text).toBe("Since then {link}");
    noor.draft.write(`text:${id}`, "");
    await settled();
    await value(way!.go(null));
    expect(placeOf(newsroom, id)).toBeUndefined();
  });

  it("stays if the post was approved with it, unless somebody agrees", async () => {
    const newsroom = sampleNewsroom({ delay: 40 });
    const { noor, id, way } = await add(newsroom);
    // A copy goes out with the text of the post, so it needs none of its own.
    const copy = await done(
      noor.draft.change((on, { state }) =>
        noor.actions.setDestinations(
          POST,
          state.destinations.map(({ channelId, role }) => ({
            ...{ channelId, delayMinutes: 0 },
            role: channelId === id ? "COPY" : role,
          })),
          on,
        ),
      ),
    );
    expect(copy.ok).toBe(true);
    await approve(newsroom);
    expect(await done(way!.go(null))).toMatchObject({ ok: false });
    expect(stored(newsroom).state.status).toBe("APPROVED");
    await value(way!.go(noor.draft.approval()));
    expect(placeOf(newsroom, id)).toBeUndefined();
  });
});
