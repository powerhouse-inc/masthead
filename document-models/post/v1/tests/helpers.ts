import type { Action } from "document-model";
import { expect } from "vitest";
import { PostV1 } from "../../index.js";
import type { ReviewRules } from "../../approval.js";
import { destinationFingerprint, fingerprint } from "../../fingerprint.js";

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

/** An action, or how somebody makes it from the post they have before them. */
export type Step = Action | ((document: PostDocument) => Action);

export const actionOf = (document: PostDocument, step: Step): Action =>
  typeof step === "function" ? step(document) : step;

/** Applies the step, also if it is rejected. */
export const apply = (document: PostDocument, step: Step): PostDocument =>
  reducer(document, actionOf(document, step));

/** Applies the steps to the document and fails on any rejected one. */
export function applyTo(start: PostDocument, ...list: Step[]): PostDocument {
  const document = list.reduce(apply, start);
  expect(
    document.operations.global.flatMap((op) => op.error ?? []),
  ).toStrictEqual([]);
  return document;
}

/** A draft by Ada, followed by the steps. */
export const setUp = (...list: Step[]) =>
  applyTo(utils.createDocument(), actions.setUp(setUpInput), ...list);

export const stateOf = (document: PostDocument) => document.state.global;

/** Checks that the step is rejected with the error and changes nothing. */
export function expectRejected(
  document: PostDocument,
  step: Step,
  error: { is(value: unknown): boolean; errorCode: string },
) {
  const before = structuredClone(document.state.global);
  const next = apply(document, step);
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

/** A verdict under a new id, on the text as it is. */
export function review(by: Person, input: Partial<ReviewInput> = {}) {
  const id = `review-${++reviews}`;
  return (document: PostDocument) =>
    actions.review({
      id,
      verdict: "APPROVE",
      contentHash: fingerprint(stateOf(document)),
      rules: rules(),
      by,
      at: AT,
      ...input,
    });
}
export const requestChanges = (by: Person, input: Partial<ReviewInput> = {}) =>
  review(by, { verdict: "REQUEST_CHANGES", comment: "Too long", ...input });

export const submit = (by = ada) => actions.submit({ by, at: AT });
export const withdraw = (by = ada) => actions.withdraw({ by, at: AT });

/** A draft by Ada with text for the blog and X. */
export const written = (...list: Step[]) =>
  setUp(goTo(blog, teaser), edit({ body: "Text" }), ...list);
export const inReview = (...list: Step[]) => written(submit(), ...list);
/** Approved by Cy. */
export const approved = (...list: Step[]) => inReview(review(cy), ...list);

export const schedule = (slotAt = SLOT, by = bo) =>
  actions.schedule({ slotAt, slotId: "slot-1", by, at: AT });

type StartInput = Parameters<typeof actions.startPublishing>[0];

/** Starts the round at the slot: the blog at once, X after it. */
export const start =
  (input: Partial<StartInput> = {}) =>
  (document: PostDocument) =>
    actions.startPublishing({
      deliveries: [
        { channelId: "blog", status: "QUEUED" },
        { channelId: "x", status: "WAITING" },
      ],
      contentHash: fingerprint(stateOf(document)),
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
const goesToX = (document: PostDocument) =>
  stateOf(document).destinations.some(({ channelId }) => channelId === "x");
/** A verdict on what goes to X, as it is. */
export const reviewX =
  (by: Person, input: Partial<VerdictInput> = {}) =>
  (document: PostDocument) =>
    actions.reviewDestination({
      channelId: "x",
      verdict: "APPROVE",
      contentHash: goesToX(document)
        ? destinationFingerprint(stateOf(document), "x")
        : "",
      rules: rules(),
      by,
      at: SLOT,
      ...input,
    });

export const takeOffBlog = actions.takeOffBlog({ by: bo, at: SLOT });

/** Approved by Cy and publishing. */
export const publishing = (...list: Step[]) =>
  approved(schedule(), start(), ...list);
