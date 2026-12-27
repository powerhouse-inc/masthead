/**
 * One person with several tabs on New post, which are closed, restored, copied
 * and reloaded while they type and send. Every word stays somewhere: in a post,
 * in an open tab or on the device. And what is a post never comes back.
 *
 * `SEEDS=3000 pnpm vitest run tray.random` looks further than the suite does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { roomFor } from "../dev/testing.js";
import { createKeeper, TRAY } from "../views/composer/keeper.js";
import { createMade } from "./made.js";
import { openDraft } from "./new-draft.js";
import type { Actions, Answering, Ready } from "./newsroom.js";
import { createOutbox } from "./outbox.js";
import { placeIn } from "./place.js";
import {
  createTray,
  dropDraft,
  putDraft,
  typeLine,
  type DraftItem,
} from "./tray.js";

beforeEach(() => void vi.useFakeTimers({ now: SAMPLE_NOW }));
afterEach(() => void vi.useRealTimers());

const SEEDS = Number(process.env.SEEDS ?? 100);
const FROM = Number(process.env.FROM ?? 0);
const { room } = roomFor("noor");
const wordsIn = (text: string): string[] => text.match(/\bw\d+\b/g) ?? [];

function dice(seed: number) {
  let state = seed * 7919 + 13;
  return (below: number) => {
    state = (state * 16807) % 2147483647;
    return Math.floor((state / 2147483647) * below);
  };
}

type Items = Map<string, string>;
const storageOf = (items: Items, isHere = () => true): Storage => ({
  get length() {
    return items.size;
  },
  key: (index) => [...items.keys()].at(index) ?? null,
  getItem: (key) => items.get(key) ?? null,
  setItem: (key, value) => void (isHere() && items.set(key, value)),
  removeItem: (key) => void (isHere() && items.delete(key)),
  clear: () => undefined,
});

type Page = ReturnType<typeof browser>["open"] extends (tab: Items) => infer P
  ? P
  : never;

function browser(seed: number) {
  const roll = dice(seed);
  const newsroom = sampleNewsroom({ delay: 20 + roll(900) });
  const before = newsroom.snapshot().posts.length;
  const device: Items = new Map();
  const alive = new Set<string>();
  let sessions = 0;
  /** What somebody was told is a post now. */
  const heard = new Set<string>();

  /** A page on what a tab has kept. */
  function open(tab: Items) {
    const session = `s${++sessions}`;
    alive.add(session);
    const isHere = () => alive.has(session);
    const never = new Promise<never>(() => undefined);
    type Act = (...input: unknown[]) => Answering<unknown>;
    // Nobody hears the answers any more once the page is gone.
    const latest = (): Ready => {
      const ready = newsroom.snapshot();
      const all = Object.entries(ready.actions) as unknown as [string, Act][];
      const actions = all.map(([name, act]): [string, Act] => [
        name,
        async (...input) => {
          if (!isHere()) return never;
          const answer = await act(...input);
          return isHere() ? answer : never;
        },
      ]);
      const wired = Object.fromEntries(actions) as unknown as Actions;
      return { ...ready, actions: wired };
    };
    const onDevice = storageOf(device, isHere);
    const keeper = createKeeper({
      storage: onDevice,
      publicationId: "p",
      personId: "noor",
      session,
      isAlive: (other) => Promise.resolve(alive.has(other)),
    });
    const tray = createTray(
      storageOf(tab, isHere),
      "tray",
      keeper.small(...TRAY),
      createMade(onDevice, "masthead:made:p:noor"),
    );
    const made = (id: string) => {
      const { drafts, ideas } = tray.get();
      const texts = [
        ...drafts.filter(({ draft }) => draft.id === id).map(draftSays),
        ...ideas.filter((idea) => idea.id === id).map(({ title }) => title),
      ];
      if (isHere()) for (const text of texts) heard.add(text);
      tray.made(id);
    };
    const outbox = createOutbox(latest, { ...tray, made }, "noor");
    return { tab, tray, outbox, end: () => void alive.delete(session) };
  }
  const posts = () =>
    newsroom
      .snapshot()
      .posts.slice(before)
      .map(({ state }) => `${state.title} ${state.brief}`.trim());
  return { roll, newsroom, device, open, posts, heard };
}

const fresh = () =>
  openDraft({ place: placeIn("#/new"), kept: null, last: null, room }).draft;

const draftSays = ({ draft: { title, brief } }: DraftItem) =>
  `${title} ${brief}`.trim();
const textsIn = ({ tray }: Page): string[] => {
  const { drafts, ideas, line } = tray.get();
  return [
    ...drafts.map(draftSays),
    ...ideas.map(({ title }) => title),
    line.trim(),
  ];
};

describe("several tabs at random", () => {
  it.each(Array.from({ length: SEEDS }, (_, index) => FROM + index))(
    "lose no word and bring no post back, seed %i",
    async (seed) => {
      const { roll, newsroom, device, open, posts, heard } = browser(seed);
      let pages: Page[] = [open(new Map())];
      const closed: Items[] = [];
      const typed = new Set<string>();
      const taken = new Set<string>();
      const word = () => {
        typed.add(`w${typed.size}`);
        return `w${typed.size - 1}`;
      };
      /** What is a post isn't begun any more, once somebody has heard of it. */
      const check = (page: Page) => {
        const back = textsIn(page).filter((text) => heard.has(text));
        expect(back, "came back").toEqual([]);
      };
      const start = (tab: Items) => {
        const page = open(tab);
        check(page);
        pages.push(page);
      };
      const end = (page: Page) => {
        page.end();
        pages = pages.filter((one) => one !== page);
      };

      for (let step = 0; step < 70; step++) {
        const page = pages.at(roll(pages.length || 1));
        const what = roll(100);
        if (!page || what < 8) start(new Map());
        else if (what < 40) {
          const { tray } = page;
          const drafts = tray.get().drafts;
          const old = drafts.at(roll(drafts.length + 1))?.draft ?? fresh();
          const isTitle = old.title === "";
          const next = isTitle
            ? { ...old, title: word() }
            : { ...old, brief: `${old.brief} ${word()}`.trim() };
          tray.set((all) => putDraft(all, next));
        } else if (what < 55) {
          const { line } = page.tray.get();
          const next = `${line} ${word()}`.trim();
          page.tray.set((all) => typeLine(all, next));
        } else if (what < 62) {
          void page.outbox.saveLine();
        } else if (what < 70) {
          const { drafts, ideas } = page.tray.get();
          for (const { id } of ideas) void page.outbox.retryIdea(id);
          const one = drafts.at(roll(drafts.length || 1));
          if (one) void page.outbox.sendDraft(one.draft.id);
        } else if (what < 73) {
          const one = page.tray.get().drafts.at(0);
          if (one?.state === "open") {
            const { title, brief, id } = one.draft;
            for (const gone of wordsIn(`${title} ${brief}`)) taken.add(gone);
            page.tray.set((all) => dropDraft(all, id));
          }
        } else if (what < 80) {
          end(page);
          closed.push(page.tab);
        } else if (what < 85) {
          const tab = closed.splice(roll(closed.length || 1), 1).at(0);
          if (tab) start(new Map(tab));
        } else if (what < 88) start(new Map(page.tab));
        else if (what < 92) {
          end(page);
          start(page.tab);
        } else if (what < 95) void page.tray.look();
        else if (what < 97) newsroom.loseNextAnswer();
        else newsroom.setOnline(roll(3) > 0);
        await vi.advanceTimersByTimeAsync(roll(3) === 0 ? 0 : roll(1500));

        const there = [
          ...posts(),
          ...pages.flatMap(textsIn),
          ...device.values(),
        ];
        const words = new Set(there.flatMap(wordsIn));
        const lost = [...typed].filter(
          (one) => !words.has(one) && !taken.has(one),
        );
        expect(lost, `after step ${step}`).toEqual([]);
      }

      // In the end all tabs are closed, and the next one sends all there is.
      for (const page of pages) page.end();
      newsroom.setOnline(true);
      const last = open(new Map());
      for (let turn = 0; turn < 8; turn++) {
        await vi.advanceTimersByTimeAsync(30_000);
        const { drafts, ideas } = last.tray.get();
        for (const { draft } of drafts) void last.outbox.sendDraft(draft.id);
        for (const { id } of ideas) void last.outbox.retryIdea(id);
        void last.outbox.saveLine();
      }
      await vi.advanceTimersByTimeAsync(60_000);
      expect(textsIn(last)).toEqual([""]);
      const made = new Set(posts().flatMap(wordsIn));
      const gone = [...typed].filter(
        (one) => !made.has(one) && !taken.has(one),
      );
      expect(gone, "in the end").toEqual([]);
      for (const tab of closed) check(open(new Map(tab)));
    },
  );
});
