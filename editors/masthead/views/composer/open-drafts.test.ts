import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleNewsroom } from "../../dev/sample.js";
import type { Newsroom, Ready } from "../../lib/newsroom.js";
import { createKeeper, TRAY } from "./keeper.js";
import { createDrafts } from "./open-drafts.js";

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2027-01-12T09:00:00Z") }));
afterEach(() => vi.useRealTimers());

const settled = () => vi.advanceTimersByTimeAsync(20_000);

const shelfOf = (
  items: Map<string, string>,
  state = { isFull: false },
): Storage => ({
  get length() {
    return items.size;
  },
  clear: () => items.clear(),
  getItem: (key) => items.get(key) ?? null,
  key: (index) => [...items.keys()][index] ?? null,
  removeItem: (key) => void items.delete(key),
  setItem(key, value) {
    if (state.isFull) throw new DOMException("Full", "QuotaExceededError");
    items.set(key, value);
  },
});

/** Noor's browser, in which posts can disappear and she can be signed out. */
function browser() {
  const inside = sampleNewsroom({ delay: 20 });
  const door = { isIn: true, gone: new Set<string>(), publicationId: "" };
  const listeners = new Set<() => void>();
  const newsroom: Newsroom = {
    snapshot() {
      const now: Ready = inside.snapshot();
      if (!door.isIn) return { status: "signed-out", signIn: () => undefined };
      const posts = now.posts.filter(({ id }) => !door.gone.has(id));
      const editPost: Ready["actions"]["editPost"] = (id, ...rest) =>
        door.gone.has(id)
          ? Promise.resolve({
              ok: false,
              error: { code: "REFUSED", message: "This post isn’t there." },
            })
          : now.actions.editPost(id, ...rest);
      const id = door.publicationId || now.publication.id;
      const publication = { ...now.publication, id };
      return {
        ...{ ...now, publication, posts },
        actions: { ...now.actions, editPost },
      };
    },
    subscribe(onChange) {
      listeners.add(onChange);
      const stop = inside.subscribe(onChange);
      return () => {
        listeners.delete(onChange);
        stop();
      };
    },
  };
  const items = new Map<string, string>();
  const state = { isFull: false };
  const storage = shelfOf(items, state);
  const alive = new Set<string>();
  const open = (session: string) => {
    alive.add(session);
    return createDrafts({
      newsroom,
      storage,
      openPage: () => ({
        session,
        isAlive: (other) => Promise.resolve(alive.has(other)),
        end: () => void alive.delete(session),
      }),
    });
  };
  const change = (next: Partial<typeof door>) => {
    Object.assign(door, next);
    for (const listener of [...listeners]) listener();
  };
  const post = (id = "kettle") =>
    inside.snapshot().posts.find((one) => one.id === id)!.state;
  return { inside, items, alive, open, change, post, device: state };
}

describe("words that somebody has left unsaved", () => {
  it("are listed on other screens until they are saved", async () => {
    const { inside, open, post } = browser();
    const drafts = open("a");
    drafts.open("kettle");
    drafts.get("kettle")!.write("excerpt", "From the train");
    inside.setOnline(false);
    expect(await drafts.unsaved()).toEqual([]);
    void drafts.leave("kettle");
    await settled();
    expect(await drafts.unsaved()).toMatchObject([
      { postId: "kettle", title: post().title, isGone: false },
    ]);
    inside.setOnline(true);
    await settled();
    expect(post().excerpt).toBe("From the train");
    expect(await drafts.unsaved()).toEqual([]);
    expect(drafts.get("kettle")).toBeNull();
  });

  it("aren’t what a closed tab has begun on New post", async () => {
    const { items, open } = browser();
    const { publication, me } = sampleNewsroom().snapshot();
    const closed = createKeeper({
      storage: shelfOf(items),
      publicationId: publication.id,
      personId: me.id,
      session: "a",
      isAlive: () => Promise.resolve(false),
    });
    closed.small("kettle", "note").write("A note");
    closed.small(...TRAY).write('{"drafts":[],"ideas":[],"line":"A lamp"}');
    const drafts = open("b");
    expect(await drafts.unsaved()).toEqual([]);
    // Nor does it hide a note for a post that is gone.
    closed.small("no-such-post", "note").write("Another note");
    expect(await drafts.unsaved()).toMatchObject([
      { postId: "no-such-post", isGone: true },
    ]);
  });

  it("stay with their publication, though the same person goes to another", async () => {
    const { change, items, open, post } = browser();
    const drafts = open("a");
    drafts.open("kettle");
    const before = post().excerpt;
    drafts.get("kettle")!.write("excerpt", "For the first one");
    change({ publicationId: "another" });
    await settled();
    // Nothing goes to a post of another publication, and nothing is shown there.
    expect(post().excerpt).toBe(before);
    const others = open("b");
    expect(await others.unsaved()).toEqual([]);
    expect([...items.values()].join()).toContain("For the first one");
    change({ publicationId: "" });
    await settled();
    expect(post().excerpt).toBe("For the first one");
  });

  it("are listed after a crash, also without opening the post", async () => {
    const { inside, alive, open } = browser();
    inside.setOnline(false);
    const first = open("a");
    first.open("kettle");
    first.get("kettle")!.write("excerpt", "Mine");
    alive.delete("a");
    const second = open("b");
    const [found] = await second.unsaved();
    expect(found).toMatchObject({ postId: "kettle", isGone: false });
    expect(found.copies[0].kept.mine).toEqual({ excerpt: "Mine" });
    second.open("kettle");
    void second.takeIn("kettle", found.copies[0]);
    await settled();
    expect(second.get("kettle")!.view().words.excerpt).toBe("Mine");
    expect(await second.unsaved()).toEqual([]);
  });

  it.each([false, true])(
    "can be reached if the post is gone, device full: %s",
    async (isFull) => {
      const { open, change, items, device } = browser();
      const drafts = open("a");
      drafts.open("kettle");
      device.isFull = isFull;
      drafts.get("kettle")!.write("body", "All that is left.");
      change({ gone: new Set(["kettle"]) });
      void drafts.leave("kettle");
      await settled();
      expect(items.size).toBe(isFull ? 0 : 1);
      const [found] = await drafts.unsaved();
      expect(found).toMatchObject({ postId: "kettle", isGone: true });
      const [copy] = found.copies;
      expect(copy.kept.mine.body).toBe("All that is left.");
      const back = drafts.forget(copy);
      expect(await drafts.unsaved()).toEqual([]);
      back();
      expect(await drafts.unsaved()).toHaveLength(1);
      // The post is there again after all.
      device.isFull = false;
      change({ gone: new Set() });
      drafts.open("kettle");
      // It is put in by itself, since nobody has changed the post.
      expect(await drafts.older("kettle")).toHaveLength(0);
      await settled();
      expect(drafts.get("kettle")!.view().words.body).toBe("All that is left.");
      expect(items.size).toBe(0);
    },
  );
});

describe("words of a page that is gone", () => {
  /** Somebody types without a network, and the page is loaded again. */
  async function left() {
    const all = browser();
    all.inside.setOnline(false);
    const first = all.open("a");
    first.open("kettle");
    first.get("kettle")!.write("excerpt", "From the train");
    // It does nothing more, or it would save the words itself.
    first.stop();
    await settled();
    expect(all.alive.size).toBe(0);
    return { ...all, second: all.open("b") };
  }

  it("go out by themselves once the network is back, wherever one is", async () => {
    const { inside, second, post, items } = await left();
    expect(await second.unsaved()).toHaveLength(1);
    await settled();
    expect(post().excerpt).not.toBe("From the train");
    inside.setOnline(true);
    await settled();
    expect(post().excerpt).toBe("From the train");
    expect(await second.unsaved()).toEqual([]);
    expect(items.size).toBe(0);
  });

  it("are in the text at once if its post is opened, also without a network", async () => {
    const { inside, second, post } = await left();
    second.open("kettle");
    await settled();
    expect(second.get("kettle")!.view().words.excerpt).toBe("From the train");
    expect(await second.older("kettle")).toEqual([]);
    inside.setOnline(true);
    await settled();
    expect(post().excerpt).toBe("From the train");
  });

  it("wait for the person if somebody has changed that text", async () => {
    const { inside, second, post } = await left();
    const dario = inside.deskOf("dario").snapshot();
    const words = { excerpt: "Somebody else's" };
    const { contentRevision } = post();
    const [edited] = await Promise.all([
      dario.actions.editPost("kettle", words, contentRevision),
      settled(),
    ]);
    expect(edited.ok).toBe(true);
    inside.setOnline(true);
    second.open("kettle");
    await settled();
    expect(post().excerpt).toBe("Somebody else's");
    expect(await second.older("kettle")).toHaveLength(1);
  });
});

describe("words that can’t go out by themselves", () => {
  async function left(before: (all: ReturnType<typeof browser>) => unknown) {
    const all = browser();
    all.inside.setOnline(false);
    const first = all.open("a");
    first.open("kettle");
    first.get("kettle")!.write("excerpt", "From the train");
    first.end();
    await before(all);
    await settled();
    const second = all.open("b");
    // Nobody is asked while it isn't clear how things are.
    expect(await second.unsaved()).toMatchObject([{ held: null }]);
    all.inside.setOnline(true);
    await settled();
    return { ...all, second };
  }
  const dario = ({ inside }: ReturnType<typeof browser>) =>
    inside.deskOf("dario").snapshot();

  it("are told with both versions, if the post was approved", async () => {
    const { second, post } = await left(async (all) => {
      const { posts, actions } = dario(all);
      const [answer] = await Promise.all([
        actions.approve(posts.find(({ id }) => id === "kettle")!),
        settled(),
      ]);
      expect(answer).toMatchObject({ ok: true });
    });
    expect(post().status).toBe("APPROVED");
    const [one, ...others] = await second.unsaved();
    expect(others).toEqual([]);
    expect(one).toMatchObject({
      ...{ postId: "kettle", held: "approved" },
      versions: [
        { field: "excerpt", mine: "From the train", theirs: post().excerpt },
      ],
    });
  });

  it("and if somebody has changed the same text", async () => {
    const { second } = await left(async (all) => {
      const { contentRevision } = all.post();
      const words = { excerpt: "By Dario" };
      await Promise.all([
        dario(all).actions.editPost("kettle", words, contentRevision),
        settled(),
      ]);
    });
    expect(await second.unsaved()).toMatchObject([
      {
        held: "changed",
        versions: [{ mine: "From the train", theirs: "By Dario" }],
      },
    ]);
  });
});

describe("words whose answer got lost", () => {
  it("are one’s own, so what was typed since goes on by itself", async () => {
    const { inside, items, open, post } = browser();
    const { publication, me } = inside.snapshot();
    const base = { excerpt: post().excerpt };
    // It arrived, and the page was closed before it heard of it.
    const sent = { excerpt: "Arrived" };
    const saved = inside
      .snapshot()
      .actions.editPost("kettle", sent, post().contentRevision);
    await settled();
    expect((await saved).ok).toBe(true);
    createKeeper({
      storage: shelfOf(items),
      publicationId: publication.id,
      personId: me.id,
      session: "a",
      isAlive: () => Promise.resolve(false),
    }).keep("kettle", {
      ...{ at: Date.now(), title: "", base, sent, leftovers: [] },
      mine: { excerpt: "Arrived, and more" },
    });
    const second = open("b");
    second.open("tram");
    await settled();
    expect(post().excerpt).toBe("Arrived, and more");
    expect(await second.unsaved()).toEqual([]);
  });
});

describe("a device that is full", () => {
  it("is never said to keep anything, on no screen and not at the door", async () => {
    const { inside, open, device } = browser();
    const drafts = open("a");
    drafts.open("sewing");
    device.isFull = true;
    drafts.get("sewing")!.write("title", "Held");
    drafts.small("tram", "note").set("Half a note");
    void drafts.leave("sewing");
    await settled();
    expect(await drafts.unsaved()).toMatchObject([
      { postId: "sewing", isKept: false },
    ]);
    const left = drafts.saveAll();
    await settled();
    expect(await left).toMatchObject([
      { isKept: false, text: expect.stringMatching(/copy them\.$/) as string },
      { isKept: false, text: expect.stringMatching(/copy it\.$/) as string },
    ]);
    device.isFull = false;
    inside.setOnline(false);
    drafts.open("sewing");
    drafts.get("sewing")!.write("title", "Held, and kept");
    await settled();
    void drafts.leave("sewing");
    await settled();
    expect(await drafts.unsaved()).toMatchObject([{ isKept: true }]);
  });
});

describe("what was typed beside a post that is gone", () => {
  it("is still shown, whoever's page it was", async () => {
    const { open, change, alive } = browser();
    const first = open("a");
    first.small("kettle", "note").set("Half a note");
    first.small("tram", "change").set("Shorter, please");
    alive.delete("a");
    const drafts = open("b");
    expect(await drafts.unsaved()).toEqual([]);
    change({ gone: new Set(["kettle"]) });
    const [found, ...others] = await drafts.unsaved();
    expect(others).toEqual([]);
    expect(found).toMatchObject({
      postId: "kettle",
      isGone: true,
      copies: [],
      beside: [{ text: "Half a note" }],
    });
    found.beside[0].forget();
    expect(await drafts.unsaved()).toEqual([]);
  });
});

describe("an Undo that is pressed once the screen is gone", () => {
  it("brings the words back into the post", async () => {
    const { open, post } = browser();
    const drafts = open("a");
    drafts.open("sewing");
    const draft = drafts.get("sewing")!;
    draft.write("excerpt", "Held back");
    const undo = draft.revert();
    void drafts.leave("sewing");
    await settled();
    expect(drafts.get("sewing")).toBeNull();
    undo();
    await settled();
    // The post is approved, so it waits for an answer, and is listed.
    expect(await drafts.unsaved()).toMatchObject([{ postId: "sewing" }]);
    expect(drafts.get("sewing")!.view().words.excerpt).toBe("Held back");
    expect(post("sewing").excerpt).not.toBe("Held back");
  });

  it("keeps them on the device while nobody is signed in", async () => {
    const { open, change, items } = browser();
    const drafts = open("a");
    drafts.open("sewing");
    const draft = drafts.get("sewing")!;
    draft.write("excerpt", "Held back");
    const undo = draft.revert();
    void drafts.leave("sewing");
    await settled();
    change({ isIn: false });
    undo();
    expect(items.size).toBe(1);
    change({ isIn: true });
    drafts.open("sewing");
    await settled();
    expect(drafts.get("sewing")!.view().words.excerpt).toBe("Held back");
  });
});

describe("signing out", () => {
  it("elsewhere loses nothing, and all is saved once the person is back", async () => {
    const { open, change, items, post } = browser();
    const drafts = open("a");
    drafts.open("kettle");
    drafts.get("kettle")!.write("excerpt", "Typed right before");
    change({ isIn: false });
    void drafts.leave("kettle");
    await settled();
    expect(items.size).toBe(1);
    expect(await drafts.unsaved()).toEqual([]);
    change({ isIn: true });
    await settled();
    expect(post().excerpt).toBe("Typed right before");
    expect(items.size).toBe(0);
  });

  it("here saves first, and says what can't be saved", async () => {
    const { inside, open, post } = browser();
    const drafts = open("a");
    drafts.open("kettle");
    drafts.get("kettle")!.write("excerpt", "Saved on the way out");
    const first = drafts.saveAll();
    await settled();
    expect(await first).toEqual([]);
    expect(post().excerpt).toBe("Saved on the way out");

    drafts.open("sewing");
    drafts.get("sewing")!.write("title", "Held");
    drafts.small("tram", "note").set("Half a note");
    inside.setOnline(false);
    drafts.get("kettle")!.write("excerpt", "Offline");
    const second = drafts.saveAll();
    await settled();
    const texts = (await second).map(({ text }) => text);
    expect(texts).toEqual([
      expect.stringMatching(/^“.*”: .*(offline|connection)/i),
      expect.stringMatching(/isn’t saved yet\.$/),
      expect.stringMatching(
        /^“.*tram.*”: What you wrote beside it isn’t sent/i,
      ),
    ]);
    expect((await second).every(({ isKept }) => isKept)).toBe(true);
  });

  it("doesn't wait forever for a server that is silent", async () => {
    const { inside, open } = browser();
    const drafts = open("a");
    drafts.open("kettle");
    const { actions } = inside.snapshot();
    vi.spyOn(actions, "editPost").mockReturnValue(new Promise(() => undefined));
    drafts.get("kettle")!.write("excerpt", "Mine");
    const left = drafts.saveAll();
    await settled();
    expect(await left).toMatchObject([
      { text: expect.stringMatching(/doesn’t answer/) as string },
    ]);
  });
});
