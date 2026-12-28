/**
 * Three pages on one post, one person having two of them, and everything that
 * can happen to a text. A word is lost if it is neither in the post nor on a
 * page nor offered again, and nobody who saw it took it out.
 *
 * The pages behave like the real ones: a field knows only the text that it was
 * told, and is told late. What is pressed is about what was drawn, not about
 * what has come in since.
 *
 * `SEEDS=3000 pnpm vitest run at-random` looks further than the suite does.
 */
import { stepSeen } from "../../lib/revision.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleNewsroom, type Person } from "../../dev/sample.js";
import type { MemoryNewsroom } from "../../lib/memory-newsroom.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { roomOf } from "../../lib/room.js";
import { wordsOf, type Field } from "../../lib/words.js";
import type { Draft, DraftView, Kept } from "./draft.js";
import type { Older } from "./keeper.js";
import { createDrafts, type Drafts } from "./open-drafts.js";
import { changeMain, takeOut } from "./place-changes.js";
import { asTyped } from "./typed.js";

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2027-01-12T09:00:00Z") }));
afterEach(() => vi.useRealTimers());

const SEEDS = Number(process.env.SEEDS ?? 200);
const FROM = Number(process.env.FROM ?? 0);
const POST = "kettle";
const FIELDS: readonly Field[] = [
  "title",
  "excerpt",
  "body",
  "text:x",
  "brief",
];
/** So long a toast offers its Undo. */
const TOAST = 8000;

const wordsIn = (text = ""): string[] => text.match(/\bw\d+\b/g) ?? [];

function randomFrom(seed: number) {
  let state = seed * 7919 + 13;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const below = (most: number) => Math.floor(random() * most);
  const pick = <T>(some: readonly T[]) => some[below(some.length)];
  return { random, below, pick };
}
type Random = ReturnType<typeof randomFrom>;

/** The storage of a browser, which can be full. */
function deviceOf() {
  const items = new Map<string, string>();
  const device = { items, isFull: false, alive: new Set<string>() };
  const storage: Storage = {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem(key, value) {
      const isMore = value.length > (items.get(key)?.length ?? 0);
      if (device.isFull && isMore) {
        throw new DOMException("Full", "QuotaExceededError");
      }
      items.set(key, value);
    },
  };
  return { ...device, device, storage };
}
type Device = ReturnType<typeof deviceOf>;

/** Words that somebody approved without having had them on the screen. */
const blind: string[] = [];

/** What was done on purpose with words before one's eyes. */
class Taken {
  private readonly by = new Map<string, Set<number>>();
  private deeds = 0;
  /** Ends in the way back, for an Undo. */
  out(texts: readonly (string | undefined)[]): () => void {
    const deed = ++this.deeds;
    const words = texts.flatMap((text) => wordsIn(text));
    for (const word of words) {
      this.by.set(word, (this.by.get(word) ?? new Set()).add(deed));
    }
    return () => words.forEach((word) => this.by.get(word)?.delete(deed));
  }
  has = (word: string) => (this.by.get(word)?.size ?? 0) > 0;
}

let sessions = 0;

const textsOf = ({ mine, leftovers }: Kept) => [
  ...Object.values(mine),
  ...leftovers.map(({ text }) => text),
];

class Page {
  drafts!: Drafts;
  draft: Draft | null = null;
  /** As it was drawn last. */
  shown: DraftView | null = null;
  /** The text in each field, which the person sees and types into. */
  readonly fields = new Map<Field, string>();
  /** What was typed on this page. */
  readonly own = new Set<string>();
  offers: readonly Older[] = [];
  toast: { undo: () => void; until: number } | null = null;
  readonly desk: MemoryNewsroom;
  session = "";
  private stop: () => void = () => undefined;

  constructor(
    newsroom: MemoryNewsroom,
    readonly who: Person,
    readonly device: Device,
    readonly taken: Taken,
    readonly by: Random,
  ) {
    this.desk = newsroom.deskOf(who);
    this.load();
  }

  /** A new page in the browser, on the same device. */
  load() {
    this.session = `s${++sessions}`;
    const { alive } = this.device.device;
    alive.add(this.session);
    const { session, desk } = this;
    const isHere = () => alive.has(session);
    const { storage } = this.device;
    this.drafts = createDrafts({
      // Nothing of a page that has crashed reaches the server or the device.
      newsroom: {
        snapshot: () => (isHere() ? desk.snapshot() : { status: "loading" }),
        subscribe: (onChange) => desk.subscribe(() => isHere() && onChange()),
      },
      storage: {
        get length() {
          return storage.length;
        },
        clear: () => undefined,
        key: (index) => storage.key(index),
        getItem: (key) => storage.getItem(key),
        setItem: (key, value) => isHere() && storage.setItem(key, value),
        removeItem: (key) => isHere() && storage.removeItem(key),
      },
      openPage: () => ({
        session,
        isAlive: (other) => Promise.resolve(alive.has(other)),
        end: () => void alive.delete(session),
      }),
    });
    this.open();
  }

  /** Goes to the post. */
  open() {
    this.drafts.open(POST);
    const draft = this.drafts.get(POST)!;
    this.draft = draft;
    this.draw();
    this.lookForOlder();
    let isDue = false;
    this.stop = draft.subscribe(() => {
      if (isDue) return;
      isDue = true;
      const drawn = () => {
        isDue = false;
        if (this.draft === draft) this.draw();
      };
      // Mostly at once, and sometimes while the next key is pressed.
      setTimeout(drawn, this.by.random() < 0.6 ? 0 : this.by.below(120));
    });
  }

  lookForOlder() {
    const { drafts, draft } = this;
    void drafts.older(POST).then((found) => {
      if (this.draft === draft && draft) this.offers = found;
    });
  }

  private draw() {
    const view = this.draft!.view();
    this.shown = view;
    this.draft!.saw(view);
    for (const field of FIELDS) {
      const text = view.words[field];
      if (text === undefined) this.fields.delete(field);
      else this.fields.set(field, text);
    }
  }

  /** Goes to another screen. */
  leave() {
    this.stop();
    this.draft = null;
    this.shown = null;
    this.fields.clear();
    // What is offered is offered again on coming back.
    void this.drafts.leave(POST);
  }

  /** The browser is gone from one moment to the next. */
  crash() {
    this.stop();
    // What isn't on the device goes with the page, which has said so.
    const now = (this.draft ?? this.drafts.get(POST))?.view();
    const { device, items } = this.device;
    if (now && !now.isKept) this.taken.out(this.texts());
    for (const { key, kept } of this.offers) {
      if (device.isFull && !items.has(key)) this.taken.out(textsOf(kept));
    }
    this.toast = null;
    this.offers = [];
    this.device.device.alive.delete(this.session);
    this.load();
  }

  say(undo: () => void) {
    this.toast = { undo, until: Date.now() + TOAST };
  }
  /** Does something to words before one's eyes, and offers to take it back. */
  deed(texts: readonly (string | undefined)[], act: () => (() => void) | null) {
    const mean = this.taken.out(texts);
    const back = act();
    // It wasn't there like this any more, so nothing was done.
    if (!back) return mean();
    this.say(() => {
      mean();
      back();
    });
  }

  /** All that this person has before them, or finds on coming back. */
  texts(): (string | undefined)[] {
    const draft = this.draft ?? this.drafts.get(POST);
    const now = draft?.view();
    return [
      ...this.fields.values(),
      ...this.offers.flatMap(({ kept }) => textsOf(kept)),
      ...(now
        ? [
            ...Object.values(now.words),
            ...now.leftovers.map(({ text }) => text),
            ...[...now.clashes.values()].flatMap(({ clashes }) =>
              clashes.map(({ theirs }) => theirs),
            ),
          ]
        : []),
    ];
  }
}

const textsIn = ({ state }: PostDoc) => Object.values(wordsOf(state));

function type(page: Page, field: Field, count: () => string) {
  const { by, draft, fields, taken } = page;
  const before = fields.get(field);
  if (before === undefined || !draft) return;
  const parts = before.split("\n\n");
  const at = by.below(parts.length);
  const word = count();
  page.own.add(word);
  const deed = by.random();
  let gone = "";
  if (deed < 0.6) parts[at] = `${parts[at]} ${word}`.trim();
  else if (deed < 0.85) parts.splice(at, 0, word);
  else [gone] = parts.splice(at, 1, word);
  taken.out([gone]);
  const text = parts.join("\n\n");
  fields.set(field, text);
  draft.write(field, text, before);
}

function settle(page: Page) {
  const { by, draft, shown } = page;
  if (!draft || !shown || shown.clashes.size === 0) return;
  const [field, { clashes, joins }] = by.pick([...shown.clashes]);
  const index = by.below(clashes.length);
  const { mine, theirs } = clashes[index];
  const choice = by.pick(
    joins === "line"
      ? (["mine", "theirs"] as const)
      : (["mine", "theirs", "both"] as const),
  );
  const gone = { mine: [theirs], theirs: [mine], both: [] }[choice];
  page.deed(gone, () => draft.settle(field, { mine, theirs }, choice));
}

/** What a person answers about a change to an approved post. */
function answerHeld(page: Page) {
  const { by, draft, shown } = page;
  if (!draft || shown?.saving.is !== "held") return;
  if (by.random() < 0.4) return draft.consent();
  const { state } = shown.post;
  const saved = wordsIn(Object.values(wordsOf(state)).join(" "));
  const mine = [...Object.values(shown.words), ...page.fields.values()]
    .flatMap((text) => wordsIn(text))
    .filter((word) => !saved.includes(word));
  page.deed([mine.join(" ")], () => draft.revert());
}

/** Takes a place out, or makes another one the main place, with its Undo. */
async function changePlaces(page: Page, draft: Draft) {
  const { by, desk, taken, fields } = page;
  const ready = desk.snapshot();
  const places = { draft, actions: ready.actions, room: roomOf(ready) };
  const { session } = page;
  const isOut = by.random() < 0.8;
  const seen = isOut ? fields.get("text:x") : "";
  if (seen === undefined) return;
  const answer = isOut
    ? await takeOut(places, "x")
    : await changeMain(places, by.pick(["blog", "newsletter"]));
  if (!answer.ok) return;
  const mean = taken.out([seen]);
  const way = answer.value;
  // A page that has crashed meanwhile hears no answer, and offers no Undo.
  if (way === null || page.session !== session) return;
  page.say(() => {
    const isOpen = page.draft === draft;
    const { state } = desk.snapshot().posts.find(({ id }) => id === POST)!;
    if (isOpen && state.status === "APPROVED" && by.random() < 0.5) {
      way.leave();
      return mean();
    }
    // Until it is back in the post or beside it, only the Undo has it.
    void way.go(isOpen ? draft.approval() : null).then(mean);
  });
}

function step(page: Page, count: () => string) {
  const { by, draft, shown, desk } = page;
  const { actions } = desk.snapshot();
  const roll = by.below(100);
  if (roll < 49) type(page, by.pick(FIELDS), count);
  else if (roll < 55) return draft && void changePlaces(page, draft);
  else if (roll < 62) {
    desk.setOnline(by.random() < 0.65);
    draft?.retry();
  } else if (roll < 70) settle(page);
  else if (roll < 76) answerHeld(page);
  else if (roll < 84) {
    const { toast } = page;
    page.toast = null;
    if (toast && toast.until > Date.now()) toast.undo();
  } else if (roll < 85) {
    page.device.device.isFull = by.random() < 0.4;
  } else if (roll < 87) page.crash();
  else if (roll < 89) page.leave();
  else if (roll < 91 && page.offers.length > 0 && draft) {
    const one = by.pick(page.offers);
    page.offers = page.offers.filter((other) => other !== one);
    if (by.random() < 0.7) {
      void draft.takeIn(one.kept).then(() => void page.drafts.forget(one));
    } else {
      page.deed(textsOf(one.kept), () => {
        const back = page.drafts.forget(one);
        return () => {
          back();
          page.lookForOlder();
        };
      });
    }
  } else if (roll < 96 && draft) {
    // The steps of a post, from whoever may.
    const status = shown?.post.state.status;
    if (status === "IN_REVIEW") {
      // Most people read the news first, as far as it was drawn.
      if (shown && by.random() < 0.8) draft.read(shown.news);
      // Both versions of a clash are on the screen, too, next to the fields.
      const clashing = [...(shown?.clashes.values() ?? [])].flatMap((one) =>
        one.clashes.map(({ theirs }) => theirs),
      );
      const seen = new Set(
        [...page.fields.values(), ...clashing].flatMap((t) => wordsIn(t)),
      );
      const measured = asTyped(shown ?? draft.view(), page.who);
      void draft.judge(measured, (read) => {
        // No approval covers the brief, so it can be read a moment late.
        const { brief: _, ...covered } = wordsOf(read.state);
        const unseen = Object.values(covered)
          .flatMap((text) => wordsIn(text))
          // What one types after the press is on one's screen, too.
          .filter((word) => !seen.has(word) && !page.own.has(word));
        blind.push(...unseen);
        return actions.approve(read);
      });
    } else if (status === "APPROVED") {
      const seen = stepSeen(draft.view().post.state);
      void draft.step(() => actions.withdraw(POST, seen));
    } else void draft.submit((on) => actions.submit(POST, on));
  } else if (roll < 97 && draft && shown) {
    const left = shown.leftovers.at(0);
    if (left) page.deed([left.text], () => draft.drop(left.field, left.text));
  } else draft?.read();
  if (!page.draft && by.random() < 0.5) page.open();
}

/** What a device would offer again. */
const textsOn = ({ items }: Device) =>
  [...items.values()].flatMap((json) => textsOf(JSON.parse(json) as Kept));

/** Words that a page calls saved, or kept on the device, and that aren't. */
function untrue(pages: readonly Page[]) {
  return pages.flatMap(({ draft, device, desk }) => {
    const view = draft?.view();
    if (!view) return [];
    const post = desk.snapshot().posts.find(({ id }) => id === POST)!;
    if (view.saving.is === "saved") {
      const saved = new Set(textsIn(view.post).flatMap((t) => wordsIn(t)));
      return Object.values(view.words)
        .flatMap((text) => wordsIn(text))
        .filter((word) => !saved.has(word));
    }
    if (!view.isKept) return [];
    const there = [...textsIn(post), ...textsIn(view.post), ...textsOn(device)];
    const known = new Set(there.flatMap((text) => wordsIn(text)));
    return Object.values(view.words)
      .flatMap((text) => wordsIn(text))
      .filter((word) => !known.has(word));
  });
}

/** What nobody has any more. */
function lost(pages: readonly Page[], typed: Iterable<string>, taken: Taken) {
  const [{ desk }] = pages;
  const post = desk.snapshot().posts.find(({ id }) => id === POST)!;
  const there = new Set(
    [
      ...textsIn(post),
      ...pages.flatMap((page) => page.texts()),
      ...pages.flatMap(({ device }) => textsOn(device)),
    ].flatMap((text) => wordsIn(text)),
  );
  return [...typed].filter((word) => !there.has(word) && !taken.has(word));
}

describe("three pages at random", () => {
  it.each(Array.from({ length: SEEDS }, (_, index) => FROM + index))(
    "lose no word, seed %i",
    async (seed) => {
      const by = randomFrom(seed);
      const taken = new Taken();
      const newsroom = sampleNewsroom({ delay: 10 + by.below(90) });
      const [first, second] = [deviceOf(), deviceOf()];
      const pages = [
        new Page(newsroom, "noor", first, taken, by),
        new Page(newsroom, "noor", first, taken, by),
        new Page(newsroom, "dario", second, taken, by),
      ];
      const typed = new Set<string>();
      const count = () => {
        const word = `w${typed.size}`;
        typed.add(word);
        return word;
      };
      for (let at = 0; at < 90; at++) {
        const page = by.pick(pages);
        step(page, count);
        await vi.advanceTimersByTimeAsync(
          by.below(by.random() < 0.8 ? 400 : 3000),
        );
        expect(lost(pages, typed, taken), `after step ${at}`).toEqual([]);
        expect(blind.splice(0), `approved unseen, step ${at}`).toEqual([]);
        expect(untrue(pages), `untrue after step ${at}`).toEqual([]);
      }

      // In the end all are online, and settle what is open.
      const settled = () => vi.advanceTimersByTimeAsync(20_000);
      for (const { device } of pages) device.device.isFull = false;
      for (let round = 0; round < 14; round++) {
        for (const page of pages) {
          page.desk.setOnline(true);
          if (!page.draft) page.open();
          await settled();
          const draft = page.draft!;
          draft.retry();
          for (const one of page.offers) {
            await Promise.all([page.drafts.takeIn(POST, one), settled()]);
          }
          page.offers = [];
          if (draft.view().saving.is === "held") draft.consent();
          for (const [name, { clashes, joins }] of draft.view().clashes) {
            // Of a line, only one can stay.
            if (joins === "line") taken.out([clashes[0].theirs]);
            draft.settle(name, clashes[0], "both");
          }
          await settled();
          // Words without a place are read, and go.
          for (const { field, text } of draft.view().leftovers) {
            taken.out([text]);
            draft.drop(field, text);
          }
          await settled();
        }
      }
      const post = newsroom.snapshot().posts.find(({ id }) => id === POST)!;
      const result = new Set(textsIn(post).flatMap((text) => wordsIn(text)));
      const gone = [...typed].filter(
        (word) => !result.has(word) && !taken.has(word),
      );
      expect(gone, "in the end").toEqual([]);
      for (const page of pages) {
        const view = page.draft!.view();
        expect(view.saving.is).toBe("saved");
        expect(page.fields.get("body")).toBe(post.state.body);
        expect(page.fields.get("title")).toBe(post.state.title);
      }
      expect([...first.items.keys(), ...second.items.keys()]).toEqual([]);
    },
  );
});
