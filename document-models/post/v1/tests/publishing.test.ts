import { describe, expect, it } from "vitest";
import { fingerprint } from "../../fingerprint.js";
import {
  AlreadyPublishing,
  ApprovedTooLate,
  DeliveriesMismatch,
  DestinationNeeded,
  InvalidDelivery,
  InvalidRules,
  LinkNotFilled,
  NotApproved,
  NotDue,
  NotOnBlog,
  NotScheduled,
  OtherText,
  TitleNeeded,
} from "../errors.js";
import {
  actions,
  ada,
  apply,
  applyTo,
  approved,
  AT,
  blog,
  bo,
  cy,
  edit,
  expectRejected,
  goTo,
  inReview,
  publishing,
  record,
  reopenX,
  requestChanges,
  review,
  rules,
  schedule,
  SLOT,
  start,
  stateOf,
  submit,
  takeOffBlog,
  teaser,
  time,
  withdraw,
} from "./helpers.js";

const two = rules({ requiredApprovals: 2 });
const ready = approved(schedule());
const url = "https://daily.example/hello";
const blogSent = record("blog", "SENT", { url });
const deliveryOf = (document: typeof ready, channelId: string) =>
  stateOf(document).deliveries.find((d) => d.channelId === channelId);

describe("Post v1 start publishing", () => {
  it("starts one delivery per destination and a new round", () => {
    expect(stateOf(ready).publishingStartedAt).toBeNull();
    const state = stateOf(applyTo(ready, start()));
    expect(state).toMatchObject({
      status: "PUBLISHING",
      publishRound: 1,
      publishingStartedAt: SLOT,
    });
    expect(state.deliveries).toStrictEqual(
      [
        { channelId: "blog", status: "QUEUED" },
        { channelId: "x", status: "WAITING" },
      ].map((delivery) => ({
        ...delivery,
        url: null,
        error: null,
        attempts: 0,
        at: SLOT,
        approved: true,
        contributors: [],
        reviews: [],
      })),
    );
  });

  it("happens once", () => {
    expectRejected(publishing(), start(), AlreadyPublishing);
    expectRejected(
      publishing(blogSent, record("x", "SKIPPED")),
      start(),
      AlreadyPublishing,
    );
  });

  it("needs an approved post", () => {
    for (const document of [
      inReview(schedule()),
      applyTo(ready, edit({ title: "New" }, bo)),
      applyTo(ready, withdraw()),
    ]) {
      expectRejected(document, start(), NotApproved);
    }
  });

  it("refuses to start with another text than the one that was read", () => {
    const read = { contentHash: fingerprint(stateOf(ready)) };
    const changed = applyTo(ready, edit({ title: "New" }, bo), review(cy));
    expect(stateOf(changed).status).toBe("APPROVED");
    expectRejected(changed, start(read), OtherText);
    expect(stateOf(applyTo(ready, start(read))).status).toBe("PUBLISHING");
  });

  it("starts after a place went and a delay changed, without a new approval", () => {
    const less = applyTo(
      ready,
      goTo({ ...teaser, delayMinutes: 90 }, blog),
      actions.removeDestination({ channelId: "x", by: bo, at: AT }),
      start({ deliveries: [{ channelId: "blog", status: "QUEUED" }] }),
    );
    expect(stateOf(less).status).toBe("PUBLISHING");
  });

  it("checks the approval against the rules of this moment", () => {
    for (const change of [
      { requiredApprovals: 2 },
      { reviewers: [ada.id, bo.id] },
    ]) {
      expectRejected(ready, start({ rules: rules(change) }), NotApproved);
    }
    const byAda = inReview(
      review(ada, { rules: rules({ allowSelfApproval: true }) }),
      schedule(),
    );
    expectRejected(byAda, start(), NotApproved);
    for (const requiredApprovals of [0, 6]) {
      expectRejected(
        ready,
        start({ rules: rules({ requiredApprovals }) }),
        InvalidRules,
      );
    }
  });

  it("waits for a reviewer who asked for changes and may review again", () => {
    const withoutBo = rules({ reviewers: [ada.id, cy.id] });
    const asked = inReview(
      requestChanges(bo),
      submit(),
      review(cy, { rules: withoutBo }),
      schedule(),
    );
    expectRejected(asked, start(), NotApproved);
    const messageOf = (document: typeof asked) =>
      apply(document, start()).operations.global.at(-1)?.error;
    expect(messageOf(asked)).toBe("A reviewer still asks for changes.");
    expect(messageOf(inReview(schedule()))).toBe(
      "The post isn't approved as it is now.",
    );
    expect(stateOf(applyTo(asked, start({ rules: withoutBo }))).status).toBe(
      "PUBLISHING",
    );
  });

  it("needs a schedule, and waits for its time", () => {
    expectRejected(approved(), start(), NotScheduled);
    expectRejected(ready, start({ at: time("11:59") }), NotDue);
    // The same moment in every form the scalar accepts.
    for (const at of ["2026-12-25T12:00:00Z", "2026-12-25T12:00:00.0Z"]) {
      expect(stateOf(applyTo(ready, start({ at }))).status).toBe("PUBLISHING");
    }
    expectRejected(
      approved(schedule("2026-12-25T12:00:00Z")),
      start({ at: "2026-12-25T11:59:59.999Z" }),
      NotDue,
    );
  });

  it("refuses a post that was approved after its slot", () => {
    const late = (at: string) => inReview(schedule(), review(cy, { at }));
    const start2 = start({ at: time("12:10") });
    expectRejected(late(time("12:05")), start2, ApprovedTooLate);
    expectRejected(late("2026-12-25T12:00:00.001Z"), start2, ApprovedTooLate);
    for (const at of [SLOT, "2026-12-25T12:00:00Z", time("11:59")]) {
      expect(stateOf(applyTo(late(at), start2)).status).toBe("PUBLISHING");
    }
  });

  it("refuses a post that became approved after its slot, whatever the count", () => {
    const at = time("12:10");
    const late = { at: time("12:05") };
    for (const post of [
      // Under one approval, Bo's would have been in time.
      inReview(
        schedule(),
        review(bo, { rules: two, at: time("11:00") }),
        review(cy, { rules: two, ...late }),
      ),
      // Cy's approval was in time, but Bo still wanted changes.
      inReview(
        schedule(),
        review(cy, { rules: two, at: time("11:00") }),
        requestChanges(bo, { at: time("11:30") }),
        submit(),
        review(bo, late),
      ),
      approved(
        schedule(),
        actions.returnToReview({ reason: "New rules", at: time("11:00") }),
        review(bo, late),
      ),
    ]) {
      expectRejected(post, start({ at }), ApprovedTooLate);
      const moved = applyTo(post, schedule(time("12:05")), start({ at }));
      expect(stateOf(moved).status).toBe("PUBLISHING");
    }
  });

  it("refuses an approval after the slot that the count needed, too", () => {
    // The clocks of two people may differ.
    const post = inReview(
      schedule(),
      review(bo, { rules: two, at: time("12:05") }),
      review(cy, { rules: two, at: time("11:59") }),
    );
    expect(stateOf(post).approvedAt).toBe(time("11:59"));
    expectRejected(post, start({ at: time("12:10") }), ApprovedTooLate);
  });

  it("keeps when the post was approved, also once it is archived", () => {
    const published = publishing(blogSent, record("x", "SENT"));
    const archived = applyTo(published, actions.archive({ by: bo, at: SLOT }));
    for (const document of [publishing(), published, archived]) {
      expect(stateOf(document).approvedAt).toBe(AT);
    }
  });

  it("needs exactly one delivery for each destination", () => {
    const queued = (channelId: string) =>
      ({ channelId, status: "QUEUED" }) as const;
    for (const deliveries of [
      [],
      [queued("blog")],
      [queued("blog"), queued("blog")],
      [queued("blog"), queued("x"), queued("x")],
      [queued("blog"), queued("other")],
      [queued("blog"), queued("x"), queued("other")],
    ]) {
      expectRejected(ready, start({ deliveries }), DeliveriesMismatch);
    }
  });

  it("starts a delivery as queued, waiting, or failed with an error", () => {
    const blogAs = (delivery: object) =>
      start({
        deliveries: [
          { channelId: "blog", status: "QUEUED", ...delivery },
          { channelId: "x", status: "WAITING" },
        ],
      });
    const failed = applyTo(
      ready,
      blogAs({ status: "FAILED", error: "The channel is off" }),
    );
    expect(deliveryOf(failed, "blog")).toMatchObject({
      status: "FAILED",
      error: "The channel is off",
    });
    for (const delivery of [
      { status: "FAILED" },
      { status: "FAILED", error: " " },
      { status: "SENDING" },
      { status: "SENT" },
      { status: "UNCLEAR" },
      { status: "NEEDS_ACTION" },
      { status: "NEEDS_APPROVAL" },
      { status: "SKIPPED" },
      // Only a teaser or a copy has something to wait for.
      { status: "WAITING" },
    ]) {
      expectRejected(ready, blogAs(delivery), InvalidDelivery);
    }
  });

  it("says what is wrong with a first delivery", () => {
    const messageFor = (status: "SENT" | "FAILED", error?: string) => {
      const x = { channelId: "x", status: "WAITING" } as const;
      const deliveries = [{ channelId: "blog", status, error }, x];
      const next = apply(ready, start({ deliveries }));
      return next.operations.global.at(-1)?.error;
    };
    expect(messageFor("SENT", "Late")).toBe(
      "The delivery to blog can't start as SENT.",
    );
    expect(messageFor("FAILED")).toBe(
      "The delivery to blog starts as FAILED, so it needs an error.",
    );
  });

  it("never lets a post that stands on its own wait", () => {
    const post = { ...teaser, role: "POST", text: "Hello" } as const;
    const beside = inReview(goTo(blog, post), review(cy), schedule());
    expectRejected(beside, start(), InvalidDelivery);
    const queued = start({
      deliveries: [
        { channelId: "blog", status: "QUEUED" },
        { channelId: "x", status: "QUEUED" },
      ],
    });
    expectRejected(
      applyTo(beside, queued),
      record("x", "WAITING"),
      InvalidDelivery,
    );
  });

  it("refuses a post that was made incomplete after it was submitted", () => {
    const remove = (channelId: string) =>
      actions.removeDestination({ channelId, by: bo, at: AT });
    // Without a destination nothing would ever end the round.
    expectRejected(
      applyTo(ready, remove("x"), remove("blog")),
      start({ deliveries: [] }),
      DestinationNeeded,
    );
    expectRejected(
      applyTo(ready, edit({ title: "" }, bo), review(cy)),
      start(),
      TitleNeeded,
    );
    expectRejected(
      applyTo(ready, edit({ body: "Read {link}" }, bo), review(cy)),
      start(),
      LinkNotFilled,
    );
  });
});

describe("Post v1 take off the blog", () => {
  it("cancels what still waits for the blog, and ends the round", () => {
    const sent = publishing(blogSent);
    const state = stateOf(applyTo(sent, takeOffBlog));
    expect(state).toMatchObject({
      offBlogAt: SLOT,
      status: "PUBLISHED",
      publishedAt: SLOT,
    });
    expect(state.deliveries).toMatchObject([
      { channelId: "blog", status: "SENT", url },
      { channelId: "x", status: "SKIPPED" },
    ]);
  });

  it("cancels every teaser and copy that hasn't gone out", () => {
    for (const cancelled of [
      publishing(blogSent, record("x", "QUEUED")),
      publishing(blogSent, record("x", "FAILED", { error: "Too long" })),
      publishing(blogSent, record("x", "NEEDS_ACTION")),
      publishing(
        blogSent,
        record("x", "FAILED"),
        reopenX(bo, { text: "Short: {link}" }),
      ),
      inReview(
        goTo(blog, { ...teaser, role: "COPY" }),
        review(cy),
        schedule(),
        start(),
        blogSent,
      ),
    ]) {
      const state = stateOf(applyTo(cancelled, takeOffBlog));
      expect(state.status).toBe("PUBLISHED");
      expect(state.deliveries[1]).toMatchObject({
        status: "SKIPPED",
        error: null,
      });
    }
  });

  it("keeps a teaser that may be out there", () => {
    for (const status of ["SENDING", "UNCLEAR"] as const) {
      const state = stateOf(
        publishing(blogSent, record("x", status), takeOffBlog),
      );
      expect(state.status).toBe("PUBLISHING");
      expect(state.deliveries[1]?.status).toBe(status);
    }
    const sent = publishing(blogSent, record("x", "SENT"), takeOffBlog);
    expect(stateOf(sent).deliveries[1]?.status).toBe("SENT");
  });

  it("leaves teasers and posts alone that don't wait for the blog", () => {
    const main = { ...teaser, role: "MAIN", text: "Full" } as const;
    const post = { ...teaser, role: "POST", text: "Hello" } as const;
    const copy = { ...blog, role: "COPY" } as const;
    const onX = { ...teaser, channelId: "bluesky" };
    const elsewhere = inReview(
      goTo(main, copy, onX),
      review(cy),
      schedule(),
      start({
        deliveries: [
          { channelId: "x", status: "QUEUED" },
          { channelId: "blog", status: "QUEUED" },
          { channelId: "bluesky", status: "WAITING" },
        ],
      }),
      blogSent,
      takeOffBlog,
    );
    expect(deliveryOf(elsewhere, "bluesky")?.status).toBe("WAITING");
    for (const status of ["QUEUED", "FAILED", "NEEDS_ACTION"] as const) {
      const beside = inReview(
        goTo(blog, post, onX),
        review(cy),
        schedule(),
        start({
          deliveries: [
            { channelId: "blog", status: "QUEUED" },
            { channelId: "x", status: "QUEUED" },
            { channelId: "bluesky", status: "WAITING" },
          ],
        }),
        blogSent,
        record("x", status),
        takeOffBlog,
      );
      expect(deliveryOf(beside, "x")?.status).toBe(status);
      expect(deliveryOf(beside, "bluesky")?.status).toBe("SKIPPED");
    }
  });

  it("keeps when the post was published", () => {
    const state = stateOf(
      publishing(
        blogSent,
        record("x", "SENT", { at: time("12:30") }),
        actions.takeOffBlog({ by: bo, at: time("15:00") }),
      ),
    );
    expect(state).toMatchObject({
      status: "PUBLISHED",
      publishedAt: time("12:30"),
      offBlogAt: time("15:00"),
    });
  });

  it("needs a post that is on the blog", () => {
    for (const document of [
      ready,
      publishing(),
      publishing(record("blog", "UNCLEAR")),
      publishing(blogSent, takeOffBlog),
    ]) {
      expectRejected(document, takeOffBlog, NotOnBlog);
    }
  });
});
