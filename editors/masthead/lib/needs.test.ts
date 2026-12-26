import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { emptyNewsroom, SAMPLE_NOW } from "../dev/sample.js";
import { roomFor, withChannel } from "../dev/testing.js";
import { asDoc } from "./memory-posts.js";
import { asksOf, needsOf, othersWait } from "./needs.js";
import type { PostDoc } from "./newsroom.js";
import { roomOf, type Room } from "./room.js";
import { upcoming } from "./runsheet.js";
import { DAY, HOUR } from "./time.js";

const at = (day: number, clock: string) =>
  `2027-01-${String(day).padStart(2, "0")}T${clock}:00.000Z`;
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
        destinations: [
          goesTo.main("blog"),
          goesTo.teaser("x", 0, "Read {link}"),
        ],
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
    expect(kinds(wren.posts, wren.room)).toEqual([]);
  });

  it("leaves to others what only they can do", () => {
    const asks = (me: Parameters<typeof roomFor>[0]) => {
      const { room, posts } = roomFor(me);
      return asksOf(posts, room, SAMPLE_NOW).map(
        ({ kind, post }) => `${kind} ${post?.id}`,
      );
    };
    expect(asks("noor")).toEqual([]);
    expect(asks("dario")).toEqual(["reconnect tram"]);
    expect(asks("wren")).toEqual(["missed solder"]);
    expect(asks("mika")).toEqual([]);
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

  it("tells of a teaser whose main post was taken off the blog", () => {
    const { room } = roomFor("noor");
    const url = "https://putright.example/way";
    const off = onItsWay(
      steps.delivered("blog", "SENT", at(12, "09:00"), { url }),
      steps.delivered("x", "UNCLEAR", at(12, "09:00")),
      steps.offBlog("noor", at(12, "09:05")),
      // It isn't there, send it again. But there is nothing to point to.
      steps.delivered("x", "QUEUED", at(12, "09:10")),
    );
    expect(kinds([off], room)).toEqual(["no-link way"]);
    expect(upcoming(off, room)).toEqual([]);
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

  it("asks for a sign-in at the time of the place that needs it", () => {
    const { room, posts } = roomFor("noor");
    const reconnect = (from: Room, now = SAMPLE_NOW) =>
      needsOf(posts, from, now).filter(({ kind }) => kind === "reconnect");
    expect(reconnect(room)).toMatchObject([
      { channelId: "linkedin", at: Date.parse(at(14, "11:00")) },
    ]);
    // A teaser of a post that is out waits for X, and nobody knows the time.
    const off = withChannel(room, "x", { enabled: false });
    const letter = posts.filter(({ id }) => id === "letter41");
    expect(needsOf(letter, off, SAMPLE_NOW)).toContainEqual(
      expect.objectContaining({ kind: "reconnect", channelId: "x", at: null }),
    );
  });

  it("has a stuck channel until the server has looked at the slot", () => {
    const { room, posts } = roomFor("noor");
    const sewing = posts.filter(({ id }) => id === "sewing");
    const off = withChannel(room, "blog", { enabled: false });
    const slot = Date.parse(at(12, "10:00"));
    expect(kinds(sewing, off, slot)).toEqual(["reconnect sewing"]);
    expect(kinds(sewing, off, slot + HOUR)).toEqual(["reconnect sewing"]);
    // Nobody has approved this one, so nothing of it goes anywhere.
    const battery = posts.filter(({ id }) => id === "battery");
    const noX = withChannel(room, "x", { enabled: false });
    const four = Date.parse(at(12, "16:00"));
    expect(kinds(battery, noX, four)).toEqual(["review battery"]);
  });

  it("has a post that was approved after its slot at once", () => {
    const { room } = roomFor("noor");
    const late = asDoc(
      buildPost(
        {
          id: "late",
          title: "L",
          author: "mika",
          at: at(11, "09:00"),
          body: "B",
          destinations: [goesTo.main("blog")],
        },
        steps.slot(at(12, "09:00"), "noor", at(11, "12:00")),
        steps.submitted("mika", at(11, "12:00")),
        steps.approved("noor", at(12, "09:01"), room.rules),
      ),
    );
    const [need] = needsOf([late], room, SAMPLE_NOW);
    expect(need).toMatchObject({
      kind: "missed",
      at: Date.parse(at(12, "09:00")),
    });
  });

  it("has a post that stricter rules have stopped", () => {
    const strict = (me: Parameters<typeof roomFor>[0]) => {
      const { room, posts } = roomFor(me);
      const rules = { ...room.rules, requiredApprovals: 2 };
      return kinds(posts, { ...room, rules });
    };
    expect(strict("noor")).toContain("reapprove sewing");
    expect(strict("dario")).toContain("reapprove sewing");
    expect(strict("mika")).toContain("reapprove sewing");
    expect(strict("wren")).not.toContain("reapprove sewing");
    // Without a slot nothing is stopped, but it still can't be planned.
    expect(strict("wren")).toContain("reapprove bulb");
  });

  it("tells the writer of an approved text that a place can't take", () => {
    const { room } = roomFor("mika");
    const approved = (...more: Parameters<typeof buildPost>[1][]) =>
      asDoc(
        buildPost(
          {
            id: "long",
            title: "L",
            author: "mika",
            at: at(11, "09:00"),
            body: "B",
            destinations: [goesTo.alone("x")],
          },
          steps.submitted("mika", at(11, "10:00")),
          ...more,
          steps.approved("noor", at(11, "11:00"), room.rules),
        ),
      );
    const body = "Words. ".repeat(60);
    const long = approved(steps.edited("mika", at(11, "10:30"), { body }));
    expect(kinds([approved()], room)).toEqual([]);
    expect(kinds([long], room)).toEqual(["unfit long"]);
    expect(kinds([long], roomFor("wren").room)).toEqual([]);
  });

  it("keeps telling them once the rest of the post is out", () => {
    const text = `${"Words. ".repeat(60)}{link}`;
    const url = "https://putright.example/way";
    const { room } = roomFor("noor");
    const out = asDoc(
      buildPost(
        {
          id: "way",
          title: "On its way",
          author: "mika",
          at: at(11, "09:00"),
          body: "Words.",
          destinations: [goesTo.main("blog"), goesTo.teaser("x", 60, text)],
        },
        steps.submitted("mika", at(11, "10:00")),
        steps.approved("dario", at(11, "11:00"), room.rules),
        steps.slot(at(12, "09:00"), "noor", at(11, "12:00")),
        steps.started(at(12, "09:00"), room.rules, room.moduleOf),
        steps.delivered("blog", "SENT", at(12, "09:00"), { url }),
      ),
    );
    const unfit = {
      kind: "unfit",
      channelId: "x",
      at: Date.parse(at(12, "10:00")),
    };
    const mika = roomFor("mika").room;
    // Its text is locked, and only an editor can leave the place out.
    expect(asksOf([out], mika, SAMPLE_NOW)).toMatchObject([unfit]);
    expect(needsOf([out], mika, SAMPLE_NOW)).toEqual([]);
    expect(needsOf([out], room, SAMPLE_NOW)).toMatchObject([unfit]);
  });

  it("doesn't tell them of a place that no link will come for", () => {
    const text = `${"Words. ".repeat(60)}{link}`;
    const url = "https://putright.example/way";
    const { room } = roomFor("noor");
    const off = asDoc(
      buildPost(
        {
          id: "way",
          title: "On its way",
          author: "noor",
          at: at(11, "09:00"),
          body: "Words.",
          destinations: [goesTo.main("blog"), goesTo.teaser("x", 0, text)],
        },
        steps.submitted("noor", at(11, "10:00")),
        steps.approved("dario", at(11, "11:00"), room.rules),
        steps.slot(at(12, "09:00"), "noor", at(11, "12:00")),
        steps.started(at(12, "09:00"), room.rules, room.moduleOf),
        steps.delivered("blog", "SENT", at(12, "09:00"), { url }),
        steps.delivered("x", "UNCLEAR", at(12, "09:00")),
        steps.offBlog("noor", at(12, "09:05")),
        steps.delivered("x", "QUEUED", at(12, "09:10")),
      ),
    );
    expect(kinds([off], room)).toEqual(["no-link way"]);
  });

  describe("a post that nobody can approve", () => {
    const three = (me: Parameters<typeof roomFor>[0]) => {
      const { room, posts } = roomFor(me);
      const rules = { ...room.rules, requiredApprovals: 3 };
      const battery = posts.filter(({ id }) => id === "battery");
      return kinds(battery, { ...room, rules });
    };

    it("is told to those who can change that", () => {
      // Noor and Dario can still give theirs, but that isn't enough.
      expect(three("noor")).toEqual(["review battery", "no-way battery"]);
      expect(three("dario")).toEqual(["review battery"]);
      expect(three("wren")).toEqual([]);
      const { room, posts } = roomFor("wren");
      const rules = { ...room.rules, requiredApprovals: 3 };
      const battery = posts.filter(({ id }) => id === "battery");
      const [ask] = asksOf(battery, { ...room, rules }, SAMPLE_NOW);
      expect(ask.kind).toBe("no-way");
    });

    it("can be one place of it", () => {
      const { room } = roomFor("noor");
      const changed = onItsWay(
        steps.delivered("blog", "FAILED", at(12, "09:00"), { error: "No." }),
        steps.changedPlace("noor", at(12, "09:05"), "blog", "Other words."),
      );
      const rules = { ...room.rules, reviewers: ["noor"] };
      const [need] = needsOf([changed], { ...room, rules }, SAMPLE_NOW);
      expect(need).toMatchObject({ kind: "no-way", channelId: "blog" });
    });

    it("isn't told twice to who is alone", () => {
      const { room, posts } = roomFor("noor");
      const members = room.publication.members.slice(0, 1);
      const publication = { ...room.publication, members };
      const rules = { ...room.rules, reviewers: ["noor"] };
      const mine = posts.filter(({ id }) => id === "kettle");
      expect(kinds(mine, { ...room, publication, rules })).toEqual(["alone"]);
    });
  });

  it("asks nobody for what they may not do", () => {
    // Wren was an editor when they changed Mika's post, and is an author now.
    const post = (...more: Parameters<typeof buildPost>[1][]) =>
      asDoc(
        buildPost(
          {
            id: "both",
            title: "B",
            author: "mika",
            at: at(11, "09:00"),
            body: "Words.",
            destinations: [goesTo.main("blog")],
          },
          steps.edited("wren", at(11, "09:10"), { body: "Better words." }),
          steps.submitted("mika", at(11, "10:00")),
          ...more,
        ),
      );
    const { room } = roomFor("noor");
    const approved = post(steps.approved("noor", at(11, "11:00"), room.rules));
    const sentBack = post(
      steps.sentBack("noor", at(11, "11:00"), room.rules, "Shorter."),
    );
    const told = (doc: PostDoc, from: Room) =>
      (["noor", "dario", "mika", "wren"] as const).filter(
        (me) => kinds([doc], { ...from, me: roomFor(me).room.me }).length > 0,
      );
    const strict = { ...room, rules: { ...room.rules, requiredApprovals: 2 } };
    expect(told(approved, strict)).toEqual(["noor", "dario", "mika"]);
    expect(told(sentBack, room)).toEqual(["mika"]);
    // Once Mika has left, the editors have to go on with it.
    const members = room.publication.members.filter(({ id }) => id !== "mika");
    const publication = { ...room.publication, members };
    expect(told(sentBack, { ...room, publication })).toEqual(["noor", "dario"]);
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
