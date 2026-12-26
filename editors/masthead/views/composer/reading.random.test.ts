/**
 * Somebody corrects the same few words over and over, here and there, takes some
 * back, and puts lines in between. Somebody else reads along. Whatever the
 * order: a line that they haven't had on the screen as it is now is still to be
 * read. One that hasn't changed is so only where new words begin right beside
 * it, which is rare.
 *
 * `SEEDS=3000 pnpm vitest run reading.random` looks further than the suite does.
 */
import { afterAll, describe, expect, it } from "vitest";
import type { NewPart } from "../../lib/what-is-new.js";
import { ReadMarks, unitsOf } from "./reading.js";

const SEEDS = Number(process.env.SEEDS ?? 200);
const FROM = Number(process.env.FROM ?? 0);

function dice(seed: number) {
  let state = seed * 7919 + 13;
  return (below: number) => {
    state = (state * 16807) % 2147483647;
    return Math.floor((state / 2147483647) * below);
  };
}

/** A line of the text, and which one it is however others move it. */
interface Line {
  id: number;
  text: string;
}
const OLD = ["See you on Tuesday.", "Bring glue.", "See you on Tuesday."];
const CHANGES = [
  ["Tuesday", "Wednesday"],
  ["Wednesday", "Tuesday"],
  ["glue", "tea"],
  ["tea", "glue"],
  ["See you", "We meet"],
  ["We meet", "See you"],
] as const;

/** Over 5,000 seeds it is 2 in 100, and from 1.8 to 2.6 in each 200 of them. */
const RARE = 0.04;
let [units, again] = [0, 0];
afterAll(() => expect(again / units).toBeLessThan(RARE));

describe("the same words corrected again and again", () => {
  it.each(Array.from({ length: SEEDS }, (_, index) => FROM + index))(
    "are read line by line, seed %i",
    (seed) => {
      const roll = dice(seed);
      const size = 2 + roll(6);
      const old = Array.from({ length: size }, (_, at) => OLD[at % 3]);
      let lines: Line[] = old.map((text, id) => ({ id, text }));
      let count = size;
      const marks = new ReadMarks();
      /** Which line said what when it was on the screen. */
      const seen = new Set<string>();
      for (let step = 0; step < 30; step++) {
        const at = roll(lines.length);
        const [from, to] = CHANGES[roll(CHANGES.length)];
        if (roll(6) > 0) {
          lines = lines.map((line, index) =>
            index === at
              ? { ...line, text: line.text.replace(from, to) }
              : line,
          );
        } else {
          // One that nobody could take for another.
          const more = { id: count, text: `Line ${count}, for once.` };
          lines = lines.toSpliced(at, 0, more);
          count++;
        }
        const part: NewPart = {
          ...{ key: "body", channelId: "blog", isHidden: false, name: "" },
          ...{ newWords: 1, gone: [], what: null, fileId: null },
          text: lines.map(({ text }) => text).join("\n\n"),
          approved: old.join("\n\n"),
        };
        for (const { key, line } of unitsOf(part)) {
          // Every other row is empty.
          const { id, text } = lines[line! / 2];
          const name = `${id} ${text}`;
          if (marks.has(key)) {
            expect(seen.has(name), `step ${step}: ${name}`).toBe(true);
          } else if (seen.has(name)) again++;
          units++;
          if (roll(3) > 0) continue;
          marks.add([key]);
          seen.add(name);
        }
      }
    },
  );
});
