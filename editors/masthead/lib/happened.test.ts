import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { roomFor, withChannel } from "../dev/testing.js";
import { askedFor, happenedTo, missedBecause } from "./happened.js";

const { room } = roomFor("dario");
const at = (clock: string) => `2027-01-11T${clock}:00.000Z`;
type Steps = Parameters<typeof buildPost>[1][];
const post = (...more: Steps) =>
  buildPost(
    {
      id: "p",
      title: "A post",
      slug: "a-post",
      author: "mika",
      at: at("08:00"),
      body: "Some words.",
      destinations: [goesTo.main("blog")],
    },
    steps.slot(at("12:00"), "noor", at("08:01")),
    ...more,
  ).document.state.global;
const submitted = steps.submitted("mika", at("09:00"));
const approved = (clock: string) =>
  steps.approved("noor", at(clock), room.rules);
const sentBack = steps.sentBack("noor", at("10:00"), room.rules, "Shorter.");

describe("why a post missed its slot", () => {
  const missed = steps.missed(at("12:00"));

  it("tells what it lacked at that time", () => {
    expect(missedBecause(post(missed), room)).toBe(
      "It wasn’t ready in time, so it did not go out.",
    );
    expect(missedBecause(post(submitted, missed), room)).toBe(
      "Nobody approved it in time, so it did not go out.",
    );
    expect(missedBecause(post(submitted, sentBack, missed), room)).toBe(
      "The change that was asked for didn’t come in time, so it did not go out.",
    );
  });

  it("doesn't blame what happened only after the slot", () => {
    const nobody = "Nobody approved it in time, so it did not go out.";
    const later = steps.sentBack("noor", at("13:00"), room.rules, "Shorter.");
    expect(missedBecause(post(submitted, missed, later), room)).toBe(nobody);
    const again = steps.submitted("mika", at("11:00"));
    expect(
      missedBecause(post(submitted, sentBack, again, missed, later), room),
    ).toBe(nobody);
    expect(missedBecause(post(submitted, sentBack, missed, again), room)).toBe(
      nobody,
    );
    // It was in review at its slot, and nothing says when it was taken back.
    const taken = steps.withdrawn("mika", at("13:00"));
    expect(missedBecause(post(submitted, missed, taken), room)).toBe(
      "It wasn’t ready in time, so it did not go out.",
    );
  });

  it("knows it before the server has said so", () => {
    expect(missedBecause(post(submitted, approved("12:30")), room)).toBe(
      "It was approved after its slot, so it did not go out.",
    );
  });

  it("names what the document refused, not the review rules", () => {
    const refused = (change: Steps[number]) =>
      missedBecause(post(submitted, change, approved("10:00"), missed), room);
    const places = (text: string) =>
      steps.placed("mika", at("09:30"), [
        goesTo.main("blog"),
        goesTo.alone("discord", text),
      ]);
    expect(refused(places("Look: {link}"))).toBe(
      "It couldn’t go out as it was, because of the text for Discord. There is no link to put in place of {link}. Take {link} out of the text. Without a change it will miss its next slot, too.",
    );
    expect(refused(steps.edited("mika", at("09:30"), { title: "" }))).toBe(
      "It couldn’t go out as it was. A post with a main place needs a title. Without a change it will miss its next slot, too.",
    );
    // Nothing says any more what it was.
    const fixed = post(
      submitted,
      places("Look: {link}"),
      approved("10:00"),
      missed,
      steps.placed("mika", at("13:00"), [goesTo.main("blog")]),
    );
    expect(fixed.status).toBe("APPROVED");
    expect(missedBecause(fixed, room)).toBe(
      "Something about it didn’t pass the checks at its slot, so it did not go out.",
    );
  });

  it("tells a late approval from one that didn't count", () => {
    expect(
      missedBecause(post(submitted, missed, approved("12:30")), room),
    ).toBe("It was approved after its slot, so it did not go out.");
    const stricter = {
      ...room,
      rules: { ...room.rules, requiredApprovals: 2 },
    };
    const inTime = post(submitted, approved("10:00"), missed);
    expect(missedBecause(inTime, stricter)).toBe(
      "Its approval didn’t satisfy the review rules at its slot, so it did not go out.",
    );
  });

  it("tells when it was the server", () => {
    const state = post(submitted, approved("10:00"), missed);
    expect(missedBecause({ ...state, missedReason: "TOO_LATE" }, room)).toBe(
      "The server didn’t get to it within two hours of its slot, so it did not go out.",
    );
  });
});

describe("what somebody else did meanwhile", () => {
  it("says who did what", () => {
    expect(happenedTo(post(submitted, approved("10:00")), room)).toBe(
      "Noor has approved it meanwhile.",
    );
    expect(happenedTo(post(submitted, sentBack), room)).toBe(
      "Noor has sent it back meanwhile.",
    );
    expect(
      happenedTo(post(submitted, steps.withdrawn("mika", at("10:00"))), room),
    ).toBe("It was taken back meanwhile, to go on writing.");
    expect(
      happenedTo(post(submitted, steps.archived("noor", at("10:00"))), room),
    ).toBe("It was put away meanwhile.");
    expect(happenedTo(post(submitted), room)).toBe(
      "It doesn’t need your answer any more.",
    );
  });
});

describe("why it is somebody's turn", () => {
  const now = Date.parse(at("11:00"));
  const says = (...more: Steps) => askedFor(post(...more), room, now);
  const again: Steps = [
    submitted,
    approved("09:30"),
    steps.withdrawn("mika", at("09:40")),
    submitted,
  ];

  it("says who asks, and until when", () => {
    expect(says(submitted)).toBe(
      "Mika asks you to read it. It goes out today at 12:00 if it is approved by then.",
    );
    expect(says(...again)).toBe(
      "All of it was approved before and hasn’t changed. Somebody has to confirm it. It goes out today at 12:00 if it is approved by then.",
    );
  });

  it("promises a time only for what can go out", () => {
    const off = withChannel(room, "blog", { enabled: false });
    const x = withChannel(room, "x", { enabled: false });
    const state = post(submitted);
    expect(askedFor(state, off, now)).toBe(
      "Mika asks you to read it. Its slot is today at 12:00, but nothing of it goes out as things are. Blog gets nothing until it is switched on.",
    );
    const both = post(
      steps.placed("mika", at("08:30"), [
        goesTo.main("blog"),
        goesTo.teaser("x", 30, "Read it: {link}"),
      ]),
      submitted,
    );
    expect(askedFor(both, x, now)).toBe(
      "Mika asks you to read it. It goes out today at 12:00 if it is approved by then. X gets nothing until it is switched on.",
    );
    // The teaser waits for a link that the blog won't give.
    expect(askedFor(both, off, now)).toMatch(
      /nothing of it goes out as things are\. Blog gets nothing .* X waits for the link/,
    );
  });

  it("says it without a slot, too", () => {
    const off = withChannel(room, "blog", { enabled: false });
    const free = { ...post(submitted), schedule: null };
    expect(askedFor(free, room, now)).toMatch(
      /It goes out once it has a slot\.$/,
    );
    expect(askedFor(free, off, now)).toMatch(
      /It has no slot yet, and nothing of it would go out as things are\. Blog gets nothing until it is switched on\.$/,
    );
  });

  it("says what is missing from the text", () => {
    // Somebody has changed it while it was in review.
    const state = { ...post(submitted), title: "" };
    expect(askedFor(state, room, now)).toBe(
      "Mika asks you to read it. Its slot is today at 12:00. Nothing of it goes out like this. A post with a main place needs a title.",
    );
  });

  it("is over once somebody has approved it", () => {
    expect(says(...again, approved("10:00"))).toBeNull();
    expect(says(submitted, sentBack)).toBeNull();
  });

  it("doesn't make somebody ask themselves", () => {
    const rules = { ...room.rules, allowSelfApproval: true };
    const own = post(
      steps.edited("dario", at("08:30"), { body: "Mine." }),
      submitted,
    );
    const state = { ...own, contributors: own.contributors.slice(1) };
    expect(askedFor(state, { ...room, rules }, now)).toContain(
      "You wrote it, and here you may approve your own words.",
    );
  });
});
