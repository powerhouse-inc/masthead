/**
 * Servers that don't keep the promises of `newsroom.ts`, or answer badly. The
 * page never asks without a pause, never goes round in circles, says how it is,
 * and has all the words in the end.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleNewsroom } from "../../dev/sample.js";
import type { Actions, Answering, Ready, Refusal } from "../../lib/newsroom.js";
import { createDraft } from "./draft.js";

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2027-01-12T09:00:00Z") }));
afterEach(() => vi.useRealTimers());

const POST = "kettle";
const no = (code: "OFFLINE" | "SIGNED_OUT" | "FAILED" | "BUSY"): Refusal => ({
  code,
  message: `It is ${code}.`,
});

/** Noor's page at a server whose `editPost` is `edit`, as long as it is bad. */
function at(
  edit: (real: Actions["editPost"]) => Actions["editPost"],
  over: (ready: Ready) => Ready | null = (ready) => ready,
) {
  const newsroom = sampleNewsroom({ delay: 20 });
  const server = { isBad: true, calls: 0, isIn: true };
  const editPost: Actions["editPost"] = (...input) => {
    server.calls++;
    const real: Actions["editPost"] = (...same) =>
      newsroom.snapshot().actions.editPost(...same);
    return (server.isBad ? edit(real) : real)(...input);
  };
  const draft = createDraft({
    postId: POST,
    keep: () => true,
    ready() {
      const now = newsroom.snapshot();
      if (!server.isIn) return null;
      const ready = { ...now, actions: { ...now.actions, editPost } };
      return server.isBad ? over(ready) : ready;
    },
  });
  newsroom.subscribe(() => draft.look());
  const state = () =>
    newsroom.snapshot().posts.find(({ id }) => id === POST)!.state;
  return { newsroom, server, draft, state };
}
const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);
const refusing = (error: Refusal) => () => (): Answering<number> =>
  new Promise((resolve) => setTimeout(() => resolve({ ok: false, error }), 20));

describe("a server that says no", () => {
  it.each(["OFFLINE", "FAILED", "SIGNED_OUT", "BUSY"] as const)(
    "isn't asked again and again: %s, though it is there",
    async (code) => {
      const { server, draft, state } = at(refusing(no(code)));
      draft.write("title", "Mine");
      await wait(120);
      expect(draft.view().saving).toMatchObject({
        is: "unsaved",
        why: { code },
      });
      // At 1, 5, 15, 45 and 105 seconds.
      expect(server.calls).toBeLessThanOrEqual(5);
      const before = server.calls;
      draft.write("title", "Mine, and more");
      await wait(5);
      expect(server.calls).toBe(before);
      // It recovers without anybody typing.
      server.isBad = false;
      await wait(61);
      expect(state().title).toBe("Mine, and more");
      expect(draft.view().saving.is).toBe("saved");
    },
  );

  it("gets all other texts if it breaks at one of them for ever", async () => {
    const { server, draft, state } = at((real) => (id, change, on) => {
      const answer = refusing(no("FAILED"))();
      return "title" in change ? answer() : real(id, change, on);
    });
    draft.write("title", "It breaks at this");
    draft.write("excerpt", "Not at this");
    draft.write("slug", "nor-at-this");
    draft.write("text:x", "Nor here {link}");
    draft.write("brief", "Nor there");
    await wait(130);
    const { excerpt, slug, brief, destinations } = state();
    expect({ excerpt, slug, brief }).toEqual({
      ...{ excerpt: "Not at this", slug: "nor-at-this", brief: "Nor there" },
    });
    expect(destinations.some(({ text }) => text === "Nor here {link}")).toBe(
      true,
    );
    expect(draft.view().saving).toMatchObject({ is: "unsaved" });
    const { calls } = server;
    await wait(300);
    // Still once a minute, and never more.
    expect(server.calls - calls).toBeLessThanOrEqual(5);
    server.isBad = false;
    await wait(61);
    expect(state().title).toBe("It breaks at this");
    expect(draft.view().saving.is).toBe("saved");
  });

  it("saves at once when the person is signed in again", async () => {
    const { newsroom, server, draft, state } = at(refusing(no("SIGNED_OUT")));
    draft.write("title", "Mine");
    await wait(2);
    server.isIn = false;
    draft.look();
    draft.write("title", "Mine, typed while signed out");
    await wait(300);
    expect(server.calls).toBe(1);
    server.isIn = true;
    server.isBad = false;
    // The newsroom says that something has changed.
    newsroom.setAi(false);
    await wait(1);
    expect(state().title).toBe("Mine, typed while signed out");
  });

  it("refuses each text by itself, and one that is right gets through", async () => {
    const { draft, state } = at((real) => (id, change, on) => {
      const message = "The title is too long.";
      return (change.title?.length ?? 0) > 20
        ? Promise.resolve({ ok: false, error: { code: "INVALID", message } })
        : real(id, change, on);
    });
    draft.write("title", "A title that is much too long");
    draft.write("body", "A new text.");
    draft.write("tags", "one, two");
    await wait(5);
    expect(state()).toMatchObject({
      body: "A new text.",
      tags: ["one", "two"],
    });
    const { refused, saving } = draft.view();
    expect([...refused.keys()]).toEqual(["title"]);
    expect(saving).toMatchObject({ is: "unsaved" });
    draft.write("title", "A shorter one");
    await wait(5);
    expect(state().title).toBe("A shorter one");
    expect(draft.view().saving.is).toBe("saved");
  });

  it("is asked again about what it refused, if somebody wants that", async () => {
    const taken = { code: "REFUSED", message: "Taken." } as const;
    const { server, draft, state } = at(refusing(taken));
    draft.write("slug", "the-kettle");
    await wait(90);
    expect(server.calls).toBe(1);
    expect(draft.view().refused.has("slug")).toBe(true);
    server.isBad = false;
    draft.retry();
    await wait(1);
    expect(state().slug).toBe("the-kettle");
  });
});

describe("a server whose posts go back", () => {
  it("isn't asked in circles, and nothing on the page goes", async () => {
    const newsroom = sampleNewsroom({ delay: 20 });
    const old = newsroom.snapshot().posts.find(({ id }) => id === POST)!;
    const real = newsroom.snapshot().actions;
    let [isOld, calls] = [false, 0];
    const draft = createDraft({
      postId: POST,
      keep: () => true,
      ready() {
        const now = newsroom.snapshot();
        const posts = isOld ? [old] : now.posts;
        const editPost: Actions["editPost"] = (...input) => {
          calls++;
          const message = "Changed.";
          return isOld
            ? Promise.resolve({
                ok: false,
                error: { code: "CONFLICT", message, newer: old },
              })
            : real.editPost(...input);
        };
        return { ...now, posts, actions: { ...now.actions, editPost } };
      },
    });
    newsroom.subscribe(() => draft.look());
    draft.write("title", "Saved");
    await wait(2);
    isOld = true;
    newsroom.setAi(false);
    draft.write("title", "Saved, and more");
    calls = 0;
    await wait(20);
    expect(calls).toBeLessThanOrEqual(4);
    expect(draft.view()).toMatchObject({
      words: { title: "Saved, and more" },
      saving: { is: "unsaved", why: { message: /older version/ } },
    });
    isOld = false;
    await wait(61);
    expect(draft.view().saving.is).toBe("saved");
  });

  it("nor in circles by conflicts without end", async () => {
    const { newsroom, draft, server } = at((_) => async (id) => {
      const [post] = newsroom.snapshot().posts.filter((one) => one.id === id);
      const { state } = post;
      const { actions } = newsroom.deskOf("dario").snapshot();
      const excerpt = `Again ${server.calls}`;
      await actions.editPost(id, { excerpt }, state.contentRevision);
      const newer = newsroom.snapshot().posts.find((one) => one.id === id)!;
      const message = "Changed.";
      return { ok: false, error: { code: "CONFLICT", message, newer } };
    });
    draft.write("title", "Mine");
    await wait(3);
    expect(server.calls).toBe(8);
    expect(draft.view().saving).toMatchObject({ is: "unsaved" });
    server.isBad = false;
    await wait(10);
    expect(draft.view().saving.is).toBe("saved");
  });
});

describe("a server that makes something else of a text", () => {
  it("causes no clash with oneself, and no saving without end", async () => {
    const trims = at((real) => (id, change, on) => {
      const { title } = change;
      const next = title == null ? change : { ...change, title: title.trim() };
      return real(id, next, on);
    });
    const { draft, server, state } = trims;
    draft.write("title", "A title ");
    await vi.advanceTimersByTimeAsync(810);
    draft.write("title", "A title that goes on ");
    await wait(20);
    expect(draft.view().clashes.size).toBe(0);
    expect(state().title).toBe("A title that goes on");
    expect(draft.view()).toMatchObject({
      saving: { is: "saved" },
      words: { title: "A title that goes on" },
    });
    expect(server.calls).toBe(2);
  });
});
