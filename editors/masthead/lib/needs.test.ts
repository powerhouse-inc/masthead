import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import {
  emptyNewsroom,
  SAMPLE_NOW,
  sampleNewsroom,
  type Person,
} from "../dev/sample.js";
import { asDoc } from "./memory-posts.js";
import { freeSlots, gapsIn, needsOf, othersWait } from "./needs.js";
import type { PostDoc } from "./newsroom.js";
import { roomOf, type Room } from "./room.js";
import { DAY, HOUR } from "./time.js";

const at = (day: number, clock: string) =>
  `2027-01-${String(day).padStart(2, "0")}T${clock}:00.000Z`;
const roomFor = (me: Person) => {
  const ready = sampleNewsroom({ me }).snapshot();
  return { room: roomOf(ready), posts: ready.posts };
};
const kinds = (
  posts: readonly PostDoc[],
  room: Room,
  now: number = SAMPLE_NOW,
) =>
  needsOf(posts, room, now).map((need) =>
    "post" in need && need.post ? `${need.kind} ${need.post.id}` : need.kind,
  );

/** On the way since 09:00 today, with the main place and one teaser. */
const onItsWay = (...more: Parameters<typeof buildPost>[1][]) => {
  const { room } = roomFor("noor");
  return asDoc(
    buildPost(
      {
        id: "way",
        title: "On its way",
        author: "mika",
        at: at(11, "09:00"),
        body: "Words.",
        destinations: [goesTo.main("blog"), goesTo.teaser("x", 0, "{link}")],
      },
      steps.submitted("mika", at(11, "10:00")),
      steps.approved("dario", at(11, "11:00"), room.rules),
      steps.slot(at(12, "09:00"), "noor", at(11, "12:00")),
      steps.started(at(12, "09:00"), room.rules, room.moduleOf),
      ...more,
    ),
  );
};

describe("what needs me", () => {
  it("is everything an admin has to deal with, the late first", () => {
    const { room, posts } = roomFor("noor");
    expect(kinds(posts, room)).toEqual([
      "unclear glue",
      "handoff letter41",
      "review battery",
      "reconnect tram",
      "missed solder",
      "changes cafe",
    ]);
  });

  it("is for an editor what editors do, and their own changes", () => {
    const { room, posts } = roomFor("dario");
    expect(kinds(posts, room)).toEqual([
      "unclear glue",
      "handoff letter41",
      "review battery",
      "review kettle",
      "missed solder",
    ]);
  });

  it("is for an author only what is theirs", () => {
    const mika = roomFor("mika");
    expect(kinds(mika.posts, mika.room)).toEqual([]);
    const wren = roomFor("wren");
    expect(kinds(wren.posts, wren.room)).toEqual(["missed solder"]);
  });

  it("has a failed send, until somebody deals with it", () => {
    const { room } = roomFor("noor");
    const failed = steps.delivered("blog", "FAILED", at(12, "09:00"), {
      error: "The blog said no.",
    });
    expect(kinds([onItsWay(failed)], room)).toEqual(["failed way"]);
    expect(kinds([onItsWay(failed)], roomFor("mika").room)).toEqual([]);
  });

  it("asks for a link once that has been missing for a day", () => {
    const { room } = roomFor("noor");
    const withoutLink = onItsWay(
      steps.delivered("blog", "SENT", at(12, "09:00")),
    );
    expect(kinds([withoutLink], room)).toEqual([]);
    const later = Date.parse(at(13, "09:01"));
    expect(kinds([withoutLink], room, later)).toEqual(["no-link way"]);
  });

  it("reminds an author of a draft whose slot is close", () => {
    const { room } = roomFor("mika");
    const draft = (author: string, hour: string) =>
      asDoc(
        buildPost(
          { id: "draft", title: "D", author, at: at(11, "09:00"), body: "B" },
          steps.slot(at(12, hour), "noor", at(11, "12:00")),
        ),
      );
    expect(kinds([draft("mika", "20:00")], room)).toEqual(["unfinished draft"]);
    expect(kinds([draft("wren", "20:00")], room)).toEqual([]);
    const early = SAMPLE_NOW - 2 * DAY;
    expect(kinds([draft("mika", "20:00")], room, early)).toEqual([]);
  });

  it("asks for a sign-in only for a place that something is planned for", () => {
    const { room, posts } = roomFor("noor");
    const others = posts.filter(
      ({ state }) =>
        !state.destinations.some(({ channelId }) => channelId === "linkedin"),
    );
    expect(kinds(others, room)).not.toContain("reconnect tram");
    const need = needsOf(posts, room, SAMPLE_NOW).find(
      ({ kind }) => kind === "reconnect",
    );
    expect(need).toMatchObject({ channelId: "linkedin", post: { id: "tram" } });
  });

  it("tells who is alone that nobody can approve their posts", () => {
    const alone = roomOf(emptyNewsroom().snapshot());
    expect(kinds([], alone)).toEqual(["alone"]);
    const allowed = {
      ...alone,
      publication: { ...alone.publication, allowSelfApproval: true },
    };
    expect(kinds([], allowed)).toEqual([]);
    expect(kinds([], roomFor("noor").room)).toEqual([]);
  });

  it("has a name for each that stays the same, and no name twice", () => {
    const { room, posts } = roomFor("noor");
    const keys = needsOf(posts, room, SAMPLE_NOW).map(({ key }) => key);
    expect(new Set(keys).size).toBe(keys.length);
    const later = needsOf(posts, room, SAMPLE_NOW + HOUR);
    expect(later.map(({ key }) => key)).toEqual(keys);
  });
});

describe("what waits for others", () => {
  it("is what is in review and not mine to read", () => {
    const { room, posts } = roomFor("noor");
    expect(othersWait(posts, room).map(({ id }) => id)).toEqual(["kettle"]);
    const mika = roomFor("mika");
    expect(othersWait(mika.posts, mika.room).map(({ id }) => id)).toEqual([
      "battery",
      "kettle",
    ]);
  });
});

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
