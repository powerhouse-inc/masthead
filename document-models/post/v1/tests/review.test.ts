import { describe, expect, it } from "vitest";
import { approvalState } from "../../approval.js";
import { fingerprint } from "../../fingerprint.js";
import {
  CommentRequired,
  DestinationNeeded,
  DuplicateReview,
  InvalidRules,
  LinkNotFilled,
  NotAReviewer,
  OtherText,
  OwnWords,
  TextNeeded,
  TitleNeeded,
  WrongStatus,
} from "../errors.js";
import {
  actions,
  ada,
  addPhoto,
  apply,
  applyTo,
  approved,
  AT,
  blog,
  bo,
  cy,
  di,
  edit,
  expectRejected,
  goTo,
  inReview,
  photo,
  requestChanges,
  review,
  rules,
  setUp,
  setUpInput,
  stateOf,
  submit,
  teaser,
  time,
  utils,
  withdraw,
  written,
} from "./helpers.js";

const returnToReview = actions.returnToReview({
  reason: "Two approvals are needed now",
  at: AT,
});
const two = rules({ requiredApprovals: 2 });
const own = rules({ allowSelfApproval: true });
const statusOf = (document: ReturnType<typeof setUp>) =>
  stateOf(document).status;

describe("Post v1 submit", () => {
  it("puts a draft in review", () => {
    expect(statusOf(inReview())).toBe("IN_REVIEW");
  });

  it("needs a destination", () => {
    expectRejected(setUp(edit({ body: "Text" })), submit(), DestinationNeeded);
  });

  it("needs a text, in the body or for a destination", () => {
    expectRejected(
      setUp(goTo(blog, { ...teaser, text: null }), edit({ body: " \n" })),
      submit(),
      TextNeeded,
    );
    expect(statusOf(setUp(goTo(blog, teaser), submit()))).toBe("IN_REVIEW");
    expect(statusOf(setUp(goTo(blog), edit({ body: "Text" }), submit()))).toBe(
      "IN_REVIEW",
    );
  });

  it("needs a title only for a main place", () => {
    const post = { ...teaser, role: "POST", text: "Hello" } as const;
    const untitled = applyTo(
      utils.createDocument(),
      actions.setUp({ ...setUpInput, title: "" }),
      edit({ body: "Text" }),
      goTo(post),
    );
    expect(statusOf(applyTo(untitled, submit()))).toBe("IN_REVIEW");
    for (const title of ["", "  "]) {
      expectRejected(
        applyTo(untitled, goTo(blog, post), edit({ title })),
        submit(),
        TitleNeeded,
      );
    }
  });

  it("refuses {link} where nothing fills it", () => {
    const post = { ...teaser, role: "POST" } as const;
    // The text of a teaser may have it, in its own text or from the body.
    expect(
      statusOf(
        setUp(
          goTo({ ...blog, text: "Full" }, { ...teaser, text: null }),
          edit({ body: "Read {link}" }),
          submit(),
        ),
      ),
    ).toBe("IN_REVIEW");
    for (const draft of [
      written(goTo(post)),
      written(edit({ body: "Read {link}" })),
      written(goTo({ ...blog, text: "Read {link}" }, teaser)),
      written(
        edit({ body: "Read {link}" }),
        goTo({ ...blog, text: "Full" }, { ...post, text: null }),
      ),
    ]) {
      expectRejected(draft, submit(), LinkNotFilled);
    }
  });
});

describe("Post v1 review", () => {
  it("approves with the approval that completes the count", () => {
    const one = inReview(review(bo, { id: "r1", rules: two }));
    expect(statusOf(one)).toBe("IN_REVIEW");
    const both = applyTo(
      one,
      review(cy, {
        id: "r2",
        rules: two,
        comment: "Nice",
        at: time("10:00"),
      }),
    );
    expect(stateOf(one).approvedAt).toBeNull();
    expect(stateOf(both)).toMatchObject({
      status: "APPROVED",
      approvedAt: time("10:00"),
    });
    const contentHash = fingerprint(stateOf(both));
    expect(stateOf(both).reviews).toStrictEqual([
      {
        id: "r1",
        reviewer: bo,
        verdict: "APPROVE",
        comment: null,
        contentHash,
        contentRevision: 2,
        at: AT,
      },
      {
        id: "r2",
        reviewer: cy,
        verdict: "APPROVE",
        comment: "Nice",
        contentHash,
        contentRevision: 2,
        at: time("10:00"),
      },
    ]);
  });

  it("refuses a verdict on another text than the current one", () => {
    const read = { contentHash: fingerprint(stateOf(inReview())) };
    const changed = inReview(edit({ title: "Hello?" }));
    for (const verdict of [review(bo, read), requestChanges(bo, read)]) {
      expectRejected(changed, verdict, OtherText);
      const next = apply(changed, verdict);
      expect(next.operations.global.at(-1)?.error).toBe(
        "The text changed since you read it.",
      );
    }
    for (const contentHash of ["", read.contentHash.toUpperCase()]) {
      expectRejected(inReview(), review(bo, { contentHash }), OtherText);
    }
    // The very same text once more is what Bo read.
    const back = applyTo(changed, edit({ title: "Hello" }, cy));
    expect(statusOf(applyTo(back, review(bo, read)))).toBe("APPROVED");
  });

  it("refuses an approval by somebody who didn't see an unused image", () => {
    const read = { contentHash: fingerprint(stateOf(inReview())) };
    // Else Bo's image would count as approved by Cy once somebody uses it.
    const slippedIn = inReview(actions.addMedia({ ...photo, by: bo, at: AT }));
    expectRejected(slippedIn, review(cy, read), OtherText);
    const used = applyTo(
      slippedIn,
      actions.setCover({ mediaId: "m1", by: ada, at: AT }),
    );
    expect(statusOf(applyTo(used, review(bo)))).toBe("IN_REVIEW");
    expect(statusOf(applyTo(used, review(bo), review(cy)))).toBe("APPROVED");
  });

  it("counts one reviewer who approves twice once", () => {
    const twice = inReview(
      review(bo, { rules: two }),
      review(bo, { rules: two }),
    );
    expect(statusOf(twice)).toBe("IN_REVIEW");
    expect(approvalState(stateOf(twice), two)).toMatchObject({
      count: 1,
      missing: 1,
    });
  });

  it("sends an edited post back to review", () => {
    const before = approved();
    const after = applyTo(before, edit({ title: "New" }, bo));
    expect(stateOf(after)).toMatchObject({
      status: "IN_REVIEW",
      contentRevision: stateOf(before).contentRevision + 1,
    });
    expect(approvalState(stateOf(after), rules()).approved).toBe(false);
  });

  it("sends a post back to review for new media, destinations and texts", () => {
    for (const change of [
      addPhoto,
      goTo(blog, teaser, { ...teaser, channelId: "bluesky" }),
      actions.editDestination({
        channelId: "x",
        text: "New: {link}",
        by: bo,
        at: AT,
      }),
    ]) {
      expect(statusOf(applyTo(approved(), change))).toBe("IN_REVIEW");
    }
  });

  it("keeps the approval when a place goes, a delay changes or nothing does", () => {
    const state = stateOf(
      approved(
        edit({ title: "Hello" }),
        actions.editBrief({ brief: "New", by: bo, at: AT }),
        goTo(blog, { ...teaser, delayMinutes: 90 }),
        actions.removeDestination({ channelId: "x", by: bo, at: AT }),
      ),
    );
    expect(state).toMatchObject({ status: "APPROVED", contentRevision: 2 });
    expect(approvalState(state, rules()).approved).toBe(true);
    expect(state.reviews[0]?.contentHash).toBe(fingerprint(state));
  });

  it("keeps the verdicts when all places are set and one goes", () => {
    const less = stateOf(approved(goTo(blog)));
    expect(less.status).toBe("APPROVED");
    expect(approvalState(less, rules()).approved).toBe(true);
    const asked = stateOf(inReview(requestChanges(bo), goTo(blog)));
    expect(approvalState(asked, rules()).changesRequestedBy).toStrictEqual([
      "bo",
    ]);
  });

  it("stays in review when it is edited there, and older approvals stop counting", () => {
    const state = stateOf(
      inReview(review(cy, { rules: two }), edit({ body: "New" })),
    );
    expect(state.status).toBe("IN_REVIEW");
    expect(approvalState(state, two)).toMatchObject({ count: 0, missing: 2 });
  });

  it("refuses the approval of a sole author", () => {
    expectRejected(inReview(), review(ada), OwnWords);
    expect(statusOf(inReview(review(ada, { rules: own })))).toBe("APPROVED");
  });

  it("refuses an editor whose colleagues' words are covered", () => {
    const edited = approved(edit({ title: "New" }, bo));
    expectRejected(edited, review(bo), OwnWords);
    expect(statusOf(applyTo(edited, review(bo, { rules: own })))).toBe(
      "APPROVED",
    );
  });

  it("refuses somebody who may not review", () => {
    const withoutBo = rules({ reviewers: [ada.id, cy.id] });
    expectRejected(inReview(), review(bo, { rules: withoutBo }), NotAReviewer);
    expect(
      apply(inReview(), review(bo, { rules: withoutBo })).operations.global.at(
        -1,
      )?.error,
    ).toBe("You may not review.");
    expectRejected(
      inReview(),
      requestChanges(bo, { rules: withoutBo }),
      NotAReviewer,
    );
  });

  it("refuses rules that no publication can have", () => {
    for (const requiredApprovals of [0, 6, 1.5]) {
      expectRejected(
        inReview(),
        review(bo, { rules: rules({ requiredApprovals }) }),
        InvalidRules,
      );
    }
  });

  it("asks for changes, with a comment", () => {
    for (const comment of [undefined, null, "  "]) {
      expectRejected(
        inReview(),
        requestChanges(bo, { comment }),
        CommentRequired,
      );
    }
    const asked = inReview(requestChanges(bo));
    expect(statusOf(asked)).toBe("CHANGES_REQUESTED");
    expect(stateOf(asked).reviews[0]?.comment).toBe("Too long");
    // It stays there until it is submitted again.
    const edited = applyTo(asked, edit({ body: "Shorter" }));
    expect(statusOf(edited)).toBe("CHANGES_REQUESTED");
    expect(statusOf(applyTo(edited, submit()))).toBe("IN_REVIEW");
  });

  it("lets contributors ask for changes", () => {
    expect(statusOf(inReview(requestChanges(ada)))).toBe("CHANGES_REQUESTED");
  });

  it("refuses an id that is taken", () => {
    const one = inReview(review(bo, { id: "r1", rules: two }));
    expectRejected(one, review(cy, { id: "r1", rules: two }), DuplicateReview);
  });

  it("happens only in review", () => {
    for (const document of [
      written(),
      approved(),
      inReview(requestChanges(bo)),
    ]) {
      expectRejected(document, review(di), WrongStatus);
      expectRejected(document, requestChanges(di), WrongStatus);
    }
  });
});

describe("Post v1 approved at", () => {
  it("is cleared when the post is no longer approved", () => {
    expect(stateOf(approved()).approvedAt).toBe(AT);
    for (const step of [
      withdraw(),
      returnToReview,
      edit({ title: "New" }, bo),
      actions.archive({ by: bo, at: AT }),
    ]) {
      expect(stateOf(approved(step)).approvedAt).toBeNull();
    }
  });

  it("is set anew by the review that approves the post again", () => {
    const again = approved(returnToReview, review(bo, { at: time("11:00") }));
    expect(stateOf(again).approvedAt).toBe(time("11:00"));
  });
});

describe("Post v1 an open request for changes", () => {
  it("holds a post that others approved, until its reviewer approves", () => {
    const asked = inReview(
      review(cy),
      withdraw(),
      submit(),
      requestChanges(bo),
      submit(),
    );
    const byAda = applyTo(asked, review(ada));
    expect(statusOf(byAda)).toBe("IN_REVIEW");
    expect(approvalState(stateOf(byAda), rules())).toMatchObject({
      approved: false,
      missing: 0,
      changesRequestedBy: ["bo"],
    });
    expect(statusOf(applyTo(byAda, review(bo)))).toBe("APPROVED");
  });

  it("holds it where people may approve their own words, too", () => {
    const asked = inReview(requestChanges(bo), submit());
    const others = applyTo(
      asked,
      review(ada, { rules: own }),
      review(cy, { rules: own }),
    );
    expect(statusOf(others)).toBe("IN_REVIEW");
    expect(statusOf(applyTo(others, review(bo, { rules: own })))).toBe(
      "APPROVED",
    );
  });

  it("ends with the next edit, by anybody", () => {
    const edited = inReview(
      requestChanges(bo),
      edit({ body: "Shorter" }),
      submit(),
    );
    expect(statusOf(applyTo(edited, review(cy)))).toBe("APPROVED");
  });

  // The blog and X both publish the body and the cover.
  const toX = { ...teaser, text: null };
  const covered = [
    addPhoto,
    actions.setCover({ mediaId: "m1", by: ada, at: AT }),
    goTo(blog, toX),
  ];
  const editX = (change: { text?: string | null; mediaId?: string | null }) =>
    actions.editDestination({ channelId: "x", ...change, by: ada, at: AT });

  it.each([
    ["X gets the cover as its own media", [editX({ mediaId: "m1" })]],
    ["X gets the body as its own text", [editX({ text: "Text" })]],
    [
      "both are set and taken away again",
      [
        editX({ text: "Text", mediaId: "m1" }),
        editX({ text: null, mediaId: null }),
      ],
    ],
    [
      "all destinations are set at once",
      [goTo({ ...blog, mediaId: "m1" }, { ...toX, text: "Text" })],
    ],
  ])("stays when %s", (_, changes) => {
    const resubmitted = inReview(
      ...covered,
      requestChanges(cy),
      ...changes,
      submit(),
      review(bo),
    );
    expect(statusOf(resubmitted)).toBe("IN_REVIEW");
    expect(
      approvalState(stateOf(resubmitted), rules()).changesRequestedBy,
    ).toStrictEqual(["cy"]);
    expect(statusOf(applyTo(resubmitted, review(cy)))).toBe("APPROVED");
  });

  it.each([
    ["other media", [editX({ mediaId: null })]],
    ["another text", [editX({ text: "Shorter" })]],
    ["a new destination", [goTo(blog, toX, { ...toX, channelId: "bluesky" })]],
  ])("ends when a destination gets %s", (_, changes) => {
    // X has no media of its own and no cover to fall back on.
    const edited = inReview(
      addPhoto,
      goTo(blog, { ...toX, mediaId: "m1" }),
      requestChanges(cy),
      ...changes,
      submit(),
      review(bo),
    );
    expect(statusOf(edited)).toBe("APPROVED");
  });

  it("stays when a change touches no words", () => {
    const less = inReview(
      requestChanges(bo),
      edit({ title: "Hello" }),
      actions.removeDestination({ channelId: "x", by: ada, at: AT }),
      submit(),
      review(cy),
    );
    expect(statusOf(less)).toBe("IN_REVIEW");
  });

  it("doesn't count once its reviewer may no longer review", () => {
    const asked = inReview(requestChanges(bo), submit());
    const withoutBo = rules({ reviewers: [ada.id, cy.id] });
    expect(statusOf(applyTo(asked, review(cy, { rules: withoutBo })))).toBe(
      "APPROVED",
    );
  });

  it("never locks out a team of two", () => {
    const small = rules({ reviewers: [ada.id, bo.id] });
    const approve = (by: typeof ada) => review(by, { rules: small });
    // Both asked for changes, then nobody changed anything.
    const asked = inReview(
      requestChanges(ada),
      submit(),
      requestChanges(bo),
      submit(),
      approve(bo),
    );
    expect(statusOf(asked)).toBe("IN_REVIEW");
    expect(statusOf(applyTo(asked, approve(ada)))).toBe("APPROVED");
  });
});

describe("Post v1 withdraw", () => {
  it("takes a post out of review, or an approved one back, to a draft", () => {
    expect(statusOf(inReview(withdraw()))).toBe("DRAFT");
    expect(statusOf(approved(withdraw()))).toBe("DRAFT");
    expectRejected(written(), withdraw(), WrongStatus);
    expectRejected(inReview(requestChanges(bo)), withdraw(), WrongStatus);
  });
});

describe("Post v1 return to review", () => {
  it("keeps the revision, the approvals and says why", () => {
    const returned = approved(returnToReview);
    expect(stateOf(returned)).toMatchObject({
      status: "IN_REVIEW",
      contentRevision: 2,
      returnReason: "Two approvals are needed now",
    });
    expect(approvalState(stateOf(returned), two)).toMatchObject({
      count: 1,
      missing: 1,
    });
    // The author still can't be the second approver.
    expectRejected(returned, review(ada, { rules: two }), OwnWords);
    expect(
      stateOf(applyTo(returned, review(bo, { rules: two }))),
    ).toMatchObject({ status: "APPROVED", returnReason: null });
  });

  it("forgets the reason when the post is submitted anew", () => {
    const state = stateOf(approved(returnToReview, withdraw(), submit()));
    expect(state.returnReason).toBeNull();
  });

  it("needs an approved post", () => {
    expectRejected(inReview(), returnToReview, WrongStatus);
  });
});

describe("Post v1 who approved whose words", () => {
  const typo = edit({ title: "Hello!" }, bo);
  const missing = (document: ReturnType<typeof setUp>, under = rules()) =>
    approvalState(stateOf(document), under).missing;

  it("lets two people who both wrote approve each other", () => {
    const both = written(edit({ title: "Hi" }, bo), submit(), review(bo));
    expect(statusOf(both)).toBe("IN_REVIEW");
    expect(statusOf(applyTo(both, review(ada)))).toBe("APPROVED");
  });

  it("lets the author approve a colleague's fix of an approved post", () => {
    const fixed = approved(typo);
    expect(statusOf(applyTo(fixed, review(ada)))).toBe("APPROVED");
    // The same for a team of two.
    const small = rules({ reviewers: [ada.id, bo.id] });
    const post = inReview(review(bo, { rules: small }), typo);
    expect(statusOf(applyTo(post, review(ada, { rules: small })))).toBe(
      "APPROVED",
    );
  });

  it.each([
    [
      "addMedia",
      actions.addMedia({ ...photo, id: "m2", alt: "Paper", by: bo, at: AT }),
    ],
    ["removeMedia", actions.removeMedia({ id: "m1", by: bo, at: AT })],
    [
      "updateMedia",
      actions.updateMedia({ id: "m1", alt: "New", by: bo, at: AT }),
    ],
    ["setCover", actions.setCover({ mediaId: "m1", by: bo, at: AT })],
  ])("counts %s as a change by whoever made it", (_name, change) => {
    const changed = inReview(addPhoto, review(cy), change);
    expect(statusOf(changed)).toBe("IN_REVIEW");
    expectRejected(changed, review(bo), OwnWords);
    expect(statusOf(applyTo(changed, review(ada)))).toBe("APPROVED");
  });

  it("needs approval for all of somebody's words again after their next edit", () => {
    const again = approved(typo, edit({ body: "New" }));
    expect(statusOf(applyTo(again, review(ada)))).toBe("IN_REVIEW");
    expect(stateOf(again).contributors).toStrictEqual([
      { id: "ada", approvedBy: [] },
      { id: "bo", approvedBy: [] },
    ]);
  });

  it("never counts an earlier self-approval", () => {
    const fixed = inReview(review(ada, { rules: own }), typo);
    const byAda = applyTo(fixed, review(ada));
    expect(statusOf(byAda)).toBe("IN_REVIEW");
    for (const other of [bo, cy]) {
      expect(statusOf(applyTo(byAda, review(other)))).toBe("APPROVED");
    }
  });

  it("asks for two approvals of everybody's words when the rule goes to two", () => {
    const fixed = approved(
      typo,
      review(cy, { rules: two }),
      review(ada, { rules: two }),
    );
    // Ada's words have Cy's approval alone.
    expect(statusOf(fixed)).toBe("IN_REVIEW");
    expect(missing(fixed, two)).toBe(1);
    expect(statusOf(applyTo(fixed, review(bo, { rules: two })))).toBe(
      "APPROVED",
    );
    // Back at one, Ada may approve Bo's fix alone.
    expect(statusOf(approved(typo, review(ada)))).toBe("APPROVED");
  });

  it("drops the approval of somebody who may no longer review, until they may again", () => {
    const withoutCy = rules({ reviewers: [ada.id, bo.id, di.id] });
    const fixed = approved(typo, review(ada, { rules: withoutCy }));
    expect(statusOf(fixed)).toBe("IN_REVIEW");
    expect(missing(fixed, withoutCy)).toBe(1);
    expect(missing(fixed, rules())).toBe(0);
    expect(statusOf(applyTo(fixed, review(ada)))).toBe("APPROVED");
  });

  it("adds up approvals of the same words over two revisions", () => {
    const state = stateOf(
      inReview(review(cy, { rules: two }), typo, review(di, { rules: two })),
    );
    expect(state.contributors[0]).toStrictEqual({
      id: "ada",
      approvedBy: ["cy"],
    });
    // Only Bo's words lack one.
    expect(approvalState(state, two)).toMatchObject({
      missing: 1,
      blocked: ["bo"],
    });
  });

  it("takes back earlier approvals with a request for changes", () => {
    const refused = approved(
      typo,
      requestChanges(cy),
      edit({ title: "Hello." }, bo),
      submit(),
      review(ada),
    );
    expect(statusOf(refused)).toBe("IN_REVIEW");
    expect(stateOf(refused).contributors[0]?.approvedBy).toStrictEqual([]);
    expect(statusOf(applyTo(refused, review(di)))).toBe("APPROVED");
  });

  it("lets both approve again after a withdraw without a change", () => {
    const post = written(
      edit({ title: "Hi" }, bo),
      submit(),
      review(bo),
      review(ada),
      withdraw(),
      submit(),
    );
    expect(statusOf(post)).toBe("IN_REVIEW");
    expect(statusOf(applyTo(post, review(bo)))).toBe("APPROVED");
    expect(statusOf(applyTo(post, review(ada)))).toBe("APPROVED");
  });

  it("lets anybody go on once all words are covered", () => {
    const people = [ada.id, bo.id, cy.id];
    const three = rules({ requiredApprovals: 3, reviewers: people });
    const one = rules({ reviewers: people });
    // All three wrote and approved, which can't make three for anybody.
    const covered = written(
      edit({ title: "Hi" }, bo),
      edit({ excerpt: "Short" }, cy),
      submit(),
      review(ada, { rules: three }),
      review(bo, { rules: three }),
      review(cy, { rules: three }),
    );
    expect(statusOf(covered)).toBe("IN_REVIEW");
    // Then the rule goes down to one.
    for (const by of [ada, bo, cy]) {
      expect(statusOf(applyTo(covered, review(by, { rules: one })))).toBe(
        "APPROVED",
      );
    }
    expectRejected(covered, review(di, { rules: one }), NotAReviewer);
  });

  it("lets a sole author go on after a withdraw, on a colleague's approval", () => {
    const again = approved(withdraw(), submit());
    expect(statusOf(applyTo(again, review(ada)))).toBe("APPROVED");
    // Not when the colleague may no longer review.
    const withoutCy = rules({ reviewers: [ada.id, bo.id] });
    expectRejected(again, review(ada, { rules: withoutCy }), OwnWords);
  });

  it("isn't stuck when a post is edited after a withdraw or a return", () => {
    for (const step of [withdraw(), returnToReview]) {
      const post = inReview(review(bo), step, typo);
      const again = statusOf(post) === "DRAFT" ? applyTo(post, submit()) : post;
      expect(statusOf(applyTo(again, review(ada)))).toBe("APPROVED");
    }
  });
});
