import { describe, expect, it } from "vitest";
import {
  CommentNotFound,
  CommentRequired,
  DuplicateComment,
  WrongStatus,
} from "../errors.js";
import {
  actions,
  applyTo,
  approved,
  AT,
  bo,
  cy,
  expectRejected,
  inReview,
  publishing,
  record,
  requestChanges,
  schedule,
  setUp,
  stateOf,
  written,
} from "./helpers.js";

const comment = (id: string, text = "Nice") =>
  actions.addComment({ id, text, by: cy, at: AT });
const archive = actions.archive({ by: bo, at: AT });
const restore = actions.restore({ by: bo, at: AT });
const published = publishing(record("blog", "SENT"), record("x", "SENT"));

describe("Post v1 comments", () => {
  it("adds and removes one, and never raises the revision", () => {
    const document = approved(comment("c1"), comment("c2"));
    const state = stateOf(document);
    expect(state.comments[0]).toStrictEqual({
      id: "c1",
      author: cy,
      text: "Nice",
      at: AT,
    });
    expect(state).toMatchObject({ status: "APPROVED", contentRevision: 2 });
    const removed = applyTo(
      document,
      actions.removeComment({ id: "c1", by: cy, at: AT }),
    );
    expect(stateOf(removed).comments.map(({ id }) => id)).toStrictEqual(["c2"]);
    expect(stateOf(removed).contentRevision).toBe(2);
  });

  it("refuses a blank one, an id that is taken and one that isn't there", () => {
    expectRejected(setUp(), comment("c1", " \n"), CommentRequired);
    expectRejected(setUp(comment("c1")), comment("c1"), DuplicateComment);
    expectRejected(
      setUp(comment("c1")),
      actions.removeComment({ id: "no", by: cy, at: AT }),
      CommentNotFound,
    );
  });
});

describe("Post v1 archive", () => {
  it("takes the post away and clears its schedule", () => {
    for (const document of [
      written(schedule()),
      inReview(schedule()),
      inReview(requestChanges(bo), schedule()),
      approved(schedule()),
      published,
    ]) {
      expect(stateOf(applyTo(document, archive))).toMatchObject({
        status: "ARCHIVED",
        schedule: null,
      });
    }
  });

  it("restores a draft, or a published post that was online", () => {
    expect(stateOf(approved(archive, restore)).status).toBe("DRAFT");
    expect(stateOf(applyTo(published, archive, restore)).status).toBe(
      "PUBLISHED",
    );
  });

  it("waits for a round to end, and happens once", () => {
    expectRejected(publishing(), archive, WrongStatus);
    expectRejected(written(archive), archive, WrongStatus);
    expectRejected(written(), restore, WrongStatus);
  });
});
