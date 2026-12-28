import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { SAMPLE_NOW, sampleModuleOf, sampleNewsroom } from "../dev/sample.js";
import { roomFor, roomWith, withChannel } from "../dev/testing.js";
import { asDoc } from "./memory-posts.js";
import { roomOf } from "./room.js";
import {
  channelTrouble,
  heldPlaces,
  stuckPlaces,
  whyHeld,
  whyStuck,
} from "./places.js";
import {
  approversOf,
  goesOut,
  isApproved,
  look,
  missedSlotOf,
  standing,
  titleOf,
  turnOf,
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
    const { state } = post("tram");
    expect(whyStuck(state, "linkedin", room)).toBe(
      "LinkedIn gets nothing until somebody signs in there again.",
    );
    const off = withChannel(room, "x", { enabled: false });
    expect(whyStuck(state, "x", off)).toBe(
      "X gets nothing until it is switched on.",
    );
    expect(whyStuck(state, "gone", room)).toBe("One of its places is gone.");
    expect(whyStuck(state, "blog", room)).toBeNull();
  });

  it("names who approved it", () => {
    expect(approversOf(post("sewing").state)).toEqual(["dario"]);
  });
});

describe("a channel that has to be connected again", () => {
  const broken = { connectionState: "NEEDS_RECONNECT" } as const;
  const { room, post } = roomFor("noor");

  it("isn't said to need a sign-in where nobody signs in", () => {
    const x = withChannel(room, "x", broken);
    expect(channelTrouble("x", x)).toBe("X needs a new sign-in");
    const discord = withChannel(room, "discord", broken);
    expect(channelTrouble("discord", discord)).toBe(
      "Discord has to be connected again",
    );
    expect(whyStuck(post("sewing").state, "discord", discord)).toBe(
      "Discord gets nothing until it is connected again.",
    );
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
    expect(says("tram")).toBe("LinkedIn needs a new sign-in!");
    expect(says("letter41")).toBe("Publish it on Substack!");
    expect(says("glue")).toBe("Look if it is on Bluesky!");
    expect(says("solder")).toBe("Missed its slot!");
    expect(says("zip")).toBe("Draft");
    expect(says("piano")).toBe("Idea");
    expect(says("hinge")).toBe("Out");
    expect(says("holiday")).toBe("Archived");
  });

  it("depends on who looks", () => {
    expect(says("battery", roomFor("mika"))).toBe("Waits for Noor or Dario");
    expect(says("kettle", roomFor("dario"))).toBe("Needs your approval!");
  });

  it("says when nobody can approve it", () => {
    const { state } = inReview("noor");
    expect(standing(state, roomWith({ reviewers: ["noor"] }, "noor"))).toEqual({
      text: "Too few people can approve it",
      urgent: true,
    });
  });

  it("says whom it waits for", () => {
    const { state } = inReview("mika");
    expect(standing(state, roomWith({ requiredApprovals: 2 }, "mika"))).toEqual(
      {
        text: "Waits for Noor and Dario",
        urgent: false,
      },
    );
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

describe("an approved text that a place can't take", () => {
  // Nobody checks a change that is made while the post is in review.
  const long = inReview(
    "mika",
    steps.edited("mika", AT, { body: "Words. ".repeat(60) }),
    steps.placed("mika", AT, [goesTo.main("blog"), goesTo.alone("x")]),
    steps.approved("noor", AT, room.rules),
  ).state;

  it("doesn't go there", () => {
    expect(isApproved(long, room.rules)).toBe(true);
    expect(goesOut(long, room)).toBe(false);
    expect(stuckPlaces(long, room)).toEqual(["x"]);
    expect(standing(long, room)).toEqual({
      text: "Change the text for X",
      urgent: true,
    });
    expect(whyStuck(long, "x", room)).toBe(
      "X can’t get it like this. X takes up to 280 characters, and this text has 419. Shorten it.",
    );
  });

  it("still doesn't once the rest of the post is out", () => {
    const out = asDoc(
      buildPost(
        {
          id: "p",
          title: "A post",
          author: "mika",
          at: AT,
          body: "Some words.",
          destinations: [goesTo.main("blog")],
        },
        steps.submitted("mika", AT),
        steps.placed("mika", AT, [
          goesTo.main("blog"),
          goesTo.teaser("x", 30, `${"Words. ".repeat(60)}{link}`),
        ]),
        steps.approved("noor", AT, room.rules),
        steps.slot(AT, "noor", AT),
        steps.started(AT, room.rules, room.moduleOf),
        steps.delivered("blog", "SENT", AT, { url: "https://a.example/p" }),
      ),
    ).state;
    expect(stuckPlaces(out, room)).toEqual(["x"]);
    expect(standing(out, room)).toEqual({
      text: "X can’t take its text",
      urgent: true,
    });
    expect(whyStuck(out, "x", room)).toMatch(
      /^X can’t get it like this\. .* Shorten it\. The text is locked now, and can be changed once X has refused it\.$/,
    );
    // The blog has it, whatever `problems` would say now.
    expect(whyStuck({ ...out, title: "" }, "blog", room)).toBeNull();
  });

  it("says what can't be changed any more, also after a refusal", () => {
    const { state } = asDoc(
      buildPost(
        {
          id: "p",
          title: "A post",
          author: "mika",
          at: AT,
          body: "Some words.",
          image: " ",
          destinations: [goesTo.main("blog"), goesTo.alone("x")],
        },
        steps.submitted("mika", AT),
        steps.approved("noor", AT, room.rules),
        steps.slot(AT, "noor", AT),
        steps.started(AT, room.rules, room.moduleOf),
      ),
    );
    const why = (change: Partial<typeof state>, channelId = "x") =>
      whyStuck({ ...state, ...change }, channelId, room);
    expect(why({})).toBe(
      "X can’t get it like this. Its file has no description, and that can’t be changed any more. Leave X out, or send it without the file once X has refused it.",
    );
    const [image] = state.media;
    // There is another one that would do.
    const mill = { ...image, id: "mill", alt: "A mill" };
    expect(why({ media: [image, mill] })).toMatch(
      /or send it with another file once X has refused it\.$/,
    );
    const destinations = state.destinations.map((place) =>
      place.channelId === "x" ? { ...place, channelId: "discord" } : place,
    );
    const deliveries = state.deliveries.map((one) =>
      one.channelId === "x" ? { ...one, channelId: "discord" } : one,
    );
    const long = { media: [{ ...image, alt: "Words. ".repeat(400) }] };
    expect(why({ ...long, destinations, deliveries }, "discord")).toBe(
      "Discord can’t get it like this. The description of its file is too long, and that can’t be changed any more. Leave Discord out, or send it without the file once Discord has refused it.",
    );
    const fine = { media: [{ ...image, alt: "An old press" }] };
    expect(why({ ...fine, title: "" }, "blog")).toBe(
      "Blog can’t get it like this. It has no title, and that can’t be changed any more. Leave the blog out.",
    );
    // Another file can still be chosen for it.
    const heavy = { media: [{ ...fine.media[0], bytes: 1e9 }] };
    const chosen = state.destinations.map((place) => ({
      ...place,
      mediaId: image.id,
    }));
    expect(why({ ...heavy, destinations: chosen })).toMatch(
      /The file is locked now, and can be changed once X has refused it\.$/,
    );
  });

  it("is the review's business until it is approved", () => {
    const waiting = { ...long, status: "IN_REVIEW" as const };
    expect(stuckPlaces(waiting, room)).toEqual([]);
  });

  it("goes nowhere without a place", () => {
    const { state } = inReview(
      "mika",
      steps.placed("mika", AT, []),
      steps.approved("noor", AT, room.rules),
    );
    expect(state.status).toBe("APPROVED");
    expect(goesOut(state, room)).toBe(false);
    expect(standing(state, room).text).toBe("Choose where it goes");
  });
});

describe("an approved post that is refused as a whole", () => {
  const refused = (
    destinations: Parameters<typeof steps.placed>[2],
    title = "A post",
  ) =>
    inReview(
      "mika",
      steps.edited("mika", AT, { title }),
      steps.placed("mika", AT, destinations),
      steps.approved("noor", AT, room.rules),
    ).state;
  const link = refused([
    goesTo.main("blog"),
    goesTo.alone("discord", "Look: {link}"),
  ]);
  const untitled = refused([goesTo.main("blog"), goesTo.alone("x")], "");

  it("goes nowhere, also where nothing is wrong", () => {
    for (const state of [link, untitled]) {
      expect(isApproved(state, room.rules)).toBe(true);
      expect(goesOut(state, room)).toBe(false);
      expect(heldPlaces(state, room)).toHaveLength(2);
    }
  });

  it("says what to change", () => {
    expect(whyHeld(link, room)).toEqual([
      "Nothing of it goes out like this, because of the text for Discord. There is no link to put in place of {link}. Take {link} out of the text.",
    ]);
    expect(standing(link, room).text).toBe("Change the text for Discord");
    expect(whyHeld(untitled, room)).toEqual([
      "Nothing of it goes out like this. A post with a main place needs a title.",
    ]);
    expect(standing(untitled, room).text).toBe("Give it a title");
  });

  it("says as well which channels don't work", () => {
    const off = withChannel(room, "blog", { enabled: false });
    expect(whyHeld(link, off)).toEqual([
      expect.stringContaining("Nothing of it goes out"),
      "Blog gets nothing until it is switched on.",
    ]);
  });
});

describe("a channel whose integration is missing", () => {
  it("gets nothing", () => {
    const moduleOf = (id: string) =>
      id === "x" ? undefined : room.moduleOf(id);
    const { state } = post("sewing");
    const without = { ...room, moduleOf };
    expect(goesOut(state, room)).toBe(true);
    expect(goesOut(state, without)).toBe(false);
    expect(standing(state, without).text).toBe("X isn’t available here");
    expect(whyStuck(state, "x", without)).toBe(
      "X gets nothing, because its integration is missing here. Take it out of the post, or ask an admin.",
    );
  });
});

describe("what a place needs so that it can take the post", () => {
  it("isn't always another text", () => {
    const image = asDoc(
      buildPost(
        {
          id: "p",
          title: "A post",
          author: "mika",
          at: AT,
          body: "Some words.",
          image: " ",
          destinations: [goesTo.main("blog")],
        },
        steps.submitted("mika", AT),
        steps.approved("noor", AT, room.rules),
      ),
    ).state;
    expect(standing(image, room).text).toBe("Add a description for Blog");
  });
});

describe("a post that was approved after its slot", () => {
  const late = (clock: string, ...more: Parameters<typeof buildPost>[1][]) =>
    inReview(
      "mika",
      steps.slot("2027-01-11T10:00:00.000Z", "noor", AT),
      steps.approved("noor", `2027-01-11T${clock}.000Z`, room.rules),
      ...more,
    ).state;

  it("has missed it, also before the server has said so", () => {
    const slot = Date.parse("2027-01-11T10:00:00.000Z");
    const state = late("10:00:01");
    expect(isApproved(state, room.rules)).toBe(true);
    expect(missedSlotOf(state, room.rules)).toBe(slot);
    expect(goesOut(state, room)).toBe(false);
    expect(standing(state, room)).toEqual({
      text: "Missed its slot",
      urgent: true,
    });
    expect(look(state, room, slot)).toMatchObject({ tone: "held", red: true });
    expect(missedSlotOf(late("10:00:00"), room.rules)).toBeNull();
  });

  it("goes out at a later slot", () => {
    const later = "2027-01-12T10:00:00.000Z";
    const state = late("10:00:01", steps.slot(later, "noor", AT));
    expect(missedSlotOf(state, room.rules)).toBeNull();
    expect(goesOut(state, room)).toBe(true);
  });
});

describe("whose turn it is, in a sentence", () => {
  const says = (state: Parameters<typeof turnOf>[0], from = room) =>
    turnOf(state, from);

  it("names everybody who can answer, and who has", () => {
    const { state } = inReview("mika");
    expect(says(state)).toBe("Not approved yet. It waits for you or Dario.");
    expect(says(state, roomFor("mika").room)).toBe(
      "Not approved yet. It waits for Noor or Dario.",
    );
    expect(says(post("sewing").state)).toBe("Approved by Dario.");
    expect(says(post("cafe").state)).toBe(
      "Not approved yet. Changes asked for.",
    );
  });

  it("says why nobody can", () => {
    const { state } = inReview("noor");
    const alone = roomWith({ reviewers: ["noor"] }, "noor");
    expect(says(state, alone)).toContain(
      "There is nobody left who can approve",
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
