import { describe, expect, it } from "vitest";
import { approvalState, destinationApprovalState } from "../../approval.js";
import { destinationFingerprint } from "../../fingerprint.js";
import {
  CommentRequired,
  DeliveryFinal,
  DeliveryNotApproved,
  DeliveryNotFound,
  Frozen,
  InvalidDelivery,
  InvalidRules,
  LinkNotFilled,
  MediaNotFound,
  NotAReviewer,
  NotFailed,
  NothingToReview,
  OtherText,
  OwnWords,
  TextNeeded,
  WrongStatus,
} from "../errors.js";
import {
  actions,
  ada,
  addPhoto,
  applyTo,
  approved,
  AT,
  bo,
  cy,
  di,
  edit,
  expectRejected,
  goTo,
  blog,
  inReview,
  publishing,
  record,
  reopenX,
  review,
  reviewX,
  rules,
  schedule,
  SLOT,
  start,
  stateOf,
  submit,
  teaser,
  time,
} from "./helpers.js";

type PostDocument = ReturnType<typeof publishing>;
const url = "https://daily.example/hello";
const blogSent = record("blog", "SENT", { url });
const x = (document: PostDocument) => stateOf(document).deliveries[1];
const approvalOfX = (document: PostDocument) =>
  destinationApprovalState(stateOf(document), x(document), rules());
const xHash = (document: PostDocument) =>
  destinationFingerprint(stateOf(document), "x");
const statusOf = (document: PostDocument) => stateOf(document).status;
const two = rules({ requiredApprovals: 2 });
const own = rules({ allowSelfApproval: true });

/** The blog is out, and X refused its text. */
const failed = publishing(
  blogSent,
  record("x", "FAILED", { error: "Too long" }),
);
/** Bo shortened X's text. */
const reopened = applyTo(failed, reopenX(bo, { text: "Short: {link}" }));
const requestX = (by = cy) =>
  reviewX(by, { verdict: "REQUEST_CHANGES", comment: "Not this" });

describe("Post v1 deliveries", () => {
  it("records how a delivery went", () => {
    const sending = publishing(
      record("blog", "SENDING", { at: time("12:01") }),
      record("blog", "FAILED", {
        error: "Rate limit",
        attempts: 2,
        at: time("12:02"),
      }),
    );
    expect(stateOf(sending).deliveries[0]).toMatchObject({
      status: "FAILED",
      error: "Rate limit",
      attempts: 2,
      at: time("12:02"),
    });
    const sent = applyTo(
      sending,
      record("blog", "SENT", { url, attempts: 3, at: time("12:05") }),
    );
    expect(stateOf(sent).deliveries[0]).toMatchObject({
      status: "SENT",
      url,
      error: null,
      attempts: 3,
      at: time("12:05"),
    });
    expect(statusOf(sent)).toBe("PUBLISHING");
  });

  it("lets a person record one, too", () => {
    const unclear = publishing(record("blog", "UNCLEAR"));
    const sent = applyTo(unclear, record("blog", "SENT", { url, by: bo }));
    expect(stateOf(sent).deliveries[0]?.status).toBe("SENT");
  });

  it("publishes the post once everything is sent or skipped", () => {
    for (const last of ["SENT", "SKIPPED"] as const) {
      const state = stateOf(
        publishing(blogSent, record("x", last, { at: time("12:30") })),
      );
      expect(state).toMatchObject({
        status: "PUBLISHED",
        publishedAt: time("12:30"),
      });
    }
  });

  it("says of a draft what may be out of it, until it is submitted again", () => {
    const draft = publishing(
      record("x", "SKIPPED", { error: "It may be out on X." }),
      record("blog", "SKIPPED"),
    );
    expect(stateOf(draft)).toMatchObject({
      ...{ status: "DRAFT", returnReason: "It may be out on X." },
    });
    const again = applyTo(draft, actions.submit({ by: ada, at: AT }));
    expect(stateOf(again).returnReason).toBeNull();
  });

  it("goes back to a draft when everything was skipped", () => {
    const state = stateOf(
      publishing(record("x", "SKIPPED"), record("blog", "SKIPPED")),
    );
    expect(state).toMatchObject({
      status: "DRAFT",
      returnReason: null,
      schedule: null,
      deliveries: [],
      publishedAt: null,
      publishingStartedAt: null,
      approvedAt: null,
      publishRound: 1,
      contentRevision: 2,
    });
    // The approval still holds for the unchanged text.
    expect(approvalState(state, rules()).approved).toBe(true);
  });

  it("counts a second round up, which starts anew", () => {
    const again = publishing(
      record("x", "SKIPPED"),
      record("blog", "SKIPPED"),
      submit(),
      review(cy),
      schedule(),
      start({ at: time("13:00") }),
    );
    expect(stateOf(again)).toMatchObject({
      publishRound: 2,
      publishingStartedAt: time("13:00"),
    });
  });

  it("keeps when publishing started, whatever happens to a delivery", () => {
    const later = { at: time("12:40") };
    const post = publishing(
      record("x", "FAILED", later),
      record("x", "QUEUED", later),
      record("x", "SENT", later),
      record("blog", "SENT", { url, ...later }),
    );
    expect(stateOf(post)).toMatchObject({
      status: "PUBLISHED",
      publishingStartedAt: SLOT,
    });
  });

  it("keeps what was sent or skipped", () => {
    expectRejected(failed, record("blog", "QUEUED"), DeliveryFinal);
    expectRejected(
      publishing(record("x", "SKIPPED")),
      record("x", "SENT"),
      DeliveryFinal,
    );
    const published = publishing(blogSent, record("x", "SENT"));
    expectRejected(published, record("x", "SKIPPED"), DeliveryFinal);
  });

  it("refuses what it can't record", () => {
    expectRejected(publishing(), record("no", "SENT"), DeliveryNotFound);
    expectRejected(approved(), record("blog", "SENT"), WrongStatus);
    // Only a changed text needs approval.
    expectRejected(
      publishing(),
      record("x", "NEEDS_APPROVAL"),
      InvalidDelivery,
    );
  });
});

describe("Post v1 a skipped main post", () => {
  const skipBlog = record("blog", "SKIPPED", { at: time("12:40") });
  /** The blog as the main place, X in the given role, and a plain post. */
  const beside = (
    role: "TEASER" | "COPY",
    status: "WAITING" | "QUEUED" = "WAITING",
  ) =>
    inReview(
      goTo(
        blog,
        { ...teaser, role },
        { channelId: "news", role: "POST", text: "Hello", delayMinutes: 0 },
      ),
      review(cy),
      schedule(),
      start({
        deliveries: [
          { channelId: "blog", status: "QUEUED" },
          { channelId: "x", status },
          { channelId: "news", status: "QUEUED" },
        ],
      }),
    );
  const reopen = [
    record("x", "FAILED", { error: "Too long" }),
    reopenX(bo, { text: "Short: {link}" }),
  ];

  it("takes every teaser along that hasn't gone out", () => {
    for (const steps of [
      [],
      [record("x", "QUEUED")],
      [record("x", "FAILED", { error: "Too long" })],
      [record("x", "NEEDS_ACTION")],
      reopen,
    ]) {
      const post = applyTo(beside("TEASER"), ...steps, skipBlog);
      expect(x(post)).toMatchObject({
        status: "SKIPPED",
        error: null,
        at: time("12:40"),
      });
    }
  });

  it("takes only those copies along that wait for its link", () => {
    expect(x(applyTo(beside("COPY"), skipBlog)).status).toBe("SKIPPED");
    for (const steps of [
      [],
      [record("x", "FAILED", { error: "Too long" })],
      [record("x", "NEEDS_ACTION")],
      reopen,
    ]) {
      const before = applyTo(beside("COPY", "QUEUED"), ...steps);
      expect(x(applyTo(before, skipBlog))).toStrictEqual(x(before));
    }
  });

  it("keeps what may be out there", () => {
    for (const role of ["TEASER", "COPY"] as const) {
      for (const status of ["SENDING", "UNCLEAR", "SENT"] as const) {
        const post = applyTo(beside(role), record("x", status), skipBlog);
        expect(x(post).status).toBe(status);
      }
    }
  });

  it("leaves posts on their own alone", () => {
    const news = (document: PostDocument) => stateOf(document).deliveries[2];
    for (const status of ["QUEUED", "FAILED", "NEEDS_ACTION"] as const) {
      const before = applyTo(beside("TEASER"), record("news", status));
      expect(news(applyTo(before, skipBlog))).toStrictEqual(news(before));
    }
  });

  it("publishes the post if something was sent, and else gives a draft", () => {
    const sent = applyTo(beside("TEASER"), record("news", "SENT"), skipBlog);
    expect(stateOf(sent)).toMatchObject({
      status: "PUBLISHED",
      publishedAt: time("12:40"),
    });
    expect(stateOf(publishing(skipBlog))).toMatchObject({
      status: "DRAFT",
      deliveries: [],
    });
    // The text that nobody approved needs approval in the draft, too.
    const reopenedFirst = publishing(...reopen, skipBlog);
    expect(statusOf(reopenedFirst)).toBe("DRAFT");
    expect(approvalState(stateOf(reopenedFirst), rules()).approved).toBe(false);
  });

  it("happens only when the main post is skipped", () => {
    const others = applyTo(
      beside("TEASER"),
      record("news", "SKIPPED"),
      record("blog", "FAILED", { error: "Rate limit" }),
    );
    expect(x(others).status).toBe("WAITING");
    const post = applyTo(beside("COPY"), record("x", "SKIPPED"));
    expect(stateOf(post).deliveries.map(({ status }) => status)).toStrictEqual([
      "QUEUED",
      "SKIPPED",
      "QUEUED",
    ]);
  });
});

describe("Post v1 reopen a destination", () => {
  it("changes that one text, which then needs approval", () => {
    const { destinations, deliveries, ...rest } = stateOf(reopened);
    const before = stateOf(failed);
    expect(destinations).toStrictEqual([
      before.destinations[0],
      { ...before.destinations[1], text: "Short: {link}" },
    ]);
    expect(deliveries).toStrictEqual([
      before.deliveries[0],
      {
        ...before.deliveries[1],
        status: "NEEDS_APPROVAL",
        approved: false,
        contributors: [
          { id: "ada", approvedBy: ["cy"] },
          { id: "bo", approvedBy: [] },
        ],
      },
    ]);
    expect(rest).toMatchObject({
      status: "PUBLISHING",
      contentRevision: before.contentRevision,
      contributors: before.contributors,
    });
  });

  it("happens only to a failed delivery", () => {
    const reopen = reopenX(bo, { text: "New" });
    for (const status of ["QUEUED", "SENDING", "UNCLEAR"] as const) {
      expectRejected(publishing(record("x", status)), reopen, NotFailed);
    }
    expectRejected(reopened, reopen, NotFailed);
    expectRejected(publishing(record("x", "SKIPPED")), reopen, NotFailed);
    expectRejected(approved(), reopen, WrongStatus);
  });

  it("refuses missing media, and {link} where nothing fills it", () => {
    expectRejected(failed, reopenX(bo, { mediaId: "no" }), MediaNotFound);
    const post = { ...teaser, role: "POST", text: "Hello" } as const;
    const beside = inReview(
      goTo(blog, post),
      review(cy),
      schedule(),
      start({
        deliveries: [
          { channelId: "blog", status: "QUEUED" },
          { channelId: "x", status: "FAILED", error: "The channel is off" },
        ],
      }),
    );
    expectRejected(beside, reopenX(bo, { text: "Read {link}" }), LinkNotFilled);
  });

  it("refuses to be left without text, also by the post's body", () => {
    const blogFull = { ...blog, text: "Full" } as const;
    const queued = [
      { channelId: "blog", status: "QUEUED" },
      { channelId: "x", status: "FAILED", error: "The channel is off" },
    ] as const;
    const failedWith = (body: string) =>
      inReview(
        goTo(blogFull, teaser),
        edit({ body }),
        review(cy),
        schedule(),
        start({ deliveries: [...queued] }),
      );
    for (const text of [null, "", " \n"]) {
      for (const body of ["", "  "]) {
        expectRejected(failedWith(body), reopenX(bo, { text }), TextNeeded);
      }
      // The body takes its place.
      const reset = applyTo(failedWith("Body"), reopenX(bo, { text }));
      expect(x(reset).status).toBe("NEEDS_APPROVAL");
      expect(stateOf(reset).destinations[1]?.text).toBeNull();
    }
    const kept = applyTo(failedWith(""), reopenX(bo, { mediaId: null }));
    expect(x(kept).status).toBe("NEEDS_APPROVAL");
  });

  it("goes out only after approval", () => {
    for (const status of [
      "QUEUED",
      "WAITING",
      "SENDING",
      "SENT",
      "FAILED",
      "UNCLEAR",
      "NEEDS_ACTION",
    ] as const) {
      expectRejected(reopened, record("x", status), DeliveryNotApproved);
    }
    const queued = applyTo(reopened, reviewX(cy));
    expect(x(queued)).toMatchObject({
      status: "QUEUED",
      approved: true,
      error: null,
    });
    expect(statusOf(applyTo(queued, record("x", "SENT")))).toBe("PUBLISHED");
  });

  it("can be skipped instead", () => {
    expect(statusOf(applyTo(reopened, record("x", "SKIPPED")))).toBe(
      "PUBLISHED",
    );
  });

  it("fails again when changes are requested, and can't be sent then", () => {
    expectRejected(
      reopened,
      reviewX(cy, { verdict: "REQUEST_CHANGES" }),
      CommentRequired,
    );
    const refused = applyTo(reopened, requestX());
    expect(x(refused)).toMatchObject({
      status: "FAILED",
      approved: false,
      // Why it failed now, instead of what the channel said before.
      error: "Not this",
    });
    expect(x(refused).reviews).toStrictEqual([
      {
        reviewer: cy,
        verdict: "REQUEST_CHANGES",
        comment: "Not this",
        contentHash: xHash(refused),
        at: SLOT,
      },
    ]);
    expectRejected(refused, record("x", "QUEUED"), DeliveryNotApproved);
    expectRejected(refused, reviewX(di), NothingToReview);
    // Another change starts over, and the request took Cy's approval back.
    const again = applyTo(refused, reopenX(bo, { text: "Shorter: {link}" }));
    expect(x(again)).toMatchObject({
      status: "NEEDS_APPROVAL",
      reviews: [],
      contributors: [
        { id: "ada", approvedBy: [] },
        { id: "bo", approvedBy: [] },
      ],
    });
  });

  it("waits for a reviewer who asked for changes when it is reopened unchanged", () => {
    const refused = applyTo(reopened, requestX());
    const text = "Short: {link}";
    for (const same of [{}, { text, mediaId: null }]) {
      const again = applyTo(refused, reopenX(bo, same));
      const byAda = applyTo(again, reviewX(ada), reviewX(di));
      expect(x(byAda)).toMatchObject({
        status: "NEEDS_APPROVAL",
        approved: false,
      });
      expect(approvalOfX(byAda)).toMatchObject({
        missing: 0,
        changesRequestedBy: ["cy"],
      });
      expect(x(applyTo(byAda, reviewX(cy))).status).toBe("QUEUED");
      // Not while Cy may not review.
      const withoutCy = {
        rules: rules({ reviewers: [ada.id, bo.id, di.id] }),
      };
      const others = applyTo(
        again,
        reviewX(ada, withoutCy),
        reviewX(di, withoutCy),
      );
      expect(x(others).status).toBe("QUEUED");
    }
    const changed = applyTo(
      refused,
      reopenX(bo, { text: "New: {link}" }),
      reviewX(ada),
      reviewX(di),
    );
    expect(x(changed).status).toBe("QUEUED");
  });

  it("takes the post's own text or cover, given by name, as no change", () => {
    const withCover = inReview(
      addPhoto,
      actions.setCover({ mediaId: "m1", by: ada, at: AT }),
      goTo(blog, { ...teaser, text: null }),
      review(cy),
      schedule(),
      start(),
      record("x", "FAILED"),
      reopenX(bo, {}),
      requestX(),
      reopenX(bo, { text: "Text", mediaId: "m1" }),
      reviewX(ada),
      reviewX(di),
    );
    expect(x(withCover).status).toBe("NEEDS_APPROVAL");
    expect(approvalOfX(withCover)).toMatchObject({
      missing: 0,
      changesRequestedBy: ["cy"],
    });
  });

  it("refuses a verdict on another text than the current one", () => {
    const read = { contentHash: xHash(reopened) };
    const again = applyTo(
      reopened,
      requestX(),
      reopenX(bo, { text: "Shorter: {link}" }),
    );
    expectRejected(again, reviewX(ada, read), OtherText);
    expectRejected(
      again,
      reviewX(ada, { ...read, verdict: "REQUEST_CHANGES", comment: "No" }),
      OtherText,
    );
    // Nor is the hash of the whole post one of X.
    const post = { contentHash: stateOf(reopened).reviews[0]?.contentHash };
    expectRejected(reopened, reviewX(ada, post), OtherText);
    expect(x(applyTo(reopened, reviewX(ada, read))).status).toBe("QUEUED");
  });

  it("starts from the post's approvals for a second destination, too", () => {
    const bluesky = { ...teaser, channelId: "bluesky" };
    const both = inReview(
      goTo(blog, teaser, bluesky),
      review(cy),
      schedule(),
      start({
        deliveries: [
          { channelId: "blog", status: "QUEUED" },
          { channelId: "x", status: "FAILED", error: "Too long" },
          { channelId: "bluesky", status: "FAILED", error: "Too long" },
        ],
      }),
      reopenX(bo, { text: "Short: {link}" }),
      actions.reopenDestination({
        channelId: "bluesky",
        text: "Shorter: {link}",
        by: bo,
        at: SLOT,
      }),
    );
    expect(stateOf(both).deliveries[2]?.contributors).toStrictEqual([
      { id: "ada", approvedBy: ["cy"] },
      { id: "bo", approvedBy: [] },
    ]);
  });

  it("needs as many approvals as a post", () => {
    const one = applyTo(reopened, reviewX(cy, { rules: two }));
    expect(x(one).status).toBe("NEEDS_APPROVAL");
    // Cy's two approvals of Ada's words are one person's.
    const both = applyTo(one, reviewX(ada, { rules: two }));
    expect(x(both).status).toBe("NEEDS_APPROVAL");
    expect(x(applyTo(both, reviewX(di, { rules: two }))).status).toBe("QUEUED");
  });

  it("follows the same rules about who may approve", () => {
    expectRejected(reopened, reviewX(bo), OwnWords);
    expect(x(applyTo(reopened, reviewX(bo, { rules: own }))).status).toBe(
      "QUEUED",
    );
    expect(x(applyTo(reopened, reviewX(ada))).status).toBe("QUEUED");
    const withoutCy = rules({ reviewers: [ada.id, bo.id, di.id] });
    expectRejected(reopened, reviewX(cy, { rules: withoutCy }), NotAReviewer);
    expectRejected(
      reopened,
      reviewX(cy, { rules: rules({ requiredApprovals: 0 }) }),
      InvalidRules,
    );
    expectRejected(failed, reviewX(cy), NothingToReview);
  });

  it("doesn't let a self-approval cover the author's words in it", () => {
    const byAda = inReview(
      review(ada, { rules: own }),
      schedule(),
      start({ rules: own }),
      blogSent,
      record("x", "FAILED"),
      reopenX(bo, { text: "Short: {link}" }),
    );
    const approvedByAda = applyTo(byAda, reviewX(ada));
    expect(x(approvedByAda).status).toBe("NEEDS_APPROVAL");
    expect(x(applyTo(approvedByAda, reviewX(bo))).status).toBe("QUEUED");
  });

  it("keeps everybody's words in mind over several changes", () => {
    // Bo's change was asked back, then Ada changed it, too.
    const again = applyTo(
      reopened,
      requestX(),
      reopenX(ada, { text: "Mine: {link}" }),
    );
    const byAda = applyTo(again, reviewX(ada));
    expect(x(byAda).status).toBe("NEEDS_APPROVAL");
    expect(x(applyTo(byAda, reviewX(bo))).status).toBe("QUEUED");
  });

  it("lets anybody go on once all words are covered", () => {
    const people = [ada.id, bo.id, cy.id];
    const three = rules({ requiredApprovals: 3, reviewers: people });
    const one = rules({ reviewers: people });
    const covered = applyTo(
      reopened,
      requestX(cy),
      reopenX(cy, { text: "Two: {link}" }),
      requestX(bo),
      reopenX(ada, { text: "Three: {link}" }),
      reviewX(ada, { rules: three }),
      reviewX(bo, { rules: three }),
      reviewX(cy, { rules: three }),
    );
    expect(x(covered).status).toBe("NEEDS_APPROVAL");
    for (const by of [ada, bo, cy]) {
      const released = applyTo(covered, reviewX(by, { rules: one }));
      expect(x(released).status).toBe("QUEUED");
    }
    expectRejected(covered, reviewX(di, { rules: one }), NotAReviewer);
  });

  it("needs approval for every change of the round again after the next one", () => {
    const second = applyTo(
      reopened,
      reviewX(ada),
      record("x", "FAILED"),
      reopenX(ada, { text: "Mine: {link}" }),
      reviewX(bo),
    );
    expect(x(second).status).toBe("NEEDS_APPROVAL");
    expect(x(applyTo(second, reviewX(ada))).status).toBe("QUEUED");
  });

  it("keeps a request for changes in mind for the rest of the round", () => {
    // Bo approved Ada's alt text with the post, and refused it on X.
    const withPhoto = inReview(
      addPhoto,
      review(bo),
      schedule(),
      start(),
      record("x", "FAILED"),
      reopenX(ada, { mediaId: "m1" }),
      requestX(bo),
    );
    const without = applyTo(
      withPhoto,
      reopenX(bo, { text: "Mine: {link}", mediaId: null }),
      reviewX(bo),
      reviewX(ada),
      record("x", "FAILED"),
    );
    // Bo approved X without the photo, which says nothing about the photo.
    const back = applyTo(without, reopenX(bo, { mediaId: "m1" }), reviewX(ada));
    expect(x(back).status).toBe("NEEDS_APPROVAL");
    expect(x(applyTo(back, reviewX(bo))).status).toBe("QUEUED");
  });

  it("asks who approved the post's own words when a change brings them to X", () => {
    // Under one approval, Cy approved the post. On X, Bo's and Di's changes
    // were approved by Di and Bo, who never approved Ada's body.
    const changedTwice = applyTo(
      reopened,
      reviewX(di),
      record("x", "FAILED"),
      reopenX(di, { text: "Mine: {link}" }),
      reviewX(bo),
      reviewX(di),
      record("x", "FAILED"),
    );
    const body = applyTo(changedTwice, reopenX(di, { text: null }));
    expect(x(body).contributors[0]).toStrictEqual({
      id: "ada",
      approvedBy: ["cy"],
    });
    const three = rules({ requiredApprovals: 3 });
    const byOthers = applyTo(
      body,
      reviewX(ada, { rules: three }),
      reviewX(cy, { rules: three }),
      reviewX(bo, { rules: three }),
    );
    expect(x(byOthers).status).toBe("NEEDS_APPROVAL");
  });

  it("asks for approval anew when a changed text ends up in the draft", () => {
    const back = publishing(
      record("x", "FAILED"),
      reopenX(bo, { text: "Short: {link}" }),
      record("x", "SKIPPED"),
      record("blog", "SKIPPED"),
    );
    const state = stateOf(back);
    expect(state).toMatchObject({
      status: "DRAFT",
      contentRevision: 3,
      contributors: [
        { id: "ada", approvedBy: ["cy"] },
        { id: "bo", approvedBy: [] },
      ],
    });
    expect(approvalState(state, rules()).approved).toBe(false);
    expectRejected(applyTo(back, submit()), review(bo), OwnWords);
  });

  it("keeps only approvals that hold for the post and the destination", () => {
    const back = approved(
      edit({ title: "Hello!" }, bo),
      review(ada),
      schedule(),
      start(),
      record("x", "FAILED"),
      reopenX(bo, { text: "Short: {link}" }),
      requestX(),
      record("x", "SKIPPED"),
      record("blog", "SKIPPED"),
    );
    expect(stateOf(back).contributors).toStrictEqual([
      // Cy took the approval back on X.
      { id: "ada", approvedBy: [] },
      { id: "bo", approvedBy: [] },
    ]);
  });
});

describe("Post v1 frozen", () => {
  it("refuses an edit from the moment publishing starts", () => {
    for (const document of [
      publishing(),
      publishing(blogSent, record("x", "SENT")),
    ]) {
      expectRejected(document, edit({ title: "New" }), Frozen);
    }
  });
});
