import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { atDesk, refusal, value, withChannel } from "../dev/testing.js";
import { after, changes, type After } from "./after.js";
import { roomOf, type Room } from "./room.js";
import { slotChange } from "./slot-moves.js";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-25T12:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

/** The room after a change that the document allows. */
function roomAfter(end: After): Room {
  if (!end.ok) throw new Error(end.why);
  return end.room;
}
const zone = (timezone: string) => changes.updateSettings({ timezone });

/** What the page shows of a change in this newsroom. */
function shown(
  newsroom: ReturnType<typeof sampleNewsroom>,
  step: ReturnType<typeof zone> | ReturnType<typeof changes.saveSlot>,
) {
  const ready = newsroom.snapshot();
  const afterwards = roomAfter(after(ready, step));
  const now = Math.max(SAMPLE_NOW, Date.now() + ready.offset);
  return slotChange(ready.posts, roomOf(ready), afterwards, now);
}
const lineOf = <T extends { post: { id: string } }>(lines: T[], id: string) =>
  lines.find(({ post }) => post.id === id);

describe("another time zone", () => {
  it("lists every planned post, also one that lands on another slot", () => {
    const { stay, along } = shown(sampleNewsroom(), zone("America/Chicago"));
    for (const lines of [stay, along]) {
      const ids = lines.map(({ post }) => post.id);
      expect(ids).toContain("sewing");
      // 16:00 in Lisbon is 10:00 in Chicago, which is a slot of others.
      expect(ids).toContain("battery");
    }
    expect(lineOf(stay, "sewing")?.text).toBe(
      "Stays at this moment: today, 04:00 in Chicago. That isn’t its slot any more.",
    );
    expect(lineOf(stay, "battery")?.text).toBe(
      "Stays at this moment: today, 10:00 in Chicago. It takes the slot “Long read” there.",
    );
  });

  it("shows where each would go, on the clock of today", () => {
    const { along, canMove } = shown(sampleNewsroom(), zone("America/Chicago"));
    expect(lineOf(along, "sewing")).toMatchObject({
      at: Date.parse("2027-01-12T10:00:00Z"),
      to: Date.parse("2027-01-12T16:00:00Z"),
      text: "10:00 in Chicago then, in its slot.",
    });
    expect(canMove).toBe(along.filter(({ to }) => to !== null).length);
  });

  it("says whom an approved newsletter reaches then", () => {
    const ready = sampleNewsroom().snapshot();
    const letters = (room: Room) =>
      withChannel(room, "x", {
        moduleId: "mailchimp",
        name: "Letters",
        accountLabel: "1,204 people",
      });
    const afterwards = roomAfter(after(ready, zone("America/Chicago")));
    const { along } = slotChange(
      ready.posts,
      letters(roomOf(ready)),
      letters(afterwards),
      SAMPLE_NOW,
    );
    // Approved, and in review.
    expect(lineOf(along, "sewing")?.text).toMatch(/by email to 1,204 people/);
    expect(lineOf(along, "battery")?.text).not.toMatch(/by email/);
  });

  it("names those that can't move, and why", () => {
    const { along } = shown(sampleNewsroom(), zone("Europe/Berlin"));
    expect(lineOf(along, "sewing")).toMatchObject({
      to: null,
      text: "Can’t move along: its new time is over already. It stays at this moment: today, 11:00 in Berlin. That isn’t its slot any more.",
    });
  });

  it("concerns nobody if both clocks show the same", () => {
    const { stay, along } = shown(sampleNewsroom(), zone("Europe/London"));
    expect(stay).toEqual([]);
    expect(along).toEqual([]);
  });
});

describe("a slot at another time", () => {
  const thursday = (time: string) =>
    changes.saveSlot({
      ...sampleNewsroom()
        .snapshot()
        .publication.state.slots.find(({ id }) => id === "4-10:00")!,
      time,
    });

  it("says who is in the way, before it is saved", async () => {
    const newsroom = sampleNewsroom();
    const at = new Date("2027-01-14T14:00:00Z");
    await value(atDesk(newsroom).actions.schedule("bulb", { at }));
    const { along, canMove } = shown(newsroom, thursday("14:00"));
    expect(lineOf(along, "tram")?.text).toBe(
      "Can’t move along: “Darning, explained with a light bulb” is at its new time and stays. It stays at 10:00, outside of its slot.",
    );
    // The one of the next week still can.
    expect(lineOf(along, "piano")).toMatchObject({
      to: Date.parse("2027-01-21T14:00:00Z"),
      text: "Moves along with its slot.",
    });
    expect(canMove).toBe(1);
  });

  it("says nothing if only its name changes", () => {
    const { stay, along } = shown(sampleNewsroom(), thursday("10:00"));
    expect([...stay, ...along]).toEqual([]);
  });
});

describe("moving along", () => {
  const chicago = { settings: { timezone: "America/Chicago" } };
  const timesOf = (newsroom: ReturnType<typeof sampleNewsroom>) =>
    Object.fromEntries(
      newsroom
        .snapshot()
        .posts.map(({ id, state }) => [id, state.schedule?.slotAt]),
    );

  it("does all that the page said, in one step", async () => {
    const newsroom = sampleNewsroom();
    const { along, seen } = shown(newsroom, zone("America/Chicago"));
    await value(atDesk(newsroom).actions.replan(chicago, seen));
    const times = timesOf(newsroom);
    for (const { post, at, to } of along) {
      expect(times[post.id]).toBe(new Date(to ?? at!).toISOString());
    }
    expect(newsroom.snapshot().publication.state.timezone).toBe(
      "America/Chicago",
    );
  });

  it("does nothing at all if a colleague has moved one of them", async () => {
    const newsroom = sampleNewsroom();
    const { seen } = shown(newsroom, zone("America/Chicago"));
    const { actions } = atDesk(newsroom);
    const saturday = { at: new Date("2027-01-16T12:00:00Z") };
    await value(actions.schedule("kettle", saturday));
    const before = timesOf(newsroom);
    const { code, message } = await refusal(actions.replan(chicago, seen));
    expect(code).toBe("REFUSED");
    expect(message).toBe(
      "“Why your kettle has no screws” has another time since you looked. Nothing was changed. Look at the list again.",
    );
    expect(timesOf(newsroom)).toEqual(before);
    expect(newsroom.snapshot().publication.state.timezone).toBe(
      "Europe/Lisbon",
    );
  });

  it("does nothing if one was taken off the plan, or a new one came", async () => {
    const off = sampleNewsroom();
    const one = shown(off, zone("America/Chicago")).seen;
    await value(atDesk(off).actions.unschedule("cafe"));
    const gone = await refusal(atDesk(off).actions.replan(chicago, one));
    expect(gone.message).toMatch(/^“What a repair café costs to run” has no/);

    const more = sampleNewsroom();
    const two = shown(more, zone("America/Chicago")).seen;
    const free = { at: new Date("2027-01-26T10:00:00Z"), slotId: "2-10:00" };
    await value(atDesk(more).actions.schedule("bulb", free));
    const came = await refusal(atDesk(more).actions.replan(chicago, two));
    expect(came.message).toMatch(/^“Darning.*” is in one of these slots now/);
  });

  it("is for admins, and checks the settings like any other change", async () => {
    const newsroom = sampleNewsroom();
    const { seen } = shown(newsroom, zone("America/Chicago"));
    const dario = atDesk(newsroom, "dario").actions.replan(chicago, seen);
    expect((await refusal(dario)).code).toBe("FORBIDDEN");
    const wrong = { settings: { timezone: "Nowhere/At all" } };
    const noor = atDesk(newsroom).actions.replan(wrong, []);
    expect((await refusal(noor)).code).toBe("INVALID");
  });
});
