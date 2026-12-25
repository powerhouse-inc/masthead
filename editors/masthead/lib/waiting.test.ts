import { describe, expect, it } from "vitest";
import type { ReviewRules } from "../../../document-models/post/approval.js";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { roomFor, roomWith } from "../dev/testing.js";
import { asDoc } from "./memory-posts.js";
import {
  awaitsPlace,
  awaitsReviewBy,
  noWay,
  waitOf,
  waitsFor,
  wayOut,
} from "./waiting.js";

const { room, post } = roomFor("noor");
const AT = "2027-01-11T09:00:00.000Z";
type Step = Parameters<typeof buildPost>[1];
const inReview = (author: string, ...more: Step[]) =>
  asDoc(
    buildPost(
      {
        id: "p",
        title: "A post",
        author,
        at: AT,
        body: "Some words.",
        destinations: [goesTo.main("blog")],
      },
      steps.submitted(author, AT),
      ...more,
    ),
  ).state;
const alsoBy = (id: string) => steps.edited(id, AT, { body: `By ${id}.` });

/** Mika is at the desk, an author, so nothing waits for them. */
const four = (requiredApprovals = 1, reviewers = "noor dario kim lou") =>
  roomWith({ requiredApprovals, reviewers: reviewers.split(" ") }, "mika");
const rulesFor = (requiredApprovals: number): ReviewRules =>
  four(requiredApprovals).rules;

describe("who still has to read a post", () => {
  it("is everybody who may review and didn't write it", () => {
    const state = inReview("mika");
    expect(awaitsReviewBy(state, "noor", room.rules)).toBe(true);
    expect(awaitsReviewBy(state, "dario", room.rules)).toBe(true);
    expect(awaitsReviewBy(state, "mika", room.rules)).toBe(false);
    expect(awaitsReviewBy(state, "wren", room.rules)).toBe(false);
  });

  it("is not whoever wrote it, unless the publication allows that", () => {
    const state = inReview("noor");
    expect(awaitsReviewBy(state, "noor", room.rules)).toBe(false);
    const rules = { ...room.rules, allowSelfApproval: true };
    expect(awaitsReviewBy(state, "noor", rules)).toBe(true);
  });

  it("is both writers, each for the other's words", () => {
    const state = inReview(
      "noor",
      steps.edited("dario", AT, { body: "Some better words." }),
    );
    expect(awaitsReviewBy(state, "noor", room.rules)).toBe(true);
    expect(awaitsReviewBy(state, "dario", room.rules)).toBe(true);
  });

  it("is not whoever has approved it, while others are still missing", () => {
    const rules = { ...room.rules, requiredApprovals: 2 };
    const state = inReview("mika", steps.approved("noor", AT, rules));
    expect(state.status).toBe("IN_REVIEW");
    expect(awaitsReviewBy(state, "noor", rules)).toBe(false);
    expect(awaitsReviewBy(state, "dario", rules)).toBe(true);
  });

  it("is every reviewer once nothing is missing, to confirm it", () => {
    // Approved, taken back and asked for again without a change.
    const state = inReview(
      "noor",
      steps.approved("dario", AT, room.rules),
      steps.withdrawn("noor", AT),
      steps.submitted("noor", AT),
    );
    expect(state.status).toBe("IN_REVIEW");
    expect(awaitsReviewBy(state, "dario", room.rules)).toBe(true);
    expect(awaitsReviewBy(state, "noor", room.rules)).toBe(true);
    expect(awaitsReviewBy(state, "mika", room.rules)).toBe(false);
  });

  it("is only whoever asked for changes, once nothing else is missing", () => {
    const state = inReview(
      "mika",
      steps.sentBack("dario", AT, room.rules, "Shorter."),
      steps.submitted("mika", AT),
    );
    expect(awaitsReviewBy(state, "dario", room.rules)).toBe(true);
    const covered = inReview(
      "mika",
      steps.approved("noor", AT, { ...room.rules, requiredApprovals: 2 }),
      steps.sentBack("dario", AT, room.rules, "Shorter."),
      steps.submitted("mika", AT),
    );
    expect(awaitsReviewBy(covered, "dario", room.rules)).toBe(true);
    expect(awaitsReviewBy(covered, "noor", room.rules)).toBe(false);
  });

  it("is only the one whose approval is missing after a change", () => {
    const { state } = post("kettle");
    expect(awaitsReviewBy(state, "noor", room.rules)).toBe(false);
    expect(awaitsReviewBy(state, "dario", room.rules)).toBe(true);
  });
});

describe("whom a post waits for", () => {
  const sentBack = (by: string) => [
    steps.sentBack(by, AT, room.rules, "Shorter."),
    steps.submitted("mika", AT),
  ];

  it("is anybody who may review, if one approval is enough", () => {
    expect(waitsFor(inReview("mika"), four())).toBe("Noor, Dario, Kim or Lou");
  });

  it("is a number of them, if more are needed", () => {
    const state = inReview("mika");
    expect(waitsFor(state, four(2))).toBe("two of Noor, Dario, Kim and Lou");
    expect(waitsFor(state, four(4))).toBe("Noor, Dario, Kim and Lou");
  });

  it("is at least a number of them, if not any so many will do", () => {
    // Two have approved Mika's words, and the other two have approved Wren's.
    const state = {
      ...inReview("mika"),
      contributors: [
        { id: "mika", approvedBy: ["noor", "dario"] },
        { id: "wren", approvedBy: ["kim", "lou"] },
      ],
    };
    expect(waitsFor(state, four(3))).toBe(
      "at least two of Noor, Dario, Kim and Lou",
    );
  });

  it("is a number of many", () => {
    const many = Array.from({ length: 15 }, (_, index) => `p${index}`);
    const state = inReview("noor", alsoBy("p0"));
    const rules = { ...four(2).rules, reviewers: many };
    expect(waitOf(state, rules)).toMatchObject({
      ways: [{ count: 2, from: many.slice(1) }],
    });
  });

  it("counts the approvals that it has already", () => {
    const state = inReview("mika", steps.approved("noor", AT, rulesFor(3)));
    expect(waitsFor(state, four(3))).toBe("two of Dario, Kim and Lou");
  });

  it("is both writers, if nobody else may review", () => {
    const state = inReview("noor", alsoBy("dario"));
    expect(waitsFor(state, four(1, "noor dario"))).toBe("Noor and Dario");
  });

  it("is somebody who wrote nothing, or both writers", () => {
    const state = inReview("noor", alsoBy("dario"));
    expect(waitsFor(state, four(1, "noor dario kim"))).toBe(
      "Kim, or Noor and Dario",
    );
    expect(waitsFor(state, four())).toBe("Kim, Lou, or Noor and Dario");
    const three = inReview("noor", alsoBy("dario"), alsoBy("lou"));
    expect(waitsFor(three, four())).toBe("Kim, or two of Noor, Dario and Lou");
  });

  it("is a number of them, where all the ways would take too long", () => {
    const state = inReview("noor", alsoBy("dario"));
    // Kim and Lou would do, but so would either of them with Noor and Dario.
    expect(waitsFor(state, four(2))).toBe(
      "two or three of Noor, Dario, Kim and Lou",
    );
  });

  it("is always whoever asked for changes, and others for what is missing", () => {
    const state = inReview("mika", ...sentBack("dario"));
    expect(waitsFor(state, four())).toBe("Dario");
    expect(waitsFor(state, four(2, "noor dario"))).toBe("Noor and Dario");
    expect(waitsFor(state, four(2))).toBe("Dario, and for Noor, Kim or Lou");
    expect(waitsFor(state, four(3))).toBe(
      "Dario, and for two of Noor, Kim and Lou",
    );
  });

  it("is both, if one asked for changes to words they also wrote", () => {
    const state = inReview(
      "noor",
      steps.sentBack("noor", AT, room.rules, "No, wait."),
      steps.submitted("noor", AT),
    );
    // Dario first, and then Noor can take the request back.
    expect(awaitsReviewBy(state, "noor", four().rules)).toBe(false);
    expect(waitsFor(state, four(1, "noor dario"))).toBe("Noor and Dario");
  });

  it("is any of them, to confirm what is approved already", () => {
    const state = inReview(
      "noor",
      steps.approved("dario", AT, room.rules),
      steps.withdrawn("noor", AT),
      steps.submitted("noor", AT),
    );
    expect(waitsFor(state, four())).toBe("Noor, Dario, Kim or Lou");
    expect(waitsFor(state, four(1, "noor dario"))).toBe("Noor or Dario");
  });

  it("is nobody, if all of them together aren't enough", () => {
    const state = inReview("mika");
    expect(waitsFor(state, four(5))).toBeNull();
    expect(waitsFor(inReview("noor"), four(1, "noor"))).toBeNull();
    expect(waitOf(state, four(5).rules)).toEqual({ lacking: 1 });
  });
});

describe("what an admin can do about a post that nobody can approve", () => {
  const ways = (author: string, required: number, reviewers: string) =>
    wayOut(inReview(author), four(required, reviewers).rules);

  it("is to add as many editors as are missing", () => {
    expect(ways("mika", 4, "noor dario")).toContain("add two more editors");
  });

  it("is to ask for as many approvals as there are people for", () => {
    expect(ways("mika", 3, "noor dario")).toEqual([
      "add one more editor",
      "ask for two approvals only",
    ]);
  });

  it("is to allow self-approval, where fewer approvals wouldn't help", () => {
    expect(ways("noor", 1, "noor")).toEqual([
      "add one more editor",
      "let people approve their own words",
    ]);
  });
});

describe("the sentence about a post that nobody can approve", () => {
  const says = (author: string, required: number, reviewers: string) =>
    noWay(inReview(author), four(required, reviewers));

  it("says what is missing, and who can do what about it", () => {
    expect(says("mika", 3, "noor dario")).toBe(
      "Even if everybody who may approve it does, one approval is missing. An admin can add one more editor or ask for two approvals only.",
    );
    expect(says("noor", 1, "noor")).toBe(
      "There is nobody left who can approve it, and one approval is missing. An admin can add one more editor or let people approve their own words.",
    );
    expect(says("mika", 1, "noor")).toBeNull();
  });

  it("speaks to an admin as to an admin", () => {
    const { rules, ...from } = roomFor("noor").room;
    const alone = { ...from, rules: { ...rules, reviewers: ["noor"] } };
    expect(noWay(inReview("noor"), alone)).toContain("You can add one more");
  });
});

describe("whom a changed place waits for", () => {
  const changed = (...more: Step[]) =>
    inReview(
      "mika",
      steps.approved("noor", AT, room.rules),
      steps.slot(AT, "noor", AT),
      steps.started(AT, room.rules, room.moduleOf),
      steps.delivered("blog", "FAILED", AT, { error: "Too long." }),
      steps.changedPlace("dario", AT, "blog", "Shorter words."),
      ...more,
    );

  it("goes by the same rules as a post", () => {
    const state = changed();
    expect(waitsFor(state, four(), "blog")).toBe("Noor, Kim or Lou");
    expect(awaitsPlace(state, "blog", "noor", room.rules)).toBe(true);
    expect(awaitsPlace(state, "blog", "mika", room.rules)).toBe(false);
    expect(waitsFor(state, four(1, "dario"), "blog")).toBeNull();
  });

  it("waits for whoever still asks for changes", () => {
    const state = changed(
      steps.sentBackPlace("noor", AT, room.rules, "blog", "No."),
      steps.changedPlace("dario", AT, "blog", "Shorter words."),
    );
    expect(waitsFor(state, four(), "blog")).toBe("Noor");
    const after = rulesFor(2);
    expect(awaitsPlace(state, "blog", "noor", after)).toBe(true);
    expect(awaitsPlace(state, "blog", "kim", after)).toBe(true);
  });
});
