import { describe, expect, it } from "vitest";
import { replanned, type Clock, type PlannedPost } from "./replan.js";

const NOW = Date.parse("2027-01-12T09:18:00Z");
const slot = (id: string, weekday: number, time: string) => ({
  id,
  weekday,
  time,
});
const lisbon: Clock = {
  timezone: "Europe/Lisbon",
  slots: [slot("a", 2, "10:00"), slot("b", 2, "16:00"), slot("c", 4, "10:00")],
};
const on = (timezone: string): Clock => ({ ...lisbon, timezone });
const post = (id: string, at: string, slotId: string | null): PlannedPost => ({
  id,
  at: Date.parse(`2027-01-${at}:00Z`),
  slotId,
});
const inWords = (posts: PlannedPost[], after: Clock, before = lisbon) =>
  replanned(posts, before, after, NOW).map(({ id, to, stays, blockedBy }) =>
    to === null
      ? `${id} ${stays}${blockedBy ? ` ${blockedBy}` : ""}`
      : `${id} ${new Date(to).toISOString().slice(8, 16)}`,
  );

describe("posts that move along with their slots", () => {
  it("each follow their own, also onto a time that another one leaves", () => {
    // Six hours later in Chicago: `one` lands where `two` was.
    const posts = [post("one", "12T10:00", "a"), post("two", "12T16:00", "b")];
    expect(inWords(posts, on("America/Chicago"))).toEqual([
      "one 12T16:00",
      "two 12T22:00",
    ]);
  });

  it("trade places where their slots do", () => {
    const swapped: Clock = {
      ...lisbon,
      slots: [slot("a", 2, "16:00"), slot("b", 2, "10:00")],
    };
    const posts = [post("one", "12T10:00", "a"), post("two", "12T16:00", "b")];
    expect(inWords(posts, swapped)).toEqual(["one 12T16:00", "two 12T10:00"]);
  });

  it("stay if a post without a slot is there, and so do those behind", () => {
    const posts = [
      post("one", "12T10:00", "a"),
      post("two", "12T16:00", "b"),
      post("free", "12T22:00", null),
    ];
    expect(inWords(posts, on("America/Chicago"))).toEqual([
      "one taken two",
      "two taken free",
      "free no-slot",
    ]);
  });

  it("stay in the same week when the day changes", () => {
    const friday: Clock = { ...lisbon, slots: [slot("a", 5, "09:30")] };
    expect(inWords([post("one", "19T10:00", "a")], friday)).toEqual([
      "one 22T09:30",
    ]);
  });

  it("stay if the new time is over, or their slot is gone", () => {
    const posts = [post("one", "12T10:00", "a"), post("c", "14T10:00", "c")];
    expect(inWords(posts, on("Europe/Berlin"))).toEqual([
      "one past",
      "c 14T09:00",
    ]);
    const none: Clock = { ...lisbon, slots: [slot("a", 2, "10:00")] };
    expect(inWords(posts, none)).toEqual(["c gone"]);
  });

  it("aren't told if their time stays the same", () => {
    const more: Clock = {
      ...lisbon,
      slots: [...lisbon.slots, slot("d", 6, "10:00")],
    };
    expect(inWords([post("one", "12T10:00", "a")], more)).toEqual([]);
  });

  it("follow nothing if they had left their slot before", () => {
    const posts = [post("one", "12T11:00", "a")];
    expect(inWords(posts, on("America/Chicago"))).toEqual(["one no-slot"]);
    // With the same clock, such a post has nothing to do with the change.
    const other: Clock = { ...lisbon, slots: [slot("a", 3, "10:00")] };
    expect(inWords(posts, other)).toEqual([]);
  });

  it("never end on one time together", () => {
    // The clocks go forward: 01:00 and 02:00 fall together on that Sunday.
    const before: Clock = {
      timezone: "UTC",
      slots: [slot("a", 7, "01:30"), slot("b", 7, "02:30")],
    };
    const posts: PlannedPost[] = [
      { id: "one", at: Date.parse("2027-03-28T01:30:00Z"), slotId: "a" },
      { id: "two", at: Date.parse("2027-03-28T02:30:00Z"), slotId: "b" },
    ];
    const after = { ...before, timezone: "Europe/Berlin" };
    const ends = replanned(posts, before, after, NOW).map(
      ({ from, to }) => to ?? from,
    );
    expect(new Set(ends).size).toBe(2);
  });
});
