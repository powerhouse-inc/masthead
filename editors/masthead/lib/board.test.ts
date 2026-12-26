import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import {
  busyNewsroom,
  SAMPLE_NOW,
  sampleModuleOf,
  sampleNewsroom,
} from "../dev/sample.js";
import { roomFor, roomWith } from "../dev/testing.js";
import {
  boardOf,
  cardDate,
  cardOf,
  choicesOf,
  columnOf,
  isFiltering,
  needsOlder,
  STEPS,
} from "./board.js";
import { PLAIN_VIEW, type BoardView } from "./board-view.js";
import { asDoc } from "./memory-posts.js";
import { needsOf } from "./needs.js";
import type { PostDoc } from "./newsroom.js";
import { roomOf } from "./room.js";
import { DAY, HOUR } from "./time.js";

const ids = (posts: readonly PostDoc[]) => posts.map(({ id }) => id);
const { room, posts, post } = roomFor("noor");
const see = (change: Partial<BoardView> = {}, all = posts, now = SAMPLE_NOW) =>
  boardOf(all, room, now, { ...PLAIN_VIEW, ...change });
const iso = (at: number) => new Date(at).toISOString();

/** A post that went out at that time. */
const outAt = (id: string, at: number, title = id) =>
  asDoc(
    buildPost(
      {
        id,
        title,
        slug: id,
        author: "mika",
        at: iso(at - 9 * HOUR),
        body: "A text.",
        destinations: [goesTo.main("blog")],
      },
      steps.slot(iso(at), "noor", iso(at - 8 * HOUR)),
      steps.submitted("mika", iso(at - 7 * HOUR)),
      steps.approved("noor", iso(at - 6 * HOUR), room.rules),
      steps.started(iso(at), room.rules, sampleModuleOf),
      steps.delivered("blog", "SENT", iso(at), {
        url: "https://putright.example/a",
      }),
    ),
  );

describe("the columns", () => {
  it("hold every post at its step, in the order of time", () => {
    const { columns } = see();
    expect(ids(columns.IDEA)).toEqual([
      "tractor",
      "piano",
      "letter42",
      "chain",
    ]);
    expect(ids(columns.DRAFT)).toEqual(["zip", "radio"]);
    expect(ids(columns.IN_REVIEW)).toEqual(["battery", "kettle"]);
    expect(ids(columns.CHANGES_REQUESTED)).toEqual(["cafe"]);
    // The one that missed its slot comes first.
    expect(ids(columns.APPROVED)).toEqual(["solder", "sewing", "tram", "bulb"]);
    // What is still on its way first, then the latest.
    expect(ids(columns.OUT)).toEqual(["glue", "letter41", "hinge"]);
  });

  it("have each post once, and the archived ones apart", () => {
    const { columns, archived } = see();
    const shown = STEPS.flatMap((step) => ids(columns[step]));
    expect(new Set(shown).size).toBe(shown.length);
    expect(ids(archived)).toEqual(["holiday"]);
    expect(shown.length + archived.length).toBe(posts.length);
    expect(columnOf(post("holiday").state)).toBe("ARCHIVED");
  });

  it("put the newest of those without a slot first, whoever writes in them", () => {
    const made = (id: string, days: number) =>
      asDoc(
        buildPost({
          id,
          title: id,
          author: "mika",
          at: iso(SAMPLE_NOW - days * DAY),
        }),
      );
    const [old, middle, fresh] = [made("a", 9), made("b", 5), made("c", 1)];
    const { columns } = see({}, [middle, old, fresh]);
    expect(ids(columns.DRAFT)).toEqual(["c", "b", "a"]);
  });
});

describe("what is out", () => {
  const today = Math.floor(SAMPLE_NOW / DAY) * DAY;
  const all = [
    outAt("recent", today - 14 * DAY + HOUR),
    outAt("older", today - 14 * DAY - HOUR),
    outAt("ancient", today - 400 * DAY),
  ];

  it("shows two weeks, and says how many came before", () => {
    const page = see({}, all);
    expect(ids(page.columns.OUT)).toEqual(["recent"]);
    expect(page.older).toBe(2);
  });

  it("shows all of it once somebody wants that, or looks for something", () => {
    const page = see({ showsOlder: true }, all);
    expect(ids(page.columns.OUT)).toEqual(["recent", "older", "ancient"]);
    expect(page.older).toBe(0);
    expect(ids(see({ find: "ancient" }, all).columns.OUT)).toEqual(["ancient"]);
  });

  it("keeps a post that somebody has just finished, whenever it started", () => {
    const { state } = outAt("long", today - 30 * DAY);
    const finished = { ...state, publishedAt: iso(SAMPLE_NOW - HOUR) };
    const page = see({}, [{ ...outAt("long", today), state: finished }]);
    expect(ids(page.columns.OUT)).toEqual(["long"]);
  });

  it("keeps whatever is still on its way", () => {
    const { state } = post("letter41");
    const later = SAMPLE_NOW + 60 * DAY;
    const page = see({}, [{ ...post("letter41"), state }], later);
    expect(ids(page.columns.OUT)).toEqual(["letter41"]);
  });
});

describe("looking for a post", () => {
  const found = (change: Partial<BoardView>) => {
    const { columns, archived } = see(change);
    return {
      shown: STEPS.flatMap((step) => ids(columns[step])).sort(),
      archived: ids(archived),
    };
  };

  it("goes by the words of its title, in any order and spelling", () => {
    expect(found({ find: "KETTLE" }).shown).toEqual(["kettle"]);
    expect(found({ find: "screws kettle" }).shown).toEqual(["kettle"]);
    expect(found({ find: "cafe" }).shown).toEqual(["cafe"]);
    expect(found({ find: "letter" }).shown).toEqual(["letter41", "letter42"]);
    expect(found({ find: "nothing like it" }).shown).toEqual([]);
  });

  it("forgives a wrong letter only if nothing else fits", () => {
    expect(found({ find: "ketle" }).shown).toEqual(["kettle"]);
    expect(found({ find: "machine" }).shown).toEqual(["hinge", "sewing"]);
  });

  it("doesn't mix what is only alike with what fits", () => {
    const [one, two] = ["Bread knives", "Break it, then fix it"].map(
      (title, index) => ({
        ...posts[index],
        state: { ...posts[index].state, title, status: "DRAFT" as const },
      }),
    );
    const titles = (find: string) =>
      see({ find }, [one, two]).columns.DRAFT.map(({ state }) => state.title);
    expect(titles("bread")).toEqual(["Bread knives"]);
    expect(titles("breac").toSorted()).toEqual([
      "Bread knives",
      "Break it, then fix it",
    ]);
  });

  it("takes letters as somebody types them who doesn't have them", () => {
    const named = [
      "Die Straße der Schönheit",
      "Smørrebrød for beginners",
      "Œuvres complètes d’un café",
      "Færøerne og Ålborg",
      "Łódź, đá and Þingvellir",
    ].map((title, index) => ({
      ...posts[index],
      state: { ...posts[index].state, title, status: "DRAFT" as const },
    }));
    const first = (find: string) =>
      see({ find }, named).columns.DRAFT.map(({ state }) =>
        state.title.slice(0, 4),
      );
    for (const find of [
      "strasse",
      "STRAẞE",
      "Straße",
      "schonheit",
      "schoenheit",
    ]) {
      expect(first(find), find).toEqual(["Die "]);
    }
    for (const find of ["smorrebrod", "smoerrebroed", "Smørrebrød"]) {
      expect(first(find), find).toEqual(["Smør"]);
    }
    for (const find of ["oeuvres", "completes"]) {
      expect(first(find), find).toEqual(["Œuvr"]);
    }
    for (const find of ["faeroerne", "alborg", "aalborg"]) {
      expect(first(find), find).toEqual(["Fær" + "ø"]);
    }
    for (const find of ["lodz", "da", "thingvellir"]) {
      expect(first(find), find).toContain("Łódź");
    }
  });

  it("takes two swapped letters for one mistake", () => {
    expect(found({ find: "kettel" }).shown).toEqual(["kettle"]);
    expect(found({ find: "ekttle" }).shown).toEqual(["kettle"]);
    // Two mistakes are too many.
    expect(found({ find: "ekttel" }).shown).toEqual([]);
  });

  it("goes by channel, writer and tag, all at once", () => {
    expect(found({ channel: "linkedin" }).shown).toEqual(["tractor", "tram"]);
    expect(found({ person: "wren" }).shown).toEqual(
      ["battery", "bulb", "chain", "radio", "solder"].sort(),
    );
    expect(found({ tag: "sewing" }).shown).toEqual(["bulb", "sewing"]);
    expect(found({ tag: "sewing", person: "mika" }).shown).toEqual(["sewing"]);
    expect(
      found({ tag: "sewing", person: "mika", find: "tram" }).shown,
    ).toEqual([]);
  });

  it("goes by what needs the person who looks, as the Desk does", () => {
    const needed = (me: "noor" | "mika" | "dario") => {
      const { room: hers } = roomFor(me);
      const { columns } = boardOf(posts, hers, SAMPLE_NOW, {
        ...PLAIN_VIEW,
        needsMe: true,
      });
      return STEPS.flatMap((step) => ids(columns[step])).sort();
    };
    const onDesk = (me: "noor" | "mika" | "dario") =>
      [
        ...new Set(
          needsOf(posts, roomFor(me).room, SAMPLE_NOW).flatMap(
            (need) => need.post?.id ?? [],
          ),
        ),
      ].sort();
    for (const me of ["noor", "mika", "dario"] as const) {
      expect(needed(me), me).toEqual(onDesk(me));
    }
    expect(needed("noor")).toContain("battery");
    expect(needed("dario")).toContain("kettle");
    expect(found({ needsMe: true, channel: "linkedin" }).shown).toEqual([
      "tram",
    ]);
    expect(isFiltering({ ...PLAIN_VIEW, needsMe: true })).toBe(true);
  });

  it("knows whether posts of long ago can fit at all", () => {
    // What needs somebody is always loaded.
    expect(needsOlder({ ...PLAIN_VIEW, needsMe: true })).toBe(false);
    expect(needsOlder({ ...PLAIN_VIEW, needsMe: true, tag: "a" })).toBe(false);
    expect(needsOlder({ ...PLAIN_VIEW, tag: "a" })).toBe(true);
    expect(needsOlder({ ...PLAIN_VIEW, showsArchived: true })).toBe(true);
    expect(needsOlder(PLAIN_VIEW)).toBe(false);
  });

  it("counts for each column what needs somebody", () => {
    const { needed } = see();
    expect(needed).toEqual({
      IDEA: 0,
      DRAFT: 0,
      IN_REVIEW: 1,
      CHANGES_REQUESTED: 1,
      APPROVED: 2,
      OUT: 2,
    });
  });

  it("finds archived posts as well, and says so apart", () => {
    expect(found({ find: "holidays" })).toEqual({
      shown: [],
      archived: ["holiday"],
    });
  });

  it("isn't on for signs alone", () => {
    expect(isFiltering({ ...PLAIN_VIEW, find: " …? " })).toBe(false);
    expect(isFiltering({ ...PLAIN_VIEW, showsOlder: true })).toBe(false);
    expect(isFiltering({ ...PLAIN_VIEW, tag: "sewing" })).toBe(true);
    expect(found({ find: "?" }).shown.length).toBe(posts.length - 1);
  });

  it("takes well under a frame with 200 posts", () => {
    const ready = busyNewsroom().snapshot();
    const busy = roomOf(ready);
    const view = { ...PLAIN_VIEW, find: "umbr", showsOlder: true };
    boardOf(ready.posts, busy, SAMPLE_NOW, view);
    const start = performance.now();
    for (let turn = 0; turn < 10; turn++) {
      boardOf(ready.posts, busy, SAMPLE_NOW, view);
    }
    expect((performance.now() - start) / 10).toBeLessThan(16);
  });
});

describe("what can be chosen", () => {
  it("is every channel, everybody who writes, and each tag once", () => {
    const { channels, people, tags } = choicesOf(posts, room);
    expect(channels.map(({ id }) => id)).toContain("linkedin");
    expect(people.map(({ name }) => name)).toHaveLength(
      room.publication.members.length,
    );
    expect(tags.map(({ name }) => name)).toEqual(
      [...tags.map(({ name }) => name)].sort((a, b) => a.localeCompare(b)),
    );
    const twice = ["Repair", "repair ", "Tools"].map((tag, index) => ({
      ...posts[index],
      state: { ...posts[index].state, tags: [tag] },
    }));
    expect(choicesOf(twice, room).tags).toEqual([
      { id: "repair", name: "Repair" },
      { id: "tools", name: "Tools" },
    ]);
  });

  it("has people who have left, as long as a post of theirs is there", () => {
    const { members } = room.publication;
    const publication = {
      ...room.publication,
      members: members.filter(({ id }) => id !== "wren"),
      formerMembers: members.filter(({ id }) => id === "wren"),
    };
    const { people } = choicesOf(posts, { ...room, publication });
    expect(people.at(-1)?.id).toBe("wren");
    expect(choicesOf([], { ...room, publication }).people).toHaveLength(3);
  });
});

describe("what a card says", () => {
  const says = (id: string, now = SAMPLE_NOW, in_ = room) =>
    cardOf(post(id).state, in_, now).line;

  it("is nothing that its column says already", () => {
    for (const id of ["piano", "zip", "sewing", "hinge", "holiday"]) {
      expect(says(id), id).toBeNull();
    }
  });

  it("is what a person has to do, or whom it waits for", () => {
    expect(says("battery")).toEqual({
      text: "Needs your approval",
      urgent: true,
    });
    expect(says("kettle")).toEqual({ text: "Waits for Dario", urgent: false });
    expect(says("cafe")).toEqual({
      text: "Dario asked for a change",
      urgent: true,
    });
    expect(says("tram")?.text).toBe("Sign in to LinkedIn");
    expect(says("solder")?.text).toBe("Missed its slot");
    expect(says("letter41")?.text).toBe("Waits for a link");
  });

  it("knows what time it is", () => {
    const slot = Date.parse("2027-01-12T10:00:00.000Z");
    expect(says("sewing", slot + 1000)?.text).toBe("Goes out any moment");
    expect(says("zip", slot + 7 * DAY)?.text).toBe("Needs another slot");
  });

  it("doesn't pass an approved post without a slot off as one that goes out", () => {
    const lacks = (id: string, in_ = room) =>
      cardOf(post(id).state, in_, SAMPLE_NOW).lacksSlot;
    expect(lacks("bulb")).toBe(true);
    // Undo of a slot leaves a missed post without one.
    const { state } = post("solder");
    const undone = { ...state, missedAt: null, missedReason: null };
    expect(cardOf(undone, room, SAMPLE_NOW).lacksSlot).toBe(true);
    // It has a slot, or says already what is the matter, or isn't approved.
    for (const id of ["sewing", "solder", "chain", "hinge", "holiday"]) {
      expect(lacks(id), id).toBe(false);
    }
    const stricter = roomWith({ requiredApprovals: 2 }, "noor");
    expect(lacks("bulb", stricter)).toBe(false);
  });

  it("says that an approval doesn't count any more", () => {
    const stricter = roomWith({ requiredApprovals: 2 }, "noor");
    expect(says("bulb", SAMPLE_NOW, stricter)).toEqual({
      text: "Review it again",
      urgent: true,
    });
  });

  it("has the slot that was missed, or when it went out", () => {
    const time = (id: string) => {
      const { at } = cardOf(post(id).state, room, SAMPLE_NOW);
      return at === null ? null : iso(at);
    };
    expect(time("solder")).toBe("2027-01-08T16:00:00.000Z");
    expect(time("sewing")).toBe("2027-01-12T10:00:00.000Z");
    expect(time("holiday")).toBe("2026-12-22T12:00:00.000Z");
    expect(time("bulb")).toBeNull();
  });
});

describe("the date on a card", () => {
  it("has its year if it isn't about now", () => {
    const date = (at: string) => cardDate(Date.parse(at), SAMPLE_NOW, room);
    expect(date("2027-01-14T10:00:00Z")).toBe("Thu 14 Jan, 10:00");
    expect(date("2026-12-22T12:00:00Z")).toBe("Tue 22 Dec, 12:00");
    expect(date("2026-01-01T00:30:00Z")).toBe("Thu 1 Jan 2026, 00:30");
    expect(date("2027-01-12T16:00:00Z")).toBe("Today, 16:00");
  });
});

it("reads the sample as the newsroom hands it out", () => {
  const ready = sampleNewsroom().snapshot();
  const { count } = boardOf(ready.posts, room, SAMPLE_NOW, PLAIN_VIEW);
  expect(count).toBe(16);
});
