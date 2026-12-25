import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { emptyNewsroom, SAMPLE_NOW } from "../dev/sample.js";
import { roomFor } from "../dev/testing.js";
import { freeSlots, gapsIn } from "./gaps.js";
import { asDoc } from "./memory-posts.js";
import { roomOf } from "./room.js";

const at = (day: number, clock: string) =>
  `2027-01-${String(day).padStart(2, "0")}T${clock}:00.000Z`;

describe("gaps", () => {
  const { room, posts } = roomFor("noor");
  const gaps = gapsIn(posts, room, SAMPLE_NOW);
  const { when } = room.times;

  it("shows 14 days from today, with every slot in them", () => {
    expect(gaps.days).toHaveLength(14);
    expect(gaps.days.map(({ cells }) => cells.length)).toEqual([
      2, 1, 1, 1, 0, 1, 1, 2, 1, 1, 1, 0, 1, 1,
    ]);
    const [tuesday] = gaps.days;
    expect(tuesday.cells.map((cell) => cell.post?.id)).toEqual([
      "sewing",
      "battery",
    ]);
  });

  it("finds the slots that are free", () => {
    expect(gaps.free.map((gap) => when(gap.at, SAMPLE_NOW))).toEqual([
      "Sun 17 Jan, 10:00",
      "Tue 19 Jan, 16:00",
      "Fri 22 Jan, 16:00",
      "Sun 24 Jan, 10:00",
    ]);
    expect(gaps.free[0].slot.label).toBe("Ask the workshop");
  });

  it("offers each approved post without a slot once, the oldest first", () => {
    expect(gaps.free.map((gap) => gap.fits?.id)).toEqual([
      "solder",
      "bulb",
      undefined,
      undefined,
    ]);
  });

  it("offers no post that the rules of today don't accept", () => {
    const rules = { ...room.rules, requiredApprovals: 2 };
    const { free } = gapsIn(posts, { ...room, rules }, SAMPLE_NOW);
    expect(free.every(({ fits }) => fits === null)).toBe(true);
  });

  it("offers no post that the document would refuse", () => {
    const untitled = asDoc(
      buildPost(
        {
          id: "untitled",
          title: "U",
          author: "mika",
          at: at(11, "09:00"),
          body: "Words.",
          destinations: [goesTo.main("blog")],
        },
        steps.submitted("mika", at(11, "09:01")),
        steps.edited("mika", at(11, "09:02"), { title: "" }),
        steps.approved("noor", at(11, "09:03"), room.rules),
      ),
    );
    const { free } = gapsIn([untitled], room, SAMPLE_NOW);
    expect(free.every(({ fits }) => fits === null)).toBe(true);
  });

  it("shows a slot that passed without a post as nothing, not as free", () => {
    const evening = gapsIn([], room, Date.parse(at(12, "13:00")));
    const [today] = evening.days;
    expect(today.cells.map((cell) => cell.isFree)).toEqual([false, true]);
  });

  it("shows a planned post outside the slots, too", () => {
    const extra = asDoc(
      buildPost(
        { id: "extra", title: "E", author: "mika", at: at(11, "09:00") },
        steps.slot(at(16, "11:11"), "noor", at(11, "12:00")),
      ),
    );
    const saturday = gapsIn([...posts, extra], room, SAMPLE_NOW).days[4];
    expect(saturday.cells.map((cell) => cell.post?.id)).toEqual(["extra"]);
  });

  it("finds nothing without slots", () => {
    const empty = roomOf(emptyNewsroom().snapshot());
    const none = gapsIn([], empty, SAMPLE_NOW);
    expect(none.free).toEqual([]);
    expect(none.days).toHaveLength(14);
  });

  it("knows the next free slots beyond these days", () => {
    const next = freeSlots(posts, room, SAMPLE_NOW, 6);
    expect(next.map(({ at }) => when(at, SAMPLE_NOW))).toEqual([
      "Sun 17 Jan, 10:00",
      "Tue 19 Jan, 16:00",
      "Fri 22 Jan, 16:00",
      "Sun 24 Jan, 10:00",
      "Tue 26 Jan, 10:00",
      "Tue 26 Jan, 16:00",
    ]);
  });
});
