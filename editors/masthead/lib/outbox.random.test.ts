/**
 * Somebody types, sends, leaves, comes back and reloads on a connection that
 * breaks at any moment. Whatever the order: each draft and each idea is there
 * once in the end, with the last words that were typed for it.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { openDraft, type NewDraft } from "./new-draft.js";
import type { Actions, Answering, Ready } from "./newsroom.js";
import { createOutbox } from "./outbox.js";
import { placeIn } from "./place.js";
import { roomOf } from "./room.js";
import { createTray, draftFor, itemOf, putDraft } from "./tray.js";

const SEEDS = 60;
const STEPS = 40;

/** The same numbers for the same seed. */
function dice(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
}

function person(seed: number) {
  const roll = dice(seed);
  const newsroom = sampleNewsroom({ delay: 50 + roll(1500) });
  const before = newsroom.snapshot().posts.length;
  /** The last title of each draft, and all ideas. */
  const wanted = new Map<string, string>();
  const ideas: string[] = [];
  let kept = new Map<string, string>();
  let count = 0;

  /** A page, until it is reloaded. Then nobody hears its answers any more. */
  function page(shelf: Map<string, string>) {
    let hasEnded = false;
    const isOver = () => hasEnded;
    const never = new Promise<never>(() => undefined);
    const store = {
      getItem: (key: string) => shelf.get(key) ?? null,
      setItem: (key: string, value: string) => void shelf.set(key, value),
      removeItem: (key: string) => void shelf.delete(key),
    };
    type Act = (...input: unknown[]) => Answering<unknown>;
    const wired = new Map<Actions, Actions>();
    const latest = (): Ready => {
      const ready = newsroom.snapshot();
      const entries = Object.entries(
        ready.actions as unknown as Record<string, Act>,
      ).map(([name, act]): [string, Act] => [
        name,
        async (...input: unknown[]) => {
          if (isOver()) return never;
          const answer = await act(...input);
          return isOver() ? never : answer;
        },
      ]);
      const actions =
        wired.get(ready.actions) ??
        (Object.fromEntries(entries) as unknown as Actions);
      wired.set(ready.actions, actions);
      return { ...ready, actions };
    };
    const tray = createTray(() => store, "tray");
    const outbox = createOutbox(latest, tray);
    return { tray, outbox, end: () => (hasEnded = true) };
  }
  let now = page(kept);
  const open = (): NewDraft =>
    openDraft({
      place: placeIn("#/new"),
      kept: draftFor(now.tray.get()),
      last: null,
      room: roomOf(newsroom.snapshot()),
    }).draft;
  /** What the screen holds, which may be older than what the tray knows. */
  let form = open();

  const steps = {
    type() {
      // A draft that has become a post has left the screen by then.
      if (wanted.has(form.id) && !itemOf(now.tray.get(), form.id)) {
        form = open();
      }
      form = { ...form, title: `Draft ${count++}` };
      if (roll(3) === 0) form = { ...form, when: { kind: "later" } };
      wanted.set(form.id, form.title);
      now.tray.set((all) => putDraft(all, form));
    },
    send: () => void now.outbox.sendDraft(form.id),
    other() {
      form = open();
    },
    idea() {
      ideas.push(`Idea ${count++}`);
      void now.outbox.saveIdea(ideas.at(-1)!);
    },
    again() {
      for (const { draft } of now.tray.get().drafts) {
        void now.outbox.sendDraft(draft.id);
      }
      for (const { id } of now.tray.get().ideas) void now.outbox.retryIdea(id);
    },
    lose: () => newsroom.loseNextAnswer(),
    network: () => newsroom.setOnline(roll(2) === 0),
    reload() {
      now.end();
      kept = new Map(kept);
      now = page(kept);
      form = open();
    },
  };
  const names = Object.keys(steps) as (keyof typeof steps)[];
  const often = [...names, "type", "send", "type", "send"] as typeof names;
  return {
    async live() {
      for (let step = 0; step < STEPS; step++) {
        steps[often[roll(often.length)]]();
        await vi.advanceTimersByTimeAsync(roll(3) === 0 ? 0 : roll(2500));
      }
      // In the end everything can get through.
      for (let turn = 0; turn < 6; turn++) {
        newsroom.setOnline(true);
        await vi.advanceTimersByTimeAsync(60_000);
        steps.again();
      }
      await vi.advanceTimersByTimeAsync(60_000);
    },
    left: () => now.tray.get(),
    made: () =>
      newsroom
        .snapshot()
        .posts.slice(before)
        .map(({ state }) => `${state.status} ${state.title}`)
        .sort(),
    wanted: () =>
      [
        ...[...wanted.values()].map((title) => `DRAFT ${title}`),
        ...ideas.map((title) => `IDEA ${title}`),
      ].sort(),
  };
}

beforeEach(() => void vi.useFakeTimers({ now: SAMPLE_NOW }));
afterEach(() => void vi.useRealTimers());

it("ends with everything there once, in its last words", async () => {
  let most = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const one = person(seed);
    await one.live();
    expect(one.left(), `seed ${seed}`).toEqual({
      drafts: [],
      ideas: [],
      line: "",
    });
    expect(one.made(), `seed ${seed}`).toEqual(one.wanted());
    most = Math.max(most, one.made().length);
  }
  expect(most).toBeGreaterThan(8);
}, 120_000);
