import { describe, expect, it } from "vitest";
import {
  CommentNotFound,
  CommentRequired,
  DuplicateComment,
  NotYourComment,
  WrongStatus,
} from "../errors.js";
import {
  actions,
  apply,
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

describe("Post v1 one's own comment", () => {
  const removeOwn = (id: string, by: typeof cy) =>
    actions.removeOwnComment({ id, by, at: AT });

  it("is removed by whoever wrote it, in any status", () => {
    const action = removeOwn("c1", cy);
    expect(action.type).toBe("REMOVE_OWN_COMMENT");
    for (const document of [setUp(), approved(), published]) {
      const removed = applyTo(document, comment("c1"), comment("c2"), action);
      expect(stateOf(removed).comments.map(({ id }) => id)).toStrictEqual([
        "c2",
      ]);
      expect(stateOf(removed).status).toBe(stateOf(document).status);
    }
  });

  it("is refused for somebody else's, and for one that isn't there", () => {
    const document = setUp(comment("c1"));
    expectRejected(document, removeOwn("c1", bo), NotYourComment);
    expectRejected(document, removeOwn("no", cy), CommentNotFound);
    const next = apply(document, removeOwn("c1", bo));
    expect(next.operations.global.at(-1)?.error).toBe(
      "Somebody else wrote this comment.",
    );
    // An editor uses the other operation.
    applyTo(document, actions.removeComment({ id: "c1", by: bo, at: AT }));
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
