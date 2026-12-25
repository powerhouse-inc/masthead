import { describe, expect, it } from "vitest";
import * as errors from "../errors.js";
import {
  actionOf,
  actions,
  ada,
  addPhoto,
  apply,
  applyTo,
  AT,
  bo,
  blog,
  cy,
  di,
  edit,
  expectRejected,
  goTo,
  photo,
  type PostDocument,
  record,
  reopenX,
  requestChanges,
  review,
  reviewX,
  rules,
  schedule,
  setUpInput,
  SLOT,
  start,
  stateOf,
  type Step,
  submit,
  takeOffBlog,
  teaser,
  utils,
  withdraw,
} from "./helpers.js";

const act = { by: bo, at: AT };

/** One of each: media, a comment, two destinations and a schedule. */
const idea = applyTo(
  utils.createDocument(),
  actions.setUp({ ...setUpInput, status: "IDEA" }),
  addPhoto,
  goTo(blog, { ...teaser, text: null }),
  actions.addComment({ id: "c1", text: "Nice", ...act }),
  schedule(),
);
const draft = applyTo(idea, edit({ body: "Text" }));
const inReview = applyTo(draft, submit());
const approved = applyTo(inReview, review(cy));
/** The blog is out, and X refused its text. */
const publishing = applyTo(
  approved,
  start(),
  record("blog", "SENT"),
  record("x", "FAILED"),
);
const published = applyTo(publishing, record("x", "SKIPPED"));

const documents = {
  NOT_SET_UP: utils.createDocument(),
  IDEA: idea,
  DRAFT: draft,
  IN_REVIEW: inReview,
  CHANGES_REQUESTED: applyTo(inReview, requestChanges(cy)),
  APPROVED: approved,
  PUBLISHING: publishing,
  PUBLISHED: published,
  ARCHIVED: applyTo(approved, actions.archive(act)),
} satisfies Record<string, PostDocument>;

type Status = keyof typeof documents;
type Outcome = "ok" | keyof typeof errors;

const statuses = Object.keys(documents) as Status[];

/** The outcome in every status that is set up, in the order of `documents`. */
const row = (...outcomes: Outcome[]) =>
  Object.fromEntries(
    statuses.map((status, index) => [
      status,
      index === 0 ? "NotSetUp" : outcomes[index - 1],
    ]),
  ) as Record<Status, Outcome>;

/** For what is fixed once publishing starts, and in the archive. */
const untilPublishing = row(
  "ok",
  "ok",
  "ok",
  "ok",
  "ok",
  "Frozen",
  "Frozen",
  "Frozen",
);
const always = row("ok", "ok", "ok", "ok", "ok", "ok", "ok", "ok");
const wrong = "WrongStatus";

const table = {
  setUp: [
    actions.setUp(setUpInput),
    {
      ...row(...Array<Outcome>(8).fill("AlreadySetUp")),
      NOT_SET_UP: "ok",
    },
  ],
  editContent: [edit({ title: "New" }), untilPublishing],
  addMedia: [actions.addMedia({ ...photo, id: "m2", ...act }), untilPublishing],
  updateMedia: [
    actions.updateMedia({ id: "m1", alt: "New", ...act }),
    untilPublishing,
  ],
  removeMedia: [actions.removeMedia({ id: "m1", ...act }), untilPublishing],
  setCover: [actions.setCover({ mediaId: "m1", ...act }), untilPublishing],
  setDestinations: [goTo(blog), untilPublishing],
  editDestination: [
    actions.editDestination({ channelId: "x", text: "New", ...act }),
    untilPublishing,
  ],
  removeDestination: [
    actions.removeDestination({ channelId: "x", ...act }),
    untilPublishing,
  ],
  schedule: [schedule("2026-12-26T12:00:00.000Z"), untilPublishing],
  // The archive has no schedule, but it is fixed all the same.
  unschedule: [actions.unschedule(act), untilPublishing],
  markMissed: [
    actions.markMissed({ reason: "TOO_LATE", at: AT }),
    untilPublishing,
  ],
  editBrief: [actions.editBrief({ brief: "New", ...act }), always],
  addComment: [actions.addComment({ id: "c2", text: "New", ...act }), always],
  removeComment: [actions.removeComment({ id: "c1", ...act }), always],
  removeOwnComment: [actions.removeOwnComment({ id: "c1", ...act }), always],
  submit: [
    submit(),
    // An idea has no text yet: it is a draft as soon as it does.
    row("TextNeeded", "ok", wrong, "ok", wrong, wrong, wrong, wrong),
  ],
  withdraw: [
    withdraw(),
    row(wrong, wrong, "ok", wrong, "ok", wrong, wrong, wrong),
  ],
  review: [
    review(di),
    row(wrong, wrong, "ok", wrong, wrong, wrong, wrong, wrong),
  ],
  returnToReview: [
    actions.returnToReview({ reason: "New rules", at: AT }),
    row(wrong, wrong, wrong, wrong, "ok", wrong, wrong, wrong),
  ],
  startPublishing: [
    start(),
    row(
      "NotApproved",
      "NotApproved",
      "NotApproved",
      "NotApproved",
      "ok",
      "AlreadyPublishing",
      "AlreadyPublishing",
      "NotApproved",
    ),
  ],
  recordDelivery: [
    record("x", "SENT"),
    row(wrong, wrong, wrong, wrong, wrong, "ok", "DeliveryFinal", wrong),
  ],
  reopenDestination: [
    reopenX(bo, { text: "New" }),
    row(wrong, wrong, wrong, wrong, wrong, "ok", wrong, wrong),
  ],
  // Accepted for a reopened destination only; see the deliveries tests.
  reviewDestination: [
    reviewX(di),
    row(wrong, wrong, wrong, wrong, wrong, "NothingToReview", wrong, wrong),
  ],
  takeOffBlog: [
    takeOffBlog,
    row(
      "NotOnBlog",
      "NotOnBlog",
      "NotOnBlog",
      "NotOnBlog",
      "NotOnBlog",
      "ok",
      "ok",
      "NotOnBlog",
    ),
  ],
  archive: [
    actions.archive(act),
    row("ok", "ok", "ok", "ok", "ok", wrong, "ok", wrong),
  ],
  restore: [
    actions.restore({ by: ada, at: SLOT }),
    row(wrong, wrong, wrong, wrong, wrong, wrong, wrong, "ok"),
  ],
} satisfies Record<string, [Step, Record<Status, Outcome>]>;

/** What the scheduler alone does, without anybody's name. */
const byNobody = ["markMissed", "returnToReview", "startPublishing"];
/** What takes the publication's rules, and with them the reviewers. */
const withRules = ["review", "reviewDestination", "startPublishing"];

/** What every document can do, whatever its model. */
const platform = [
  "setName",
  "setPreferredEditor",
  "setSlug",
  "undo",
  "redo",
  "noop",
];

describe("Post v1 every operation in every status", () => {
  it("covers all operations and statuses", () => {
    expect(Object.keys(table).toSorted()).toStrictEqual(
      Object.keys(actions)
        .filter((name) => !platform.includes(name))
        .toSorted(),
    );
    for (const status of statuses.slice(1)) {
      expect(stateOf(documents[status]).status).toBe(status);
    }
  });

  it.each(Object.entries(table))("%s", (_name, [step, outcomes]) => {
    for (const status of statuses) {
      const outcome: Outcome = outcomes[status];
      if (outcome === "ok") applyTo(documents[status], step);
      else expectRejected(documents[status], step, errors[outcome]);
    }
  });

  // Two spellings of one address would count as two people.
  it.each(Object.entries(table))(
    "%s needs ids in lower case",
    (name, [step]) => {
      const { input, ...action } = actionOf(published, step);
      const wrong = [
        ...(byNobody.includes(name) ? [] : [{ by: { id: "Bo" } }]),
        ...(withRules.includes(name)
          ? [{ rules: rules({ reviewers: ["ada", "bO", "cy", "di"] }) }]
          : []),
      ];
      for (const change of wrong) {
        const changed = {
          ...action,
          input: { ...(input as object), ...change },
        };
        for (const document of Object.values(documents)) {
          expectRejected(document, changed, errors.InvalidId);
        }
      }
    },
  );

  // A name in an action is whatever its sender writes.
  it("never keeps a name", () => {
    const name = "The editor";
    const named = (person: typeof ada) => ({ ...person, name });
    const document = applyTo(
      utils.createDocument(),
      actions.setUp({ ...setUpInput, by: named(ada) }),
      actions.addComment({ id: "c1", text: "Hi", by: named(bo), at: AT }),
      goTo(blog, teaser),
      submit(),
      review(cy, { by: named(cy) }),
      schedule(),
      start(),
      record("x", "FAILED"),
      reopenX(named(bo), { text: "New: {link}" }),
      reviewX(named(cy), { verdict: "REQUEST_CHANGES", comment: "No" }),
    );
    expect(JSON.stringify(stateOf(document))).not.toContain(name);
  });

  it("names the id that isn't in lower case", () => {
    const next = apply(draft, submit({ id: "0xAb" }));
    expect(next.operations.global.at(-1)?.error).toBe(
      "The id 0xAb must be in lower case.",
    );
  });

  it("keeps a post that was online as it was, in the archive", () => {
    const archived = applyTo(published, actions.archive(act));
    expectRejected(archived, edit({ title: "New" }), errors.Frozen);
    expect(stateOf(applyTo(archived, actions.restore(act))).status).toBe(
      "PUBLISHED",
    );
  });
});
