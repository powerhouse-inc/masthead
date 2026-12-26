/**
 * What the app says of a post has to be what the documents, `approval.ts` and
 * `lib/deliveries.ts` make of it. This compares the two in newsrooms where
 * anything may have happened, after every single thing that happens.
 *
 * It has a server of its own that knows nothing of the app's reading. If it
 * fails, the message names the seed; `randomNewsroom(seed)` gives the same
 * newsroom again.
 */
import { describe, expect, it } from "vitest";
import { changed, compareChanges } from "../dev/compare-changes.js";
import { compareChoosing } from "../dev/compare-choosing.js";
import {
  compareAsked,
  compareBoard,
  seenOnBoard,
} from "../dev/compare-board.js";
import { compareCalendar, seenInCalendar } from "../dev/compare-calendar.js";
import { compareComposer, seenInComposer } from "../dev/compare-composer.js";
import { compareTold, compareWaiting } from "../dev/compare-people.js";
import { compareReplan, replans } from "../dev/compare-replans.js";
import {
  comparePlanned,
  compareSending,
  compareWords,
  seen,
} from "../dev/compare-posts.js";
import { dice, randomNewsroom } from "../dev/random-newsroom.js";

const SEEDS = 100;
const STEPS = 25;

describe("what the app says of a post is what the rules make of it", () => {
  it(`in ${SEEDS} random newsrooms`, () => {
    let steps = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const newsroom = randomNewsroom(seed);
      const changeDice = dice(seed);
      // Before anything else happens, too.
      for (let step = 0; step <= STEPS; step++) {
        if (step > 0 && !newsroom.step()) continue;
        steps++;
        const stored = newsroom.post();
        const now = newsroom.now();
        const { members } = newsroom.publication();
        const room = newsroom.roomOf(newsroom.dice.pick(members).id);
        try {
          const server = newsroom.server();
          comparePlanned(stored, server, room, now);
          compareSending(stored, server, room, now);
          compareChoosing(stored, server, room, now);
          compareCalendar(stored, server, room, now);
          compareBoard(stored, server, room, now);
          compareAsked(stored, server, room, now);
          compareComposer(stored, server, room, now);
          // Much of it depends on who looks, so one more does.
          const other = members[step % members.length].id;
          compareBoard(stored, server, newsroom.roomOf(other), now);
          compareWords(stored, newsroom, room);
          compareWaiting(stored, newsroom, room, now);
          compareTold(stored, newsroom, now);
          compareChanges(stored, changeDice, room, now);
        } catch (error) {
          if (error instanceof Error) {
            error.message = `Seed ${seed}, step ${step}: ${error.message}`;
          }
          throw error;
        }
      }
    }
    // Enough of it was allowed for the comparison to mean something.
    expect(steps).toBeGreaterThan(SEEDS * STEPS * 0.5);
    for (const [what, count] of Object.entries({
      ...seen,
      ...changed,
      ...seenInCalendar,
      ...seenOnBoard,
      ...seenInComposer,
    })) {
      expect(count, what).toBeGreaterThanOrEqual(5);
    }
  }, 60_000);
});

const REPLANS = 300;

describe("what the page says of moving posts along with their slots", () => {
  it(`is what becomes of them in ${REPLANS} random newsrooms`, async () => {
    for (let seed = 1; seed <= REPLANS; seed++) {
      try {
        await compareReplan(seed);
      } catch (error) {
        if (error instanceof Error) {
          error.message = `Seed ${seed}: ${error.message}`;
        }
        throw error;
      }
    }
    for (const [what, count] of Object.entries(replans)) {
      expect(count, what).toBeGreaterThanOrEqual(5);
    }
  }, 60_000);
});
