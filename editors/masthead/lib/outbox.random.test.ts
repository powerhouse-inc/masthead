/**
 * Somebody types, sends, leaves, comes back, reloads and presses every button
 * there is, on a connection that breaks at any moment. Whatever the order: in
 * the end each draft and each idea is there once, in its last words, but for
 * those that were thrown away by a button that says so.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { openDraft } from "./new-draft.js";
import type { Actions, Answering, Ready } from "./newsroom.js";
import { createOutbox } from "./outbox.js";
import { placeIn } from "./place.js";
import { roomOf } from "./room.js";
import { createSheet } from "./sheet.js";
import { createTray, itemOf } from "./tray.js";
import { draftSays, type RowButton } from "./tray-words.js";

const SEEDS = 60;
/** Which buttons of the rows were pressed, over all seeds. */
const pressed = new Set<RowButton>();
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
  const delay = 50 + roll(1500);
  const newsroom = sampleNewsroom({ delay });
  const before = newsroom.snapshot().posts.length;
  /** The last words of each draft, without those that were thrown away. */
  const last = new Map<string, string>();
  const typedEver = new Set(["DRAFT ", ""]);
  /**
   * Those that were kept beside their post. A change may still have been on its
   * way to that post, and then both have the same words.
   */
  const apart = new Set<string>();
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
    const outbox = createOutbox(latest, tray, "noor");
    return { tray, outbox, latest, end: () => (hasEnded = true) };
  }
  let now = page(kept);
  /** The screen, which is there anew whenever somebody comes back to it. */
  const arrive = () =>
    createSheet({
      latest: now.latest,
      tray: now.tray,
      outbox: now.outbox,
      open: (draft) =>
        openDraft({
          place: placeIn("#/new"),
          kept: draft,
          last: null,
          room: roomOf(newsroom.snapshot()),
        }),
    });
  let sheet = arrive();
  const shownId = () => sheet.get().draft.id;

  const steps = {
    type() {
      const typed =
        roll(2) === 0
          ? { title: `Draft ${count++}` }
          : { brief: `Brief ${count++}` };
      const more = roll(3) === 0 ? { when: { kind: "later" as const } } : {};
      sheet.change({ ...typed, ...more });
      const { title, brief } = sheet.get().draft;
      last.set(shownId(), `DRAFT ${title}/${brief}`);
      typedEver.add(`DRAFT ${title}`).add(brief);
    },
    send: () => void sheet.send(),
    leave: () => (sheet = arrive()),
    another: () => sheet.another(),
    startOver() {
      const gone = sheet.startOver();
      if (gone && roll(2) === 0) sheet.back(gone);
      else if (gone) last.delete(gone.draft.id);
    },
    press() {
      const rows = now.tray
        .get()
        .drafts.filter(({ draft }) => draft.id !== shownId());
      const row = rows.at(roll(rows.length || 1));
      if (!row) return;
      const { posts } = newsroom.snapshot();
      const { buttons } = draftSays(row, {
        posts,
        room: roomOf(newsroom.snapshot()),
        now: Date.now() + newsroom.snapshot().offset,
        mayStartAnother: sheet.mayStartAnother(),
      });
      const button = buttons.at(roll(buttons.length || 1));
      if (!button) return;
      pressed.add(button.does);
      const { gone, isSent } = sheet.press(row.draft.id, button.does);
      if (isSent) void sheet.send();
      if (button.does === "apart") apart.add(row.draft.id);
      // Undo, half of the time.
      if (gone && roll(2) === 0) sheet.back(gone);
      else if (gone && button.label.startsWith("Throw away")) {
        last.delete(gone.draft.id);
      }
    },
    idea() {
      ideas.push(`Idea ${count++}`);
      void now.outbox.saveIdea(ideas.at(-1)!);
    },
    ideaAgain() {
      for (const { id } of now.tray.get().ideas) void now.outbox.retryIdea(id);
    },
    /** In the post itself, from somewhere else. */
    write(postId?: string | null) {
      const made = newsroom.snapshot().posts.slice(before);
      const post =
        made.find(({ id }) => id === postId) ?? made.at(roll(made.length || 1));
      if (!post || post.state.status !== "DRAFT") return;
      const { contentRevision } = post.state;
      const body = `Text ${count++}`;
      void newsroom
        .snapshot()
        .actions.editPost(post.id, { body }, contentRevision);
    },
    /** A try that never arrives, and nobody hears that it didn't. */
    cutOff() {
      steps.type();
      newsroom.setOnline(false);
      void sheet.send();
      steps.reload();
    },
    /**
     * The second try breaks off after it has heard which post it is. Then
     * somebody goes on with that post, and this person with the draft.
     */
    async overtaken() {
      steps.type();
      const id = shownId();
      newsroom.setOnline(true);
      newsroom.loseNextAnswer();
      void sheet.send();
      await vi.advanceTimersByTimeAsync(2 * delay);
      steps.type();
      void sheet.send();
      await vi.advanceTimersByTimeAsync(delay + 10);
      newsroom.loseNextAnswer();
      await vi.advanceTimersByTimeAsync(3 * delay);
      steps.write(itemOf(now.tray.get(), id)?.draft.attempt.postId);
      await vi.advanceTimersByTimeAsync(2 * delay);
      steps.type();
      sheet = arrive();
      steps.press();
    },
    lose: () => newsroom.loseNextAnswer(),
    network: () => newsroom.setOnline(roll(2) === 0),
    reload() {
      now.end();
      kept = new Map(kept);
      now = page(kept);
      sheet = arrive();
    },
  };
  const names = Object.keys(steps) as (keyof typeof steps)[];
  const more = ["type", "send", "press", "network", "lose"] as const;
  // Mostly this, since only a try that nobody has heard of has all the buttons.
  const often = [
    ...names,
    ...more,
    ...more,
    ...(["send", "send", "press", "press", "press", "cutOff"] as const),
  ];
  return {
    async live() {
      for (let step = 0; step < STEPS; step++) {
        await steps[often[roll(often.length)]]();
        await vi.advanceTimersByTimeAsync(roll(3) === 0 ? 0 : roll(2500));
      }
      // In the end everything can get through.
      for (let turn = 0; turn < 6; turn++) {
        newsroom.setOnline(true);
        await vi.advanceTimersByTimeAsync(60_000);
        for (const { draft } of now.tray.get().drafts) {
          void now.outbox.sendDraft(draft.id);
        }
        steps.ideaAgain();
      }
      await vi.advanceTimersByTimeAsync(60_000);
    },
    left: () => now.tray.get(),
    made: () =>
      newsroom
        .snapshot()
        .posts.slice(before)
        .map(({ state: { status, title, brief } }) =>
          status === "IDEA" ? `IDEA ${title}` : `DRAFT ${title}/${brief}`,
        )
        // Sent before anybody has typed anything.
        .filter((words) => words !== "DRAFT /"),
    /** What has to be there, and how often it may be. */
    wanted: () =>
      new Map([
        ...[...last].map(([id, words]): [string, number] => [
          words,
          apart.has(id) ? 2 : 1,
        ]),
        ...ideas.map((title): [string, number] => [`IDEA ${title}`, 1]),
      ]),
    typedEver,
  };
}

beforeEach(() => void vi.useFakeTimers({ now: SAMPLE_NOW }));
afterEach(() => void vi.useRealTimers());

it("ends with everything there once, in its last words", async () => {
  let most = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const one = person(seed);
    await one.live();
    const which = `seed ${seed}`;
    expect(one.left(), which).toEqual({ drafts: [], ideas: [], line: "" });
    const made = one.made();
    const wanted = one.wanted();
    for (const [words, most] of wanted) {
      const times = made.filter((other) => other === words).length;
      expect(times, `${which}: ${words}`).toBeGreaterThanOrEqual(1);
      expect(times, `${which}: ${words}`).toBeLessThanOrEqual(most);
    }
    // More is there only if a draft was thrown away, or kept beside its post.
    const others = made.filter((words) => !wanted.has(words));
    for (const words of others) {
      // By its parts, since a change can break off between the two.
      const isTyped = words.split("/").every((part) => one.typedEver.has(part));
      expect(isTyped, `${which}: ${words}`).toBe(true);
    }
    most = Math.max(most, made.length);
  }
  expect(most).toBeGreaterThan(6);
  // Enough of it happened for this to mean something.
  expect([...pressed].sort()).toEqual([
    "another",
    "apart",
    "go-on",
    "hide",
    "open",
    "retry",
    "throw",
    "update",
  ]);
}, 120_000);
