import { describe, expect, it } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { after, changes, type After } from "./after.js";
import {
  movesAlong,
  offSlot,
  placesLost,
  presetsLost,
  verdictsChanged,
} from "./consequences.js";
import { roomOf, type Room } from "./room.js";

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

describe("a change that isn't made yet", () => {
  it("is refused as the document would", () => {
    const end = after(
      ready,
      changes.setMemberRole({ id: "noor", role: "EDITOR" }),
    );
    expect(end).toEqual({
      ok: false,
      why: "A publication needs an admin. Make someone else an admin first.",
    });
  });

  it("changes nothing that is there", () => {
    const seen = JSON.stringify(state);
    after(ready, changes.setChannelEnabled({ id: "x", enabled: false }));
    expect(JSON.stringify(state)).toBe(seen);
  });
});

describe("a channel that is switched off", () => {
  const off = (id: string) =>
    roomAfter(after(ready, changes.setChannelEnabled({ id, enabled: false })));

  it("is missed by the posts that go there, the next one first", () => {
    const lines = placesLost(posts, before, off("x"), "x", SAMPLE_NOW);
    expect(titles(lines).at(0)).toBe("sewing");
    expect(lines[0].text).toBe("Goes out without X.");
    const times = lines.flatMap(({ at }) => at ?? []);
    expect(times).toEqual(times.toSorted((one, other) => one - other));
    // What has no time comes last.
    const firstNone = lines.findIndex(({ at }) => at === null);
    expect(lines.slice(firstNone).every(({ at }) => at === null)).toBe(true);
  });

  it("only would be missed by what isn't approved", () => {
    const lines = placesLost(posts, before, off("x"), "x", SAMPLE_NOW);
    const battery = lines.find(({ post }) => post.id === "battery");
    expect(battery?.text).toMatch(/^Would go out without .*X.*\.$/);
  });

  it("takes along what waits for its link", () => {
    const [sewing] = placesLost(posts, before, off("blog"), "blog", SAMPLE_NOW);
    expect(sewing.post.id).toBe("sewing");
    expect(sewing.text).toMatch(
      /^Nothing of it goes out: .* wait for the link from the blog\.$/,
    );
  });

  it("says nothing of what is out, or never went there", () => {
    const lines = placesLost(
      posts,
      before,
      off("mastodon"),
      "mastodon",
      SAMPLE_NOW,
    );
    for (const { post } of lines) {
      expect(["PUBLISHED", "ARCHIVED"]).not.toContain(post.state.status);
      expect(
        post.state.destinations.some(
          ({ channelId }) => channelId === "mastodon",
        ),
      ).toBe(true);
    }
  });

  it("says the same when it is removed", () => {
    const gone = roomAfter(after(ready, changes.removeChannel({ id: "x" })));
    const lines = placesLost(posts, before, gone, "x", SAMPLE_NOW);
    expect(lines).toEqual(placesLost(posts, before, off("x"), "x", SAMPLE_NOW));
  });

  it("is told where a person still has to do something there", () => {
    const doing = (id: string, status: string) =>
      posts.filter(({ state: { deliveries } }) =>
        deliveries.some((one) => one.channelId === id && one.status === status),
      );
    const without = (id: string) => {
      const gone = roomAfter(after(ready, changes.removeChannel({ id })));
      return placesLost(posts, before, gone, id, SAMPLE_NOW);
    };
    // A person has published the letter and is about to bring back its link.
    const [letter] = doing("substack", "NEEDS_ACTION");
    const told = without("substack").find(({ post }) => post === letter);
    expect(told?.text).toBe(
      "Nobody could bring back its link any more. X and Discord would wait for it in vain.",
    );
    // Switched off, it only gets nothing new. The link can still come.
    const kept = placesLost(
      posts,
      before,
      off("substack"),
      "substack",
      SAMPLE_NOW,
    );
    expect(kept.some(({ post }) => post === letter)).toBe(false);

    for (const { id } of state.channels) {
      for (const post of [...doing(id, "FAILED"), ...doing(id, "UNCLEAR")]) {
        const line = placesLost(posts, before, off(id), id, SAMPLE_NOW).find(
          (one) => one.post === post,
        );
        expect(line?.text).toMatch(/couldn’t be sent (there )?again/);
      }
    }
  });

  it("never says that nothing goes out of a post that is out somewhere", () => {
    const lines = state.channels.flatMap(({ id }) =>
      placesLost(posts, before, off(id), id, SAMPLE_NOW),
    );
    const onTheirWay = lines.filter(
      ({ post }) => post.state.status === "PUBLISHING",
    );
    expect(onTheirWay.length).toBeGreaterThan(0);
    for (const { text } of onTheirWay) expect(text).not.toMatch(/^Nothing/);
  });

  it("is told where a changed text still waits for its approval", () => {
    const [post] = posts.filter(({ state: { deliveries } }) =>
      deliveries.some(({ channelId }) => channelId === "x"),
    );
    const deliveries = post.state.deliveries.map((one) =>
      one.channelId === "x"
        ? { ...one, status: "NEEDS_APPROVAL" as const, approved: false }
        : one,
    );
    const status = "PUBLISHING" as const;
    const changed = { ...post, state: { ...post.state, status, deliveries } };
    expect(
      placesLost([changed], before, off("x"), "x", SAMPLE_NOW)[0]?.text,
    ).toBe("Its changed text couldn’t go out there, even once it is approved.");
  });

  it("says nothing of a teaser that waits in vain already", () => {
    const sewing = posts.find(({ id }) => id === "sewing")!;
    const delivery = {
      status: "SENT" as const,
      approved: true,
      url: null,
      error: null,
      attempts: 1,
      at: new Date(SAMPLE_NOW).toISOString(),
      contributors: [],
      reviews: [],
    };
    // The blog has it and gave no link. After a day, none is waited for.
    const sentAgo = (days: number) => {
      const at = new Date(SAMPLE_NOW - days * 86_400_000).toISOString();
      const deliveries = [
        { ...delivery, channelId: "blog", at },
        { ...delivery, channelId: "x", status: "WAITING" as const, at },
      ];
      const status = "PUBLISHING" as const;
      const now = { status, publishingStartedAt: at, deliveries };
      const post = { ...sewing, state: { ...sewing.state, ...now } };
      return placesLost([post], before, off("x"), "x", SAMPLE_NOW);
    };
    expect(sentAgo(0)).toHaveLength(1);
    expect(sentAgo(2)).toEqual([]);
  });

  it("changes nothing where it gets nothing already", () => {
    expect(
      placesLost(posts, before, off("linkedin"), "linkedin", SAMPLE_NOW),
    ).toEqual([]);
  });
});

describe("presets", () => {
  it("lose a channel that is removed, or go with their main place", () => {
    const without = (id: string) =>
      roomAfter(after(ready, changes.removeChannel({ id })));
    expect(presetsLost(before, without("substack"))).toEqual([
      { name: "Substack letter", disappears: true },
    ]);
    expect(presetsLost(before, without("mastodon"))).toEqual([
      { name: "Social only", disappears: false },
    ]);
  });
});

describe("other review rules", () => {
  const under = (requiredApprovals: number, allowSelfApproval = false) =>
    roomAfter(
      after(
        ready,
        changes.setReviewRules({ requiredApprovals, allowSelfApproval }),
      ),
    );

  it("take approvals away", () => {
    const lines = verdictsChanged(posts, before, under(2));
    const sewing = lines.find(({ post }) => post.id === "sewing");
    expect(sewing).toMatchObject({
      text: "Isn’t approved any more, and stays here unless it is approved again.",
      isWorse: true,
    });
  });

  it("say it where a post would go out that doesn't today", () => {
    const strict = under(2);
    const lines = verdictsChanged(posts, strict, before);
    const sewing = lines.find(({ post }) => post.id === "sewing");
    expect(sewing).toMatchObject({
      text: "Counts as approved, and goes out by itself.",
      isWorse: false,
    });
  });

  it("change nothing if they stay the same", () => {
    expect(verdictsChanged(posts, before, under(1))).toEqual([]);
  });

  it("hold when a reviewer leaves", () => {
    const end = after(
      ready,
      changes.setMemberRole({ id: "dario", role: "AUTHOR" }),
    );
    const lines = verdictsChanged(posts, before, roomAfter(end));
    expect(lines.length).toBeGreaterThan(0);
    for (const { text } of lines) expect(text).toMatch(/^[A-Z].*\.$/);
  });
});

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
