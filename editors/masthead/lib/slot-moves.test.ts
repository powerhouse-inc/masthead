import { describe, expect, it } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { after, changes, type After } from "./after.js";
import { roomOf, type Room } from "./room.js";
import { movesAlong, offSlot } from "./slot-moves.js";

const ready = sampleNewsroom().snapshot();
const before = roomOf(ready);
const { posts } = ready;
const state = ready.publication.state;

/** The room after a change that the document allows. */
function roomAfter(end: After): Room {
  if (!end.ok) throw new Error(end.why);
  return end.room;
}
const titles = (lines: { post: { id: string } }[]) =>
  lines.map(({ post }) => post.id);

describe("another time zone", () => {
  const berlin = roomAfter(
    after(ready, changes.updateSettings({ timezone: "Europe/Berlin" })),
  );

  it("moves the slots, and no post", () => {
    const lines = offSlot(posts, before, berlin, SAMPLE_NOW);
    expect(titles(lines)).toContain("sewing");
    expect(lines[0]).toMatchObject({ at: Date.parse("2027-01-12T10:00:00Z") });
  });

  it("can take the posts along to the slots' new times", () => {
    const [sewing] = offSlot(posts, before, berlin, SAMPLE_NOW);
    const moves = movesAlong([sewing], before, berlin, SAMPLE_NOW);
    // 10:00 in Berlin is 09:00 in Lisbon, which is over at 09:18.
    expect(moves.moves).toEqual([]);
    expect(titles(moves.tooLate)).toEqual(["sewing"]);
  });

  it("orders the moves so that none lands on a post still to be moved", () => {
    const azores = roomAfter(
      after(ready, changes.updateSettings({ timezone: "Atlantic/Azores" })),
    );
    const lines = offSlot(posts, before, azores, SAMPLE_NOW);
    const { moves } = movesAlong(lines, before, azores, SAMPLE_NOW);
    expect(moves.length).toBeGreaterThan(1);
    const from = moves.map(({ was }) => was);
    // They all go an hour later, so the last one goes first.
    expect(from).toEqual(from.toSorted((one, other) => other - one));
    for (const { was, slot } of moves) {
      expect(slot.at.getTime() - was).toBe(3_600_000);
    }
  });
});

describe("a slot at another time", () => {
  const [slot] = state.slots.filter(({ id }) => id === "2-10:00");

  it("leaves its posts where they are, off any slot", () => {
    const moved = roomAfter(
      after(ready, changes.saveSlot({ ...slot, weekday: 5, time: "09:30" })),
    );
    const lines = offSlot(posts, before, moved, SAMPLE_NOW);
    expect(titles(lines)).toContain("sewing");
    const { moves } = movesAlong(lines, before, moved, SAMPLE_NOW);
    const sewing = moves.find(({ postId }) => postId === "sewing");
    // The Friday of the same week.
    expect(sewing?.slot).toEqual({
      at: new Date("2027-01-15T09:30:00Z"),
      slotId: "2-10:00",
    });
  });

  it("leaves no way along if it is removed", () => {
    const gone = roomAfter(after(ready, changes.removeSlot({ id: slot.id })));
    const lines = offSlot(posts, before, gone, SAMPLE_NOW);
    expect(titles(lines)).toContain("sewing");
    expect(movesAlong(lines, before, gone, SAMPLE_NOW).moves).toEqual([]);
  });

  it("says nothing if only its name changes", () => {
    const named = roomAfter(
      after(ready, changes.saveSlot({ ...slot, label: "Longer read" })),
    );
    expect(offSlot(posts, before, named, SAMPLE_NOW)).toEqual([]);
  });
});
