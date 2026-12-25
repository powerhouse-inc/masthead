import { describe, expect, it } from "vitest";
import {
  approvalState,
  countCompletedAt,
  destinationApprovalState,
} from "../../approval.js";
import { destinationFingerprint, fingerprint } from "../../fingerprint.js";
import { isAfter } from "../../times.js";
import { ada, bo, cy, di, rules, stateOf, time, utils } from "./helpers.js";

type Who = typeof ada;
/** A text for X alone. */
const content = {
  title: "Hello",
  excerpt: "",
  body: "Text",
  tags: [],
  media: [],
  destinations: [{ channelId: "x", role: "POST" }],
};
const contentHash = fingerprint(content);

const approve = (reviewer: Who, clock = "09:00", contentRevision = 1) =>
  ({
    reviewer,
    verdict: "APPROVE",
    contentHash,
    contentRevision,
    at: time(clock),
  }) as const;
const refuse = (reviewer: Who) =>
  ({ ...approve(reviewer), verdict: "REQUEST_CHANGES" }) as const;
type Review = ReturnType<typeof approve> | ReturnType<typeof refuse>;

const wrote = ({ id }: Who, ...approvers: Who[]) => ({
  id,
  approvedBy: approvers.map((approver) => approver.id),
});
/** A post at revision 1. */
const post = (
  contributors: ReturnType<typeof wrote>[],
  ...reviews: Review[]
) => ({
  ...content,
  contentRevision: 1,
  contributors,
  reviews,
});

describe("approvalState", () => {
  it("needs approvals by others for a sole author", () => {
    expect(approvalState(post([wrote(ada)]), rules())).toStrictEqual({
      approved: false,
      count: 0,
      missing: 1,
      blocked: ["ada"],
      changesRequestedBy: [],
    });
    expect(
      approvalState(post([wrote(ada)], approve(bo)), rules()),
    ).toStrictEqual({
      approved: true,
      count: 1,
      missing: 0,
      blocked: [],
      changesRequestedBy: [],
    });
  });

  it("counts one person once", () => {
    const twice = post([wrote(ada)], approve(bo), approve(bo, "09:30"));
    expect(approvalState(twice, rules({ requiredApprovals: 2 }))).toMatchObject(
      { approved: false, count: 1, missing: 1 },
    );
    const before = post([wrote(ada, bo)], approve(bo));
    expect(
      approvalState(before, rules({ requiredApprovals: 2 })),
    ).toMatchObject({ approved: false, missing: 1 });
  });

  it("ignores approvals of an older revision", () => {
    const older = post([wrote(ada)], approve(bo, "09:00", 0));
    expect(approvalState(older, rules())).toMatchObject({
      approved: false,
      count: 0,
    });
  });

  it("ignores verdicts on another text, whatever their revision", () => {
    const reviews = [approve(bo), refuse(cy)];
    const other = { ...post([wrote(ada)], ...reviews), title: "Hi" };
    expect(approvalState(other, rules())).toStrictEqual({
      approved: false,
      count: 0,
      missing: 1,
      blocked: ["ada"],
      changesRequestedBy: [],
    });
    expect(countCompletedAt(other, rules())).toBeNull();
    // Cy read the new text, Bo didn't.
    const read = { ...approve(cy), contentHash: fingerprint(other) };
    expect(
      approvalState({ ...other, reviews: [...reviews, read] }, rules()),
    ).toMatchObject({ approved: true, count: 1 });
  });

  it("lets only a reviewer's latest verdict count", () => {
    expect(
      approvalState(post([wrote(ada)], approve(bo), refuse(bo)), rules()),
    ).toMatchObject({ approved: false, count: 0 });
    expect(
      approvalState(post([wrote(ada)], refuse(bo), approve(bo)), rules()),
    ).toMatchObject({ approved: true, count: 1 });
  });

  it("counts only people who may review right now", () => {
    const withoutBo = rules({ reviewers: ["ada", "cy"] });
    expect(
      approvalState(post([wrote(ada)], approve(bo)), withoutBo),
    ).toMatchObject({ approved: false, count: 0, missing: 1 });
    expect(
      approvalState(post([wrote(ada, bo), wrote(cy)], approve(ada)), withoutBo),
    ).toMatchObject({ approved: false, count: 1, missing: 1 });
  });

  it("lets two writers approve each other's words, never their own", () => {
    const both = [wrote(ada), wrote(bo)];
    expect(approvalState(post(both), rules())).toMatchObject({
      missing: 1,
      blocked: [],
    });
    expect(approvalState(post(both, approve(bo)), rules())).toStrictEqual({
      approved: false,
      count: 1,
      missing: 1,
      // Bo may give an approval again that Ada's words need.
      blocked: [],
      changesRequestedBy: [],
    });
    expect(
      approvalState(post(both, approve(bo), approve(ada)), rules()),
    ).toMatchObject({ approved: true, missing: 0 });
  });

  it("adds up approvals of the same words over revisions", () => {
    const state = approvalState(
      post([wrote(ada, cy), wrote(bo)], approve(di)),
      rules({ requiredApprovals: 2 }),
    );
    // Ada's words are covered by Cy and Di, Bo's by Di alone.
    expect(state).toStrictEqual({
      approved: false,
      count: 1,
      missing: 1,
      blocked: ["bo"],
      changesRequestedBy: [],
    });
  });

  it("reports the largest number anybody lacks", () => {
    expect(
      approvalState(
        post([wrote(ada, cy), wrote(bo)]),
        rules({ requiredApprovals: 3 }),
      ).missing,
    ).toBe(3);
  });

  it("blocks a contributor who may not review", () => {
    expect(
      approvalState(
        post([wrote(ada), wrote(bo)]),
        rules({ reviewers: ["bo", "cy"] }),
      ).blocked,
    ).toStrictEqual(["ada"]);
  });

  it("is a plain count where people may approve their own words", () => {
    const own = rules({ allowSelfApproval: true });
    expect(approvalState(post([wrote(ada)], approve(ada)), own)).toStrictEqual({
      approved: true,
      count: 1,
      missing: 0,
      blocked: [],
      changesRequestedBy: [],
    });
    expect(approvalState(post([wrote(ada, bo, cy)]), own)).toMatchObject({
      approved: false,
      missing: 1,
    });
  });

  it("blocks nobody once all words are covered", () => {
    const all = [wrote(ada), wrote(bo), wrote(cy)];
    const approvals = [approve(ada), approve(bo), approve(cy)];
    // Without this, each of them would help nobody, and none could go on.
    expect(approvalState(post(all, ...approvals), rules())).toStrictEqual({
      approved: true,
      count: 3,
      missing: 0,
      blocked: [],
      changesRequestedBy: [],
    });
  });

  it("blocks a contributor who may not review there, too", () => {
    const own = rules({ allowSelfApproval: true, reviewers: ["bo"] });
    expect(
      approvalState(post([wrote(ada), wrote(bo)]), own).blocked,
    ).toStrictEqual(["ada"]);
  });

  it("doesn't approve a post that isn't set up", () => {
    expect(
      approvalState(stateOf(utils.createDocument()), rules()),
    ).toStrictEqual({
      approved: false,
      count: 0,
      missing: 1,
      blocked: [],
      changesRequestedBy: [],
    });
  });

  it("doesn't approve while a reviewer asks for changes, and says who", () => {
    const asked = post([wrote(ada)], approve(cy), refuse(bo), refuse(di));
    for (const allowSelfApproval of [false, true]) {
      const under = rules({ allowSelfApproval });
      expect(approvalState(asked, under)).toStrictEqual({
        approved: false,
        count: 1,
        missing: 0,
        blocked: [],
        changesRequestedBy: ["bo", "di"],
      });
      const later = post([wrote(ada)], ...asked.reviews, approve(bo));
      expect(approvalState(later, under)).toMatchObject({
        approved: false,
        changesRequestedBy: ["di"],
      });
      expect(
        approvalState(post([wrote(ada)], ...later.reviews, approve(di)), under),
      ).toMatchObject({ approved: true, changesRequestedBy: [] });
    }
  });

  it("names somebody who asks twice once, also before any approval", () => {
    expect(
      approvalState(post([wrote(ada)], refuse(bo), refuse(bo)), rules()),
    ).toMatchObject({ missing: 1, changesRequestedBy: ["bo"] });
  });

  it("ignores a request about an older text, or by somebody who may not review now", () => {
    const older = { ...refuse(bo), contentRevision: 0 };
    expect(
      approvalState(post([wrote(ada)], older, approve(cy)), rules()),
    ).toMatchObject({ approved: true, changesRequestedBy: [] });
    const asked = post([wrote(ada)], refuse(bo), approve(cy));
    const withoutBo = rules({ reviewers: ["ada", "cy"] });
    expect(approvalState(asked, withoutBo)).toMatchObject({
      approved: true,
      changesRequestedBy: [],
    });
  });

  it("applies the same rule to a changed destination", () => {
    const onX = { contentHash: destinationFingerprint(content, "x") };
    const stateWith = (...reviews: Review[]) =>
      destinationApprovalState(
        content,
        {
          channelId: "x",
          contributors: [wrote(ada, bo), wrote(cy)],
          reviews,
        },
        rules(),
      );
    expect(stateWith()).toMatchObject({ approved: false, blocked: ["cy"] });
    expect(stateWith({ ...approve(ada), ...onX }).approved).toBe(true);
    expect(
      stateWith({ ...refuse(bo), ...onX }, { ...approve(ada), ...onX }),
    ).toMatchObject({ approved: false, changesRequestedBy: ["bo"] });
    // A verdict on the whole post isn't one on X.
    expect(stateWith(approve(ada))).toMatchObject({ approved: false });
  });
});

describe("countCompletedAt", () => {
  const two = rules({ requiredApprovals: 2 });

  it("is the moment of the approval that completed the count", () => {
    const approvals = [
      approve(bo, "09:10"),
      approve(cy, "09:20"),
      approve(di, "09:30"),
    ];
    expect(countCompletedAt(post([wrote(ada)], ...approvals), two)).toBe(
      time("09:20"),
    );
    expect(countCompletedAt(post([wrote(ada)], ...approvals), rules())).toBe(
      time("09:10"),
    );
    expect(countCompletedAt(post([wrote(ada)], approve(bo)), two)).toBeNull();
  });

  it("waits for the last words that were covered", () => {
    const both = post(
      [wrote(ada), wrote(bo)],
      approve(bo, "09:10"),
      approve(ada, "09:20"),
      approve(cy, "09:30"),
    );
    expect(countCompletedAt(both, rules())).toBe(time("09:20"));
  });

  it("is null while a reviewer asks for changes", () => {
    const asked = post([wrote(ada)], approve(cy, "09:10"), refuse(bo));
    expect(countCompletedAt(asked, rules())).toBeNull();
    expect(countCompletedAt(asked, rules({ reviewers: ["ada", "cy"] }))).toBe(
      time("09:10"),
    );
  });

  it("uses the later approval of somebody who approved again", () => {
    const again = post(
      [wrote(ada)],
      approve(bo, "09:10"),
      refuse(bo),
      approve(bo, "09:40"),
    );
    expect(countCompletedAt(again, rules())).toBe(time("09:40"));
  });
});

describe("isAfter", () => {
  it("compares every form of time the scalar accepts", () => {
    const same = [
      "2026-12-25T09:00:00Z",
      "2026-12-25T09:00:00.0Z",
      "2026-12-25T09:00:00.000Z",
      "2026-12-25T09:00:00.000000Z",
    ];
    const later = [
      "2026-12-25T09:00:00.0001Z",
      "2026-12-25T09:00:00.05Z",
      "2026-12-25T09:00:00.5Z",
      "2026-12-25T09:00:01Z",
      "2026-12-25T09:01:00Z",
      "2026-12-26T00:00:00Z",
      "2027-01-01T00:00:00Z",
    ];
    for (const one of same) {
      for (const other of same) expect(isAfter(one, other)).toBe(false);
      for (const other of later) {
        expect(isAfter(other, one)).toBe(true);
        expect(isAfter(one, other)).toBe(false);
      }
    }
    for (const [index, one] of later.entries()) {
      for (const other of later.slice(index + 1)) {
        expect(isAfter(other, one)).toBe(true);
      }
    }
  });
});
