import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import {
  SAMPLE_NOW,
  sampleModuleOf,
  sampleNewsroom,
  type Person,
} from "../dev/sample.js";
import { asDoc } from "./memory-posts.js";
import { roomOf } from "./room.js";
import {
  approversOf,
  awaitsReviewBy,
  isApproved,
  look,
  routeOf,
  standing,
  titleOf,
} from "./standing.js";

const roomFor = (me: Person) => {
  const ready = sampleNewsroom({ me }).snapshot();
  const room = roomOf(ready);
  const post = (id: string) => ready.posts.find((one) => one.id === id)!;
  return { room, post };
};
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
    expect(standing(state, alone).text).toBe("Nobody can approve it");
  });

  it("says when stricter rules undo an approval", () => {
    const rules = { ...room.rules, requiredApprovals: 2 };
    expect(standing(post("sewing").state, { ...room, rules }).text).toBe(
      "Needs approval again",
    );
  });
});

describe("how a post looks", () => {
  const looks = (id: string) => look(post(id).state, room.rules, SAMPLE_NOW);

  it("is black only if it goes out by itself", () => {
    expect(looks("sewing")).toMatchObject({ tone: "ink", red: false });
    expect(looks("kettle").tone).toBe("pencil");
    expect(looks("hinge").tone).toBe("out");
  });

  it("is red where a person is needed", () => {
    expect(looks("cafe").red).toBe(true);
    expect(looks("glue")).toMatchObject({ tone: "out", red: true });
    expect(looks("solder")).toMatchObject({ tone: "missed", red: true });
  });

  it("warns when it isn't approved with less than a day left", () => {
    expect(looks("battery").soon).toBe(true);
    expect(looks("kettle").soon).toBe(false);
    expect(looks("sewing").soon).toBe(false);
  });
});

describe("where a post goes, as a sentence", () => {
  const route = (id: string) => {
    const { state } = post(id);
    const at = Date.parse(state.schedule!.slotAt);
    return routeOf(state, at, room);
  };

  it("names the main place and what follows", () => {
    expect(route("sewing")).toBe(
      "Goes out at 10:00 on the blog. X and Bluesky follow at 10:30 and Discord at 12:00.",
    );
    expect(route("cafe")).toBe(
      "Goes out at 16:00 on the blog. X follows at 16:30.",
    );
  });

  it("names all places of a post that stands on its own", () => {
    expect(route("battery")).toBe(
      "Goes out at 16:00 to X, Bluesky and Mastodon.",
    );
  });

  it("says who publishes where Masthead can't", () => {
    expect(route("zip")).toBe(
      "At 18:00 someone publishes it on Substack. X follows once the link is here.",
    );
  });

  it("says if no place is chosen", () => {
    const { state } = asDoc(
      buildPost({ id: "p", title: "", author: "mika", at: AT }),
    );
    expect(routeOf(state, SAMPLE_NOW, room)).toBe(
      "Nobody has chosen where it goes yet.",
    );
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
