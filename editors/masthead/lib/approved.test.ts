import { describe, expect, it } from "vitest";
import type { ReviewRules } from "../../../document-models/post/approval.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { sampleModuleOf } from "../dev/sample.js";
import { blackVersion } from "./approved.js";
import { asDoc, verdict } from "./memory-posts.js";

const rules = (change: Partial<ReviewRules> = {}): ReviewRules => ({
  requiredApprovals: 1,
  allowSelfApproval: false,
  reviewers: ["noor", "dario"],
  ...change,
});
const at = (clock: string) => `2027-01-11T${clock}:00.000Z`;

type Steps = Parameters<typeof buildPost>[1][];
const post = (...more: Steps) =>
  asDoc(
    buildPost(
      {
        id: "p",
        title: "A post",
        slug: "a-post",
        author: "mika",
        at: at("09:00"),
        body: "Some words.",
        destinations: [goesTo.main("blog"), goesTo.teaser("x", 30, "{link}")],
      },
      steps.submitted("mika", at("09:01")),
      ...more,
    ),
  );
const approvedBy = (id: string, by = rules()) =>
  steps.approved(id, at("10:00"), by);
const changed = steps.edited("mika", at("11:00"), { body: "Other words." });

describe("the version whose words are black", () => {
  it("is the one that was approved last, whatever came after", () => {
    expect(blackVersion(post(), rules())).toBeNull();
    const version = blackVersion(post(approvedBy("noor"), changed), rules());
    expect(version?.body).toBe("Some words.");
  });

  it("holds all that the approval covered, with who wrote and approved it", () => {
    const approved = post(approvedBy("noor"));
    const { approved: version, state } = post(approvedBy("noor"), changed);
    expect(version && fingerprint(version)).toBe(fingerprint(approved.state));
    expect(version?.contributors.map(({ id }) => id)).toEqual(["mika"]);
    expect(version?.reviews.map(({ reviewer }) => reviewer.id)).toEqual([
      "noor",
    ]);
    expect(state.status).toBe("IN_REVIEW");
  });

  it("is none any more when the rules ask for more approvals", () => {
    const { ...doc } = post(approvedBy("noor"), changed);
    expect(blackVersion(doc, rules({ requiredApprovals: 2 }))).toBeNull();
  });

  it("is none any more when its reviewer may no longer review", () => {
    const doc = post(approvedBy("noor"), changed);
    expect(blackVersion(doc, rules({ reviewers: ["dario"] }))).toBeNull();
  });

  it("is none any more when people may no longer approve their own words", () => {
    const loose = rules({ allowSelfApproval: true });
    const own = asDoc(
      buildPost(
        {
          id: "own",
          title: "Mine",
          slug: "mine",
          author: "noor",
          at: at("09:00"),
          body: "My words.",
          destinations: [goesTo.main("blog")],
        },
        steps.submitted("noor", at("09:01")),
        approvedBy("noor", loose),
        steps.edited("noor", at("11:00"), { body: "My new words." }),
      ),
    );
    expect(blackVersion(own, loose)?.body).toBe("My words.");
    expect(blackVersion(own, rules())).toBeNull();
  });

  describe("whose approver took the approval back", () => {
    const dario = rules({ reviewers: ["dario", "noor", "kim"] });
    const again: Steps = [
      steps.withdrawn("mika", at("10:10")),
      steps.submitted("mika", at("10:20")),
    ];
    const sentBack = (id: string, clock: string): Steps => [
      steps.sentBack(id, at(clock), dario, "No, shorter."),
      steps.submitted("mika", at("10:50")),
    ];
    const body = (by: ReviewRules, ...more: Steps) =>
      blackVersion(post(...more), by)?.body;

    it("is none any more, if theirs was needed", () => {
      const unchanged = [approvedBy("dario"), ...again];
      expect(body(dario, ...unchanged)).toBe("Some words.");
      const taken = [...unchanged, ...sentBack("dario", "10:40")];
      expect(body(dario, ...taken)).toBeUndefined();
      expect(body(dario, ...taken, changed)).toBeUndefined();
    });

    it("is none either if they asked after a change of the words", () => {
      const taken = [
        approvedBy("dario"),
        steps.edited("mika", at("10:30"), { body: "Some more words." }),
        ...sentBack("dario", "10:40"),
      ];
      expect(body(dario, ...taken)).toBeUndefined();
    });

    it("stays, if enough others have approved it", () => {
      const two = rules({ ...dario, requiredApprovals: 2 });
      const both = [approvedBy("dario", two), approvedBy("noor", two)];
      const taken = [...both, ...again, ...sentBack("dario", "10:40")];
      expect(body(dario, ...taken)).toBe("Some words.");
      expect(body(two, ...taken)).toBeUndefined();
    });

    it("stays, if somebody else asks for changes", () => {
      const other = [
        approvedBy("dario"),
        ...again,
        ...sentBack("noor", "10:40"),
      ];
      expect(body(dario, ...other)).toBe("Some words.");
    });

    it("stays, if somebody else has approved the same text since", () => {
      const other = [
        approvedBy("dario"),
        ...again,
        ...sentBack("dario", "10:40"),
        approvedBy("noor"),
      ];
      const doc = post(...other);
      // Dario still asks for changes, but the words have what they need.
      expect(doc.state.status).toBe("IN_REVIEW");
      expect(blackVersion(doc, dario)?.body).toBe("Some words.");
    });

    it("counts again once they have approved what is there now", () => {
      const two = rules({ ...dario, requiredApprovals: 2 });
      const back = [
        approvedBy("dario", two),
        approvedBy("noor", two),
        steps.edited("mika", at("10:30"), { body: "Some more words." }),
        ...sentBack("dario", "10:40"),
      ];
      expect(body(two, ...back)).toBeUndefined();
      expect(body(two, ...back, approvedBy("dario", two))).toBe("Some words.");
    });
  });

  it("stays what it was once the post went out under the rules of its time", () => {
    const out = post(
      approvedBy("noor"),
      steps.slot(at("12:00"), "noor", at("10:30")),
      steps.started(at("12:00"), rules(), sampleModuleOf),
    );
    const stricter = rules({ requiredApprovals: 3, reviewers: ["dario"] });
    expect(blackVersion(out, stricter)?.body).toBe("Some words.");
  });
});

describe("a place that is changed while the post is on its way", () => {
  const refused: Steps = [
    approvedBy("noor"),
    steps.slot(at("12:00"), "noor", at("10:30")),
    steps.started(at("12:00"), rules(), sampleModuleOf),
    steps.delivered("x", "FAILED", at("12:01"), { error: "Too long." }),
    Post.actions.reopenDestination({
      channelId: "x",
      text: "Shorter {link}",
      by: { id: "mika" },
      at: at("12:10"),
    }),
  ];
  const textOfX = (...more: Steps) => {
    const version = blackVersion(post(...refused, ...more), rules());
    return version?.destinations.find(({ channelId }) => channelId === "x")
      ?.text;
  };

  it("keeps its old text black until the new one is approved", () => {
    expect(textOfX()).toBe("{link}");
    const yes = verdict(
      { by: { id: "dario" }, at: at("12:20"), rules: rules() },
      "x",
    );
    expect(textOfX(yes)).toBe("Shorter {link}");
  });
});
