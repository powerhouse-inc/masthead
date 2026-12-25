import { describe, expect, it } from "vitest";
import { approvalState } from "../../approval.js";
import { destinationFingerprint, fingerprint } from "../../fingerprint.js";
import { MediaNotWanted } from "../errors.js";
import {
  actions,
  ada,
  addPhoto,
  applyTo,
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
  reviewX,
  rules,
  schedule,
  setUp,
  start,
  stateOf,
  submit,
  teaser,
} from "./helpers.js";

type Change = Omit<Parameters<typeof actions.editDestination>[0], "by" | "at">;
const editX = (change: Omit<Change, "channelId">) =>
  actions.editDestination({ channelId: "x", ...change, by: bo, at: AT });
const cover = actions.setCover({ mediaId: "m1", by: ada, at: AT });
const none = { ...teaser, withoutMedia: true };

/** The blog and X, both with the cover. */
const both = setUp(addPhoto, cover, goTo(blog, teaser), edit({ body: "Text" }));
const xOf = (document: typeof both) =>
  stateOf(document).destinations.find((d) => d.channelId === "x");
const hashes = (document: typeof both) => [
  fingerprint(stateOf(document)),
  destinationFingerprint(stateOf(document), "x"),
];

describe("a destination without media", () => {
  it("is off unless it is chosen", () => {
    expect(stateOf(both).destinations.map((d) => d.withoutMedia)).toStrictEqual(
      [false, false],
    );
  });

  it.each([
    ["editDestination", editX({ withoutMedia: true })],
    [
      "setDestinations",
      actions.setDestinations({ destinations: [blog, none], by: bo, at: AT }),
    ],
  ])("is set by %s, as one change of what goes out", (_, change) => {
    const changed = applyTo(both, change);
    expect(xOf(changed)).toMatchObject({ withoutMedia: true, mediaId: null });
    const state = stateOf(changed);
    expect(state.contentRevision).toBe(stateOf(both).contentRevision + 1);
    expect(state.contributors.map(({ id }) => id)).toStrictEqual(["ada", "bo"]);
    const [post, x] = hashes(both);
    expect(hashes(changed)[0]).not.toBe(post);
    expect(hashes(changed)[1]).not.toBe(x);
  });

  it("is kept when it is left out, and cleared by false", () => {
    const without = applyTo(both, editX({ withoutMedia: true }));
    for (const same of [
      editX({}),
      editX({ delayMinutes: 30 }),
      editX({ withoutMedia: true }),
      editX({ mediaId: null }),
      goTo(blog, teaser),
    ]) {
      const next = applyTo(without, same);
      expect(xOf(next)?.withoutMedia).toBe(true);
      expect(stateOf(next).contentRevision).toBe(
        stateOf(without).contentRevision,
      );
    }
    for (const back of [
      editX({ withoutMedia: false }),
      goTo(blog, { ...teaser, withoutMedia: false }),
    ]) {
      const next = applyTo(without, back);
      expect(xOf(next)?.withoutMedia).toBe(false);
      expect(stateOf(next).contentRevision).toBe(
        stateOf(without).contentRevision + 1,
      );
    }
  });

  it("is cleared by choosing an image", () => {
    const without = applyTo(both, editX({ withoutMedia: true }));
    for (const choose of [
      editX({ mediaId: "m1" }),
      goTo(blog, { ...teaser, mediaId: "m1" }),
    ]) {
      expect(xOf(applyTo(without, choose))).toMatchObject({
        mediaId: "m1",
        withoutMedia: false,
      });
    }
  });

  it("can't be had together with an image", () => {
    const own = applyTo(both, editX({ mediaId: "m1" }));
    for (const [document, step] of [
      [both, editX({ mediaId: "m1", withoutMedia: true })],
      [both, goTo(blog, { ...none, mediaId: "m1" })],
      // Its own image stays when the input leaves it out.
      [own, editX({ withoutMedia: true })],
      [own, goTo(blog, none)],
    ] as const) {
      expectRejected(document, step, MediaNotWanted);
    }
    const swapped = applyTo(own, editX({ mediaId: null, withoutMedia: true }));
    expect(xOf(swapped)).toMatchObject({ mediaId: null, withoutMedia: true });
  });

  it("takes back approvals and needs new ones", () => {
    const approved = inReview(addPhoto, cover, review(cy));
    const changed = applyTo(approved, editX({ withoutMedia: true }));
    expect(stateOf(changed).status).not.toBe("APPROVED");
    expect(approvalState(stateOf(changed), rules()).count).toBe(0);
  });

  it("counts as no change where there is nothing to leave out", () => {
    // What goes out is the same, so those who asked for changes still do.
    const resubmitted = inReview(
      requestChanges(cy),
      editX({ withoutMedia: true }),
      submit(),
      review(bo),
    );
    expect(
      approvalState(stateOf(resubmitted), rules()).changesRequestedBy,
    ).toStrictEqual(["cy"]);
  });

  const failed = publishing(record("blog", "SENT"), record("x", "FAILED"));

  it("is set and cleared on a refused destination, which needs approval", () => {
    const without = applyTo(failed, reopenX(bo, { withoutMedia: true }));
    const delivery = stateOf(without).deliveries[1];
    expect(delivery).toMatchObject({
      status: "NEEDS_APPROVAL",
      approved: false,
    });
    expect(delivery?.contributors.map(({ id }) => id)).toContain("bo");
    expect(xOf(without)?.withoutMedia).toBe(true);
    const sent = applyTo(without, reviewX(cy), record("x", "FAILED"));
    const back = applyTo(sent, reopenX(bo, { withoutMedia: false }));
    expect(xOf(back)?.withoutMedia).toBe(false);
  });

  it("is refused with an image on a refused destination too", () => {
    expectRejected(
      inReview(
        addPhoto,
        review(cy),
        schedule(),
        start(),
        record("x", "FAILED"),
      ),
      reopenX(bo, { mediaId: "m1", withoutMedia: true }),
      MediaNotWanted,
    );
  });
});
