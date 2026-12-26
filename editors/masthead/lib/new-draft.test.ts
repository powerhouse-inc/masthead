import { describe, expect, it } from "vitest";
import { SAMPLE_NOW } from "../dev/sample.js";
import { roomFor, withChannel } from "../dev/testing.js";
import { freeSlots } from "./gaps.js";
import {
  openDraft,
  slotIn,
  wantedFrom,
  withPlaces,
  withPreset,
  type NewDraft,
} from "./new-draft.js";
import { nextSlotFor, slotTrouble, soonerSlot } from "./new-slot.js";
import { isNewDraft } from "./new-draft-kept.js";
import { placeIn } from "./place.js";
import { presetIn } from "./presets.js";
import type { Room } from "./room.js";

const { room, posts } = roomFor("noor");
const preset = (id: string) =>
  room.publication.presets.find((one) => one.id === id)!;
const open = (
  hash: string,
  more: Partial<Parameters<typeof openDraft>[0]> = {},
) => openDraft({ place: placeIn(hash), kept: null, last: null, room, ...more });
const free = freeSlots(posts, room, SAMPLE_NOW, 40);
const ids = (draft: NewDraft) => draft.places.map(({ channelId }) => channelId);

const SUNDAY = "#/new/2027-01-17T10%3A00%3A00.000Z/7-10%3A00";
const LETTER = "#/new/2027-02-01T18%3A00%3A00.000Z/1-18%3A00";

describe("a new post starts", () => {
  it("with the first preset, for somebody who has made none", () => {
    const { draft } = open("#/new");
    expect(presetIn(draft.places, room)?.id).toBe("blog-post");
    expect(draft.places).toEqual(preset("blog-post").destinations);
    expect(draft.when).toEqual({ kind: "next" });
  });

  it("with what this person did last time", () => {
    const last = { presetId: "short", places: [], isLater: true };
    const { draft } = open("#/new", { last });
    expect(draft.places).toEqual(preset("short").destinations);
    expect(draft.when).toEqual({ kind: "later" });

    const places = [{ channelId: "x", role: "POST" as const, delayMinutes: 0 }];
    const own = open("#/new", {
      last: { presetId: null, places, isLater: false },
    }).draft;
    expect(own.places).toEqual(places);
    expect(own.own).toEqual(places);
  });

  it("with the preset as it is by now, not as it was", () => {
    const places = [{ channelId: "x", role: "POST" as const, delayMinutes: 0 }];
    const last = { presetId: "letter", places, isLater: false };
    expect(open("#/new", { last }).draft.places).toEqual(
      preset("letter").destinations,
    );
  });

  it("with something that works, if last time's doesn't any more", () => {
    const off = withChannel(room, "substack", { enabled: false });
    const last = { presetId: "letter", places: [], isLater: false };
    const { draft } = open("#/new", { last, room: off });
    expect(presetIn(draft.places, room)?.id).toBe("blog-post");
  });

  it("with the blog alone where there are no presets", () => {
    const bare: Room = {
      ...room,
      publication: { ...room.publication, presets: [] },
    };
    expect(ids(open("#/new", { room: bare }).draft)).toEqual(["blog"]);
    const none: Room = {
      ...bare,
      publication: { ...bare.publication, channels: [] },
    };
    expect(open("#/new", { room: none }).draft.places).toEqual([]);
  });
});

describe("a slot that came with the screen", () => {
  it("is taken over, and its preset says where the post goes", () => {
    const { draft, notes } = open(SUNDAY);
    expect(draft.when).toEqual({
      kind: "at",
      at: Date.parse("2027-01-17T10:00:00Z"),
      slotId: "7-10:00",
    });
    expect(draft.places).toEqual(preset("short").destinations);
    expect(notes).toEqual([]);
  });

  it("comes before what this person did last time", () => {
    const last = { presetId: "blog-only", places: [], isLater: true };
    const { draft } = open(SUNDAY, { last });
    expect(presetIn(draft.places, room)?.id).toBe("short");
  });

  it("says so if its preset can't be used", () => {
    const off = withChannel(room, "substack", {
      connectionState: "DISCONNECTED",
    });
    const { draft, notes } = open(LETTER, { room: off });
    expect(presetIn(draft.places, room)?.id).toBe("blog-post");
    expect(notes).toEqual([
      "This slot is for “Substack letter”, and that can’t be used now: Substack isn’t connected.",
    ]);
  });

  it("is left out if the address makes no sense", () => {
    expect(open("#/new/soon").draft.when).toEqual({ kind: "next" });
  });
});

describe("what was begun", () => {
  const begun = withPlaces(
    { ...open("#/new").draft, title: "A toaster", brief: "Springs." },
    [{ channelId: "bluesky", role: "POST", delayMinutes: 0 }],
    room,
  );

  it("is there again, as it was", () => {
    expect(open("#/new", { kept: begun })).toEqual({
      draft: begun,
      notes: [],
      isBack: true,
    });
    // Also after JSON, which is how it is kept.
    const read: unknown = JSON.parse(JSON.stringify(begun));
    expect(isNewDraft(read)).toBe(true);
    expect(read).toEqual(begun);
  });

  it("keeps its words when another slot is opened", () => {
    const { draft } = open(SUNDAY, { kept: begun });
    expect(draft).toMatchObject({ title: "A toaster", brief: "Springs." });
    expect(presetIn(draft.places, room)?.id).toBe("short");
    expect(draft.when.kind).toBe("at");
    // What was put together by hand can still be chosen.
    expect(draft.own).toEqual(begun.places);
    // The slot is part of it from then on.
    expect(open(SUNDAY, { kept: { ...draft, title: "B" } }).draft.title).toBe(
      "B",
    );
  });

  it("loses only the places that are gone", () => {
    const channels = room.publication.channels.filter(
      ({ id }) => id !== "bluesky",
    );
    const less: Room = {
      ...room,
      publication: { ...room.publication, channels },
      channel: (id) => channels.find((one) => one.id === id),
      moduleOf: (id) => (id === "bluesky" ? undefined : room.moduleOf(id)),
    };
    const { draft, notes } = open("#/new", { kept: begun, room: less });
    expect(draft.places).toEqual([]);
    expect(draft.title).toBe("A toaster");
    expect(notes).toEqual(["One of its places is gone."]);
  });

  it("isn't mistaken for something else that is kept", () => {
    for (const other of [null, 3, {}, { places: "x" }, { ...begun, when: 1 }]) {
      expect(isNewDraft(other)).toBe(false);
    }
  });
});

describe("choosing", () => {
  const start = open("#/new").draft;
  it("remembers a combination of one's own while a preset is tried", () => {
    const own = withPlaces(start, start.places.slice(0, 2), room);
    expect(own.own).toEqual(start.places.slice(0, 2));
    const back = withPreset(own, preset("short"), room);
    expect(back.places).toEqual(preset("short").destinations);
    expect(back.own).toEqual(own.places);
  });
  it("knows a preset that somebody has put together again", () => {
    const own = withPlaces(start, start.places.slice(0, 2), room);
    const again = withPlaces(own, start.places, room);
    expect(presetIn(again.places, room)?.id).toBe("blog-post");
    expect(again.own).toEqual(own.own);
  });
});

describe("the slot it is offered", () => {
  const next = (id: string, some = free, now = SAMPLE_NOW) =>
    nextSlotFor(preset(id).destinations, some, room, now);
  it("is the next one that is meant for such a post", () => {
    expect(next("short")?.slot.id).toBe("7-10:00");
    expect(next("blog-post")?.slot.id).toBe("2-10:00");
    // It has the same main place.
    expect(next("blog-only")?.slot.id).toBe("2-10:00");
    expect(next("letter")?.slot.id).toBe("1-18:00");
  });
  it("is the next one of all if none is meant for it", () => {
    const short = free.filter(({ slot }) => slot.presetId === "short");
    expect(next("letter", short)).toBe(short[0]);
    expect(next("letter", [])).toBeNull();
    // One that is meant for nothing in particular comes before.
    const [first, second] = short;
    const open = { ...second, slot: { ...second.slot, presetId: null } };
    expect(next("letter", [first, open])).toBe(open);
  });
  it("leaves an hour to write it and to have it read", () => {
    const soon = free[0].at - 50 * 60_000;
    expect(next("short", free, soon)).not.toBe(free[0]);
    expect(next("short", free.slice(0, 1), soon)).toBeNull();
  });
});

describe("a slot that comes before the one that is offered", () => {
  const sooner = (id: string, now = SAMPLE_NOW) =>
    soonerSlot(preset(id).destinations, free, room, now);
  it("is told, with what it is meant for", () => {
    expect(sooner("blog-post")).toEqual({
      at: Date.parse("2027-01-17T10:00:00Z"),
      slot: free[0].slot,
      isFor: "Social only",
    });
  });
  it("isn't there if the next one of all is offered", () => {
    expect(sooner("short")).toBeNull();
    expect(soonerSlot([], [], room, SAMPLE_NOW)).toBeNull();
  });
  it("leaves the same hour to write it", () => {
    const late = free[0].at - 50 * 60_000;
    expect(sooner("blog-post", late)?.at).toBe(free[1].at);
  });
});

describe("a slot that can't be had any more", () => {
  const at = Date.parse("2027-01-17T10:00:00Z");
  const sunday = { kind: "at", at, slotId: "7-10:00" } as const;
  it("is told while one is still choosing", () => {
    expect(slotTrouble(sunday, posts, room, SAMPLE_NOW)).toBeNull();
    expect(slotTrouble(sunday, posts, room, at)).toEqual({
      stops: true,
      text: "This time has passed. Choose a later one.",
    });
    const moved = { ...sunday, slotId: "gone" };
    expect(slotTrouble(moved, posts, room, SAMPLE_NOW)).toEqual({
      stops: true,
      text: "This slot isn’t there any more. Choose another one.",
    });
    const sewing = posts.find(({ id }) => id === "sewing")!;
    const taken = [
      {
        ...sewing,
        state: {
          ...sewing.state,
          schedule: { slotAt: new Date(at).toISOString(), slotId: "7-10:00" },
        },
      },
    ];
    const trouble = slotTrouble(sunday, taken, room, SAMPLE_NOW);
    expect(trouble?.stops).toBe(false);
    expect(trouble?.text).toMatch(/^“The sewing machine.*” has this slot now/);
  });
  it("is nothing to worry about for a time of its own", () => {
    const own = { kind: "at", at, slotId: null } as const;
    expect(slotTrouble(own, posts, room, SAMPLE_NOW)).toBeNull();
    expect(slotTrouble({ kind: "next" }, posts, room, at)).toBeNull();
  });
});

describe("what is made of it", () => {
  const draft = { ...open(SUNDAY).draft, title: "  A toaster ", brief: " Hm " };
  it("is a draft with the slot, for those who may choose one", () => {
    expect(wantedFrom(draft, free, room, SAMPLE_NOW)).toEqual({
      title: "A toaster",
      brief: "Hm",
      status: "DRAFT",
      destinations: preset("short").destinations,
      slot: slotIn(placeIn(SUNDAY)),
    });
    const next = { ...draft, when: { kind: "next" as const } };
    expect(wantedFrom(next, free, room, SAMPLE_NOW).slot?.slotId).toBe(
      "7-10:00",
    );
    const later = { ...draft, when: { kind: "later" as const } };
    expect(wantedFrom(later, free, room, SAMPLE_NOW).slot).toBeNull();
  });
  it("has no slot for an author", () => {
    const mika = roomFor("mika").room;
    expect(wantedFrom(draft, free, mika, SAMPLE_NOW).slot).toBeNull();
  });
});
