import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer } from "../../lib/newsroom.js";
import { createKeeper } from "./keeper.js";
import { createOutbox } from "./outbox.js";
import { createSmallText, joinLines } from "./small.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function device() {
  const items = new Map<string, string>();
  const alive = new Set<string>();
  const state = { isFull: false };
  const storage: Storage = {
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
  };
  /** The note in a page of its own. */
  const page = async (session: string, name = "note") => {
    alive.add(session);
    const keeper = createKeeper({
      storage,
      publicationId: "p",
      personId: "noor",
      session,
      isAlive: (other) => Promise.resolve(alive.has(other)),
    });
    const text = createSmallText(keeper, "kettle", name, joinLines);
    await vi.advanceTimersByTimeAsync(0);
    return text;
  };
  return { items, alive, state, page };
}

describe("a small text", () => {
  it("is there again after a crash, and stays apart in two tabs", async () => {
    const { alive, items, page } = device();
    const [one, other] = [await page("a"), await page("b")];
    one.set("In the first tab");
    other.set("In the second tab");
    expect([one.get(), other.get()]).toEqual([
      "In the first tab",
      "In the second tab",
    ]);
    alive.delete("a");
    alive.delete("b");
    const third = await page("c");
    expect(third.get()).toBe("In the first tab\nIn the second tab");
    // They are in one place now, not in three.
    expect(items.size).toBe(1);
    third.set("");
    expect(items.size).toBe(0);
  });

  it("says if the device doesn't have it", async () => {
    const { state, page } = device();
    const text = await page("a");
    text.set("One");
    expect(text.isKept()).toBe(true);
    state.isFull = true;
    text.set("One two");
    expect(text.get()).toBe("One two");
    expect(text.isKept()).toBe(false);
    text.set("");
    expect(text.isKept()).toBe(true);
  });
});

describe("a note", () => {
  function outbox() {
    const { page, alive, ...rest } = device();
    const answers: ((answer: Answer) => void)[] = [];
    const said: string[] = [];
    const comment = (text: string) => {
      said.push(text);
      return new Promise<Answer>((resolve) => answers.push(resolve));
    };
    const open = async (session: string, count = (_: string) => 0) => {
      const typed = await page(session);
      const sent = await page(session, "note-sent");
      return { typed, box: createOutbox({ typed, sent, comment, count }) };
    };
    const say = async (answer: Answer) => {
      await vi.advanceTimersByTimeAsync(0);
      answers.shift()?.(answer);
      await vi.advanceTimersByTimeAsync(0);
    };
    return { ...rest, alive, open, say, said };
  }
  const OK: Answer = { ok: true, value: undefined };
  const NO: Answer = { ok: false, error: { code: "OFFLINE", message: "Off" } };

  it("leaves what is typed while another one is on its way", async () => {
    const { open, say, said } = outbox();
    const { typed, box } = await open("a");
    typed.set("the first thought");
    const sending = box.send();
    expect(typed.get()).toBe("");
    expect(box.view()).toEqual(["the first thought"]);
    typed.set("and the second thought");
    await say(OK);
    expect((await sending)?.ok).toBe(true);
    expect(typed.get()).toBe("and the second thought");
    expect(box.view()).toEqual([]);
    // The next one can go at once, too.
    void box.send();
    typed.set("three");
    void box.send();
    expect(box.view()).toEqual(["and the second thought", "three"]);
    await say(OK);
    await say(OK);
    expect(said).toEqual([
      "the first thought",
      "and the second thought",
      "three",
    ]);
  });

  it("comes back before what was typed since, if it is refused", async () => {
    const { open, say } = outbox();
    const { typed, box } = await open("a");
    typed.set("first");
    const sending = box.send();
    typed.set("second");
    void box.send();
    typed.set("third");
    await say(NO);
    expect(await sending).toEqual(NO);
    expect(typed.get()).toBe("first\nsecond\nthird");
    expect(box.view()).toEqual([]);
  });

  it("comes back also if the post has the same one from before", async () => {
    const { open, say } = outbox();
    const { typed, box } = await open("a", () => 1);
    typed.set("Looks good");
    const sending = box.send();
    await say(NO);
    expect(await sending).toEqual(NO);
    expect(typed.get()).toBe("Looks good");
  });

  it("counts as sent if it is there, although the answer got lost", async () => {
    const { open, say } = outbox();
    let count = 1;
    const { typed, box } = await open("a", () => count);
    typed.set("Looks good");
    const sending = box.send();
    count = 2;
    await say(NO);
    expect((await sending)?.ok).toBe(true);
    expect(typed.get()).toBe("");
  });

  it("is offered again after a crash, unless it had arrived", async () => {
    const { alive, open } = outbox();
    const { typed, box } = await open("a");
    typed.set("arrived");
    void box.send();
    typed.set("not sent");
    void box.send();
    typed.set("being typed");
    alive.delete("a");
    const next = await open("b", (text) => (text === "arrived" ? 1 : 0));
    expect(next.typed.get()).toBe("not sent\nbeing typed");
  });
});
