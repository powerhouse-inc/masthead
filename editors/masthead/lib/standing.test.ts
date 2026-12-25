import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { SAMPLE_NOW, sampleModuleOf, sampleNewsroom } from "../dev/sample.js";
import { roomFor, withChannel } from "../dev/testing.js";
import { asDoc } from "./memory-posts.js";
import { roomOf, type Room } from "./room.js";
import {
  approversOf,
  awaitsReviewBy,
  goesOut,
  isApproved,
  look,
  standing,
  stuckPlaces,
  titleOf,
  whyStuck,
} from "./standing.js";

const { room, post } = roomFor("noor");
const AT = "2027-01-11T09:00:00.000Z";
const inReview = (author: string, ...more: Parameters<typeof buildPost>[1][]) =>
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
  );

describe("who still has to read a post", () => {
  it("is everybody who may review and didn't write it", () => {
    const { state } = inReview("mika");
    expect(awaitsReviewBy(state, "noor", room.rules)).toBe(true);
    expect(awaitsReviewBy(state, "dario", room.rules)).toBe(true);
    expect(awaitsReviewBy(state, "mika", room.rules)).toBe(false);
    expect(awaitsReviewBy(state, "wren", room.rules)).toBe(false);
  });

  it("is not whoever wrote it, unless the publication allows that", () => {
    const { state } = inReview("noor");
    expect(awaitsReviewBy(state, "noor", room.rules)).toBe(false);
    const rules = { ...room.rules, allowSelfApproval: true };
    expect(awaitsReviewBy(state, "noor", rules)).toBe(true);
  });

  it("is both writers, each for the other's words", () => {
    const { state } = inReview(
      "noor",
      steps.edited("dario", AT, { body: "Some better words." }),
    );
    expect(awaitsReviewBy(state, "noor", room.rules)).toBe(true);
    expect(awaitsReviewBy(state, "dario", room.rules)).toBe(true);
  });

  it("is not whoever has approved it, while others are still missing", () => {
    const rules = { ...room.rules, requiredApprovals: 2 };
    const { state } = inReview("mika", steps.approved("noor", AT, rules));
    expect(state.status).toBe("IN_REVIEW");
    expect(awaitsReviewBy(state, "noor", rules)).toBe(false);
    expect(awaitsReviewBy(state, "dario", rules)).toBe(true);
  });

  it("is every reviewer once nothing is missing, to confirm it", () => {
    // Approved, taken back and asked for again without a change.
    const { state } = inReview(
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
    const { state } = inReview(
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
    ).state;
    expect(awaitsReviewBy(covered, "dario", room.rules)).toBe(true);
    expect(awaitsReviewBy(covered, "noor", room.rules)).toBe(false);
  });

  it("is only the one whose approval is missing after a change", () => {
    const { state } = post("kettle");
    expect(awaitsReviewBy(state, "noor", room.rules)).toBe(false);
    expect(awaitsReviewBy(state, "dario", room.rules)).toBe(true);
  });
});

describe("whether a post goes out by itself", () => {
  it("needs the rules of today, not those of its review", () => {
    const { state } = post("tram");
    expect(isApproved(state, room.rules)).toBe(true);
    const stricter = { ...room.rules, requiredApprovals: 2 };
    expect(isApproved(state, stricter)).toBe(false);
    const withoutDario = { ...room.rules, reviewers: ["noor"] };
    expect(isApproved(state, withoutDario)).toBe(false);
  });

  it("needs every place to be able to get it", () => {
    const { state } = post("tram");
    expect(isApproved(state, room.rules)).toBe(true);
    expect(stuckPlaces(state, room)).toEqual(["linkedin"]);
    expect(goesOut(state, room)).toBe(false);
    const signedIn = withChannel(room, "linkedin", {
      connectionState: "CONNECTED",
    });
    expect(goesOut(state, signedIn)).toBe(true);
    const switchedOff = withChannel(signedIn, "x", { enabled: false });
    expect(stuckPlaces(state, switchedOff)).toEqual(["x"]);
  });

  it("asks only for the places that are still to come", () => {
    const off = withChannel(room, "x", { enabled: false });
    // X has it, Bluesky is unclear, and nothing else is waiting.
    expect(stuckPlaces(post("glue").state, off)).toEqual([]);
    expect(stuckPlaces(post("letter41").state, off)).toEqual(["x"]);
    expect(stuckPlaces(post("hinge").state, off)).toEqual([]);
  });

  it("says what a place that is stuck needs", () => {
    expect(whyStuck("linkedin", room)).toBe(
      "LinkedIn gets nothing until somebody signs in there again.",
    );
    const off = withChannel(room, "x", { enabled: false });
    expect(whyStuck("x", off)).toBe("X gets nothing until it is switched on.");
    expect(whyStuck("gone", room)).toBe("One of its places is gone.");
    expect(whyStuck("blog", room)).toBeNull();
  });

  it("names who approved it", () => {
    expect(approversOf(post("sewing").state)).toEqual(["dario"]);
  });
});

describe("where a post stands, in a few words", () => {
  const says = (id: string, as = roomFor("noor")) => {
    const { text, urgent } = standing(as.post(id).state, as.room);
    return `${text}${urgent ? "!" : ""}`;
  };

  it("says what holds it up", () => {
    expect(says("sewing")).toBe("Approved");
    expect(says("battery")).toBe("Needs your approval!");
    expect(says("kettle")).toBe("Waits for Dario");
    expect(says("cafe")).toBe("Changes asked for!");
    expect(says("tram")).toBe("Sign in to LinkedIn!");
    expect(says("letter41")).toBe("Waits for a link!");
    expect(says("glue")).toBe("Check a channel!");
    expect(says("solder")).toBe("Missed its slot!");
    expect(says("zip")).toBe("Draft");
    expect(says("piano")).toBe("Idea");
    expect(says("hinge")).toBe("Published");
    expect(says("holiday")).toBe("Archived");
  });

  it("depends on who looks", () => {
    expect(says("battery", roomFor("mika"))).toBe("Waits for Noor or Dario");
    expect(says("kettle", roomFor("dario"))).toBe("Needs your approval!");
  });

  it("says when nobody can approve it", () => {
    const alone = { ...room, rules: { ...room.rules, reviewers: ["noor"] } };
    const { state } = inReview("noor");
    expect(standing(state, alone).text).toBe("No reviewer");
    const many = { ...room, rules: { ...room.rules, requiredApprovals: 3 } };
    expect(standing(inReview("mika").state, asMika(many)).text).toBe(
      "Too few reviewers",
    );
  });

  const asMika = (from: Room): Room => ({
    ...from,
    me: roomFor("mika").room.me,
  });
  const four = (requiredApprovals: number): Room => {
    const members = [
      ...room.publication.members,
      ...["Kim", "Lou"].map((name) => ({
        ...room.publication.members[1],
        id: name.toLowerCase(),
        name,
      })),
    ];
    const publication = { ...room.publication, members };
    const reviewers = ["noor", "dario", "kim", "lou"];
    return roomOf({
      ...sampleNewsroom({ me: "mika" }).snapshot(),
      rules: { ...room.rules, requiredApprovals, reviewers },
      publication: { id: "p", state: publication },
    });
  };

  it("says how many of whom it waits for", () => {
    const { state } = inReview("mika");
    expect(standing(state, four(1)).text).toBe(
      "Waits for Noor, Dario, Kim or Lou",
    );
    expect(standing(state, four(2)).text).toBe(
      "Waits for two of Noor, Dario, Kim and Lou",
    );
    expect(standing(state, four(4)).text).toBe(
      "Waits for Noor, Dario, Kim and Lou",
    );
  });

  it("counts the approvals that it has already", () => {
    const { rules } = four(3);
    const { state } = inReview("mika", steps.approved("noor", AT, rules));
    expect(standing(state, four(3)).text).toBe(
      "Waits for two of Dario, Kim and Lou",
    );
  });

  it("waits first for whoever asked for changes", () => {
    const { state } = inReview(
      "mika",
      steps.sentBack("dario", AT, room.rules, "Shorter."),
      steps.submitted("mika", AT),
    );
    expect(standing(state, four(1)).text).toBe("Waits for Dario");
  });

  it("names a stuck teaser of a post that is on its way", () => {
    const off = withChannel(room, "x", { enabled: false });
    const { state } = post("letter41");
    const sent = {
      ...state,
      deliveries: state.deliveries.map((delivery) =>
        delivery.status === "NEEDS_ACTION"
          ? { ...delivery, status: "SENT" as const }
          : delivery,
      ),
    };
    expect(standing(sent, off)).toEqual({
      text: "X is switched off",
      urgent: true,
    });
    expect(standing(sent, room).urgent).toBe(false);
  });

  it("says when stricter rules undo an approval", () => {
    const rules = { ...room.rules, requiredApprovals: 2 };
    expect(standing(post("sewing").state, { ...room, rules }).text).toBe(
      "Review it again",
    );
  });
});

describe("how a post looks", () => {
  const looks = (id: string) => look(post(id).state, room, SAMPLE_NOW);

  it("is black only if it goes out by itself", () => {
    expect(looks("sewing")).toMatchObject({ tone: "ink", red: false });
    expect(looks("kettle").tone).toBe("pencil");
    expect(looks("hinge").tone).toBe("out");
  });

  it("is red where a person is needed", () => {
    expect(looks("cafe").red).toBe(true);
    expect(looks("glue")).toMatchObject({ tone: "out", red: true });
    expect(looks("solder")).toMatchObject({ tone: "held", red: true });
  });

  it("isn't black while one of its places can't get it", () => {
    expect(looks("tram")).toMatchObject({ tone: "held", red: true });
  });

  it("warns when it isn't approved with less than a day left", () => {
    expect(looks("battery").soon).toBe(true);
    expect(looks("kettle").soon).toBe(false);
    expect(looks("sewing").soon).toBe(false);
  });
});

describe("names", () => {
  it("has a title for every post", () => {
    const untitled = buildPost({ id: "p", title: " ", author: "mika", at: AT });
    expect(titleOf(asDoc(untitled))).toBe("Untitled post");
  });

  it("calls people by their first name, and in full if two share it", () => {
    expect(room.shortName("dario")).toBe("Dario");
    expect(room.shortName("noor")).toBe("you");
    const members = [
      ...room.publication.members,
      { ...room.publication.members[1], id: "other", name: "Dario Lund" },
    ];
    const publication = { ...room.publication, members };
    const crowded = roomOf({
      ...sampleNewsroom().snapshot(),
      publication: { id: "p", state: publication },
    });
    expect(crowded.shortName("dario")).toBe("Dario Okonjo");
  });

  it("knows former members, and says so of people it doesn't know", () => {
    const publication = {
      ...room.publication,
      formerMembers: [{ id: "ines", name: "Ines Falk" }],
    };
    const later = roomOf({
      ...sampleNewsroom().snapshot(),
      publication: { id: "p", state: publication },
    });
    expect(later.shortName("ines")).toBe("Ines");
    expect(later.shortName("nobody")).toBe("someone");
  });

  it("names channels as the publication does", () => {
    expect(room.channelName("x")).toBe("X");
    expect(room.channelName("gone")).toBe("a place that is gone");
    expect(sampleModuleOf("x")?.name).toBe("X");
  });
});
