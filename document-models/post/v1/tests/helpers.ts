import type { Action } from "document-model";
import { expect } from "vitest";
import { PostV1 } from "../../index.js";
import type { ReviewRules } from "../../approval.js";

export const { actions, reducer, utils } = PostV1;

export type PostDocument = ReturnType<typeof utils.createDocument>;

export const ada = { id: "ada", name: "Ada" };
export const bo = { id: "bo", name: "Bo" };
export const cy = { id: "cy", name: "Cy" };
export const di = { id: "di", name: "Di" };

/** A time on the day the tests play on, such as "09:30". */
export const time = (clock: string) => `2026-12-25T${clock}:00.000Z`;

/** When things happen, unless a test cares. */
export const AT = time("09:00");
/** The slot, unless a test cares. */
export const SLOT = time("12:00");

/** One approval, by anyone but the writer. Everyone may review. */
export const rules = (change: Partial<ReviewRules> = {}): ReviewRules => ({
  requiredApprovals: 1,
  allowSelfApproval: false,
  reviewers: [ada.id, bo.id, cy.id, di.id],
  ...change,
});

export const setUpInput = {
  publicationId: "publication-1",
  driveId: "drive-1",
  title: "Hello",
  status: "DRAFT",
  by: ada,
  at: AT,
} as const;

/** Applies the actions to the document and fails on any rejected one. */
export function applyTo(start: PostDocument, ...list: Action[]): PostDocument {
  const document = list.reduce(
    (current, action) => reducer(current, action),
    start,
  );
  expect(
    document.operations.global.flatMap((op) => op.error ?? []),
  ).toStrictEqual([]);
  return document;
}

/** A draft by Ada, followed by the actions. */
export const setUp = (...list: Action[]) =>
  applyTo(utils.createDocument(), actions.setUp(setUpInput), ...list);

export const stateOf = (document: PostDocument) => document.state.global;

/** Checks that the action is rejected with the error and changes nothing. */
export function expectRejected(
  document: PostDocument,
  action: Action,
  error: { is(value: unknown): boolean; errorCode: string },
) {
  const before = structuredClone(document.state.global);
  const next = reducer(document, action);
  const operation = next.operations.global.at(-1);
  expect(operation).toMatchObject({ errorCode: error.errorCode });
  expect(error.is(operation)).toBe(true);
  expect(next.state.global).toStrictEqual(before);
}

export type EditInput = Omit<
  Parameters<typeof actions.editContent>[0],
  "by" | "at"
>;

export const edit = (input: EditInput, by = ada, at = AT) =>
  actions.editContent({ ...input, by, at });

export const photo = {
  id: "m1",
  ref: "attachment://v1:abc",
  kind: "IMAGE",
  alt: "A press",
  width: 1200,
  height: 800,
  aiGenerated: true,
} as const;
export const addPhoto = actions.addMedia({ ...photo, by: ada, at: AT });

type DestinationInput = Parameters<
  typeof actions.setDestinations
>[0]["destinations"][number];

export const blog = {
  channelId: "blog",
  role: "MAIN",
  delayMinutes: 0,
} as const;
export const teaser = {
  channelId: "x",
  role: "TEASER",
  text: "Read this: {link}",
  delayMinutes: 30,
} as const;

/** Sets where the post goes, by Ada. */
export const goTo = (...destinations: DestinationInput[]) =>
  actions.setDestinations({ destinations, by: ada, at: AT });

type Person = typeof ada;
type ReviewInput = Parameters<typeof actions.review>[0];
let reviews = 0;

/** A verdict under a new id. */
export const review = (by: Person, input: Partial<ReviewInput> = {}) =>
  actions.review({
    id: `review-${++reviews}`,
    verdict: "APPROVE",
    rules: rules(),
    by,
    at: AT,
    ...input,
  });
export const requestChanges = (by: Person, input: Partial<ReviewInput> = {}) =>
  review(by, { verdict: "REQUEST_CHANGES", comment: "Too long", ...input });

export const submit = (by = ada) => actions.submit({ by, at: AT });
export const withdraw = (by = ada) => actions.withdraw({ by, at: AT });

/** A draft by Ada with text for the blog and X. */
export const written = (...list: Action[]) =>
  setUp(goTo(blog, teaser), edit({ body: "Text" }), ...list);
export const inReview = (...list: Action[]) => written(submit(), ...list);
/** Approved by Cy. */
export const approved = (...list: Action[]) => inReview(review(cy), ...list);

export const schedule = (slotAt = SLOT, by = bo) =>
  actions.schedule({ slotAt, slotId: "slot-1", by, at: AT });

type StartInput = Parameters<typeof actions.startPublishing>[0];

/** Starts the round at the slot: the blog at once, X after it. */
export const start = (input: Partial<StartInput> = {}) =>
  actions.startPublishing({
    deliveries: [
      { channelId: "blog", status: "QUEUED" },
      { channelId: "x", status: "WAITING" },
    ],
    rules: rules(),
    at: SLOT,
    ...input,
  });

type RecordInput = Parameters<typeof actions.recordDelivery>[0];

export const record = (
  channelId: string,
  status: RecordInput["status"],
  input: Partial<RecordInput> = {},
) =>
  actions.recordDelivery({
    channelId,
    status,
    attempts: 1,
    at: SLOT,
    ...input,
  });

type ReopenInput = Omit<
  Parameters<typeof actions.reopenDestination>[0],
  "channelId" | "by" | "at"
>;
export const reopenX = (by: Person, input: ReopenInput) =>
  actions.reopenDestination({ channelId: "x", ...input, by, at: SLOT });

type VerdictInput = Parameters<typeof actions.reviewDestination>[0];
export const reviewX = (by: Person, input: Partial<VerdictInput> = {}) =>
  actions.reviewDestination({
    channelId: "x",
    verdict: "APPROVE",
    rules: rules(),
    by,
    at: SLOT,
    ...input,
  });

export const takeOffBlog = actions.takeOffBlog({ by: bo, at: SLOT });

/** Approved by Cy and publishing. */
export const publishing = (...list: Action[]) =>
  approved(schedule(), start(), ...list);
