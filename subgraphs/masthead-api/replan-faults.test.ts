/**
 * Slots change together with their posts, while the Switchboard stops or fails
 * at any step: before a write or right after it, and also while it puts posts
 * back, or takes its own notes. In between a post begins to go out, and admins
 * change other things. Once it runs again:
 *
 * - every post of a slot is where the slot falls, or an admin is told which one
 *   stayed where it was;
 * - what was answered with "done" is done.
 *
 * `MASTHEAD_ROUNDS` makes the run longer, and `MASTHEAD_SEED` another one.
 */
import { Post } from "../../document-models/post/index.js";
import type { RoomAnswer } from "../../lib/page-copy.js";
import { clockOf, plannedIn, seenIn } from "../../lib/planned.js";
import { rulesOf } from "../../lib/publication.js";
import { replanned } from "../../lib/replan.js";
import { slotTimes } from "../../lib/slots.js";
import { postTables } from "./post-tables.js";
import { forgetSettled } from "./replans.js";
import { afterChange } from "./room/news.js";
import { forgetRooms } from "./room/rooms.js";
import { furnished, PEOPLE, testDatabase } from "./testing.js";

const ROUNDS = Number(process.env.MASTHEAD_ROUNDS ?? 40);
const SEED = Number(process.env.MASTHEAD_SEED ?? 7);
const DAY = 86_400_000;

/** Always the same numbers for the same seed. */
function randomFrom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  const upTo = (most: number) => Math.floor(next() * most);
  return {
    next,
    upTo,
    pick: <T>(list: readonly T[]) => list[upTo(list.length)],
  };
}

interface Refusal {
  extensions?: object;
}

/** What may happen to a step: nothing, or it fails before or after it. */
type Fate = "goes" | "fails" | "is done, and fails";

it(
  `leaves slots and posts together, for ${ROUNDS} rounds from ${SEED}`,
  async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { next, upTo, pick } = randomFrom(SEED);
    const counts = { done: 0, failed: 0, busy: 0, faults: 0, stayed: 0 };

    // ── the faults ────────────────────────────────────────────────────────

    /** Decides for each step, in documents and in the table of notes. */
    let fateOf: () => Fate = () => "goes";
    const fail = () => {
      counts.faults++;
      throw new Error("this step fails");
    };
    const db = await postTables({ relationalDb: testDatabase });
    const NOTES = ["replans", "left_behind"];
    for (const name of ["insertInto", "deleteFrom", "selectFrom"] as const) {
      const real = db[name].bind(db) as (table: never) => object;
      vi.spyOn(db, name).mockImplementation(((table: string) => {
        const query = real(table as never);
        if (!NOTES.includes(table)) return query;
        const fate = fateOf();
        if (fate === "fails") return fail();
        if (fate === "goes") return query;
        // It runs, and the answer gets lost.
        const losing = (inner: object): object =>
          new Proxy(inner, {
            get(target, key) {
              const value = Reflect.get(target, key) as unknown;
              if (typeof value !== "function") return value;
              return (...args: unknown[]) => {
                const result = (value as (...a: unknown[]) => unknown).apply(
                  target,
                  args,
                );
                if (!String(key).startsWith("execute")) {
                  return losing(result as object);
                }
                return (result as Promise<unknown>).then(fail);
              };
            },
          });
        return losing(query);
      }) as never);
    }

    try {
      for (let round = 1; round <= ROUNDS; round++) {
        const { api, driveId, slotId } = await furnished({
          relationalDb: testDatabase,
        });
        const store = api.writes;
        const execute = store.execute;
        store.execute = async (...args) => {
          const fate = fateOf();
          if (fate === "fails") return fail();
          const handle = await execute(...args);
          if (fate === "goes") return handle;
          await handle.readable;
          return fail();
        };
        const run = <T = boolean>(name: string, args: object = {}) =>
          api.run<T>(name, { driveId, ...args }, PEOPLE.admin);
        const ask = () => run<RoomAnswer>("mastheadRoom");
        const stateOf = (postId: string) => {
          const post = api
            .documents("masthead/post", driveId)
            .find(({ header }) => header.id === postId);
          if (!Post.utils.isDocumentOfType(post)) throw new Error("no post");
          return post.state.global;
        };

        const first = slotTimes(
          [{ id: slotId, weekday: 1, time: "09:00" }],
          "Europe/Berlin",
          new Date(Date.now() + 14 * DAY),
          new Date(Date.now() + 60 * DAY),
        );
        const posts: string[] = [];
        for (let count = 0; count < 1 + upTo(4); count++) {
          const { postId } = await run<{ postId: string }>(
            "mastheadCreatePost",
            {
              ...{ origin: crypto.randomUUID(), status: "DRAFT" },
              ...{ title: `Post ${count}`, destinations: [] },
              slot: { slotAt: first[count].at.toISOString(), slotId },
            },
          );
          posts.push(postId);
        }

        const clock = () => {
          const { slots, timezone } = api.publication(driveId);
          return `${timezone} ${slots[0].weekday} ${slots[0].time}`;
        };
        const isInSlot = (postId: string) => {
          const { slots, timezone } = api.publication(driveId);
          const { slotAt, slotId: its } = stateOf(postId).schedule!;
          const at = new Date(slotAt);
          return slotTimes(slots, timezone!, at, new Date(+at + 1)).some(
            (time) => time.slotId === its,
          );
        };
        /** One in no slot, for which somebody wants the times of the others. */
        const { postId: loose } = await run<{ postId: string }>(
          "mastheadCreatePost",
          {
            ...{ origin: crypto.randomUUID(), status: "DRAFT" },
            ...{ title: "Loose", destinations: [] },
          },
        );
        /** Those that a change has left behind, as whoever made it has seen. */
        const seenToStay = new Set<string>();
        /** Those that began to go out in the middle of a change. */
        const caught = new Set<string>();
        async function move() {
          const { posts: all, publication } = await ask();
          const { state } = publication!;
          const [one] = state.slots;
          const isZone = upTo(3) === 0;
          const timezone = pick([
            "Europe/London",
            "Asia/Tokyo",
            "Asia/Kolkata",
          ]);
          const slot = {
            ...{ id: slotId, weekday: 1 + upTo(7) },
            time: `${10 + upTo(10)}:${10 + upTo(50)}`,
          };
          const after = isZone
            ? { ...state, timezone }
            : { ...state, slots: [{ ...one, ...slot }] };
          const now = Date.now();
          const { posts: plan, taken } = plannedIn(all, rulesOf(state), now);
          const seen = seenIn(
            replanned(plan, clockOf(state), clockOf(after), now, taken),
          ).map(({ postId, at, to }) => ({
            ...{ postId, at: at.toISOString(), to: to?.toISOString() },
          }));
          const change = isZone ? { settings: { timezone } } : { slot };
          const [its] = after.slots;
          const wanted = `${after.timezone} ${its.weekday} ${its.time}`;
          const before = clock();
          try {
            await run("mastheadReplan", { ...change, seen });
            // Whoever is told that it is done can count on it.
            expect(clock()).toBe(wanted);
          } finally {
            if (before !== wanted && clock() === wanted) {
              for (const { postId, to } of seen) {
                if (to === undefined) seenToStay.add(postId);
              }
              // What is going out stays, and the person has seen that, too.
              for (const postId of posts) {
                const isOut = stateOf(postId).status === "PUBLISHING";
                if (isOut && !caught.has(postId)) seenToStay.add(postId);
              }
            }
          }
        }
        const others = [
          () => run("mastheadUpdateSettings", { tagline: `${upTo(1000)}` }),
          () => run("mastheadSavePreset", { name: "None", destinations: [] }),
          () => run("mastheadRemovePreset", { id: "none" }),
          ask,
          () => {
            const slotAt = pick([
              ...first.slice(0, posts.length).map(({ at }) => at.toISOString()),
              ...posts.map((postId) => stateOf(postId).schedule!.slotAt),
            ]);
            return run("mastheadSchedule", { postId: loose, slotAt });
          },
        ];
        /** Whatever it is refused with, it has a code. */
        const attempt = async (task: () => Promise<unknown>) => {
          try {
            await task();
            counts.done++;
          } catch (error) {
            const { code } = Object((error as Refusal).extensions) as {
              code?: string;
            };
            if (code === undefined) throw error;
            expect(code).toMatch(/^[A-Z_]+$/);
            if (code === "BUSY") counts.busy++;
            else counts.failed++;
          }
        };
        const restart = () => {
          forgetRooms();
          forgetSettled();
        };
        const publish = (postId: string) => {
          if (!isInSlot(postId) && !seenToStay.has(postId)) caught.add(postId);
          const post = api
            .documents("masthead/post", driveId)
            .find(({ header }) => header.id === postId)!;
          const state = {
            ...post.state,
            global: { ...stateOf(postId), status: "PUBLISHING" },
          };
          api.addDocument(driveId, { ...post, state });
          afterChange(postId);
        };

        // ── some changes, with faults ─────────────────────────────────────

        for (let turn = 0; turn < 1 + upTo(3); turn++) {
          if (upTo(3) > 0) {
            // The process ends at one step, and nothing gets through any more.
            let left = upTo(12);
            const last = pick<Fate>(["fails", "is done, and fails"]);
            fateOf = () => (left-- > 0 ? "goes" : left === -1 ? last : "fails");
            await attempt(move);
            // It starts again, and for a while not everything works.
            restart();
            const halfway = posts.filter(
              (id) => !isInSlot(id) && !seenToStay.has(id),
            );
            if (halfway.length > 0 && upTo(3) === 0) publish(pick(halfway));
          }
          const rate = pick([0, 0.2, 0.5]);
          fateOf = () =>
            next() >= rate
              ? "goes"
              : pick<Fate>(["fails", "is done, and fails"]);
          if (upTo(3) === 0) publish(pick(posts));
          for (let count = 0; count < upTo(4); count++) {
            await attempt(pick([...others, move]));
          }
          if (upTo(3) === 0) restart();
        }

        // ── and once all works again ──────────────────────────────────────

        fateOf = () => "goes";
        if (upTo(2) === 0) restart();
        await run("mastheadUpdateSettings", { tagline: "The end" });
        const { around, posts: all, publication } = await ask();
        expect(publication!.state).toEqual(api.publication(driveId));
        for (const postId of posts) {
          const { schedule, title } = stateOf(postId);
          expect(all.find(({ id }) => id === postId)?.state.schedule).toEqual(
            schedule,
          );
          if (caught.has(postId) && !isInSlot(postId)) {
            counts.stayed++;
            const why = `round ${round} of ${SEED}`;
            expect(around!.warning ?? "", why).toContain(`“${title}”`);
          } else if (!seenToStay.has(postId)) {
            expect(isInSlot(postId), `round ${round} of ${SEED}`).toBe(true);
          }
        }
        const times = [...posts, loose].flatMap(
          (id) => stateOf(id).schedule?.slotAt ?? id,
        );
        expect(new Set(times).size, `round ${round} of ${SEED}`).toBe(
          times.length,
        );
        // Nothing is in the way of the next one.
        await move();
      }
      if (process.env.MASTHEAD_ROUNDS) {
        process.stdout.write(`${JSON.stringify(counts)}\n`);
      }
      // Otherwise the run would say nothing.
      expect(counts.faults).toBeGreaterThan(ROUNDS);
      expect(counts.done).toBeGreaterThan(ROUNDS / 2);
    } finally {
      vi.restoreAllMocks();
      log.mockRestore();
    }
  },
  30_000 + ROUNDS * 2_000,
);
