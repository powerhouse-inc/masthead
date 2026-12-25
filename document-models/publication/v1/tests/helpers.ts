import type { Action } from "document-model";
import { expect } from "vitest";
import { PublicationV1 } from "../../index.js";

export const { actions, reducer, utils } = PublicationV1;

export const AT = "2026-12-25T09:00:00.000Z";

export const setUpInput = {
  driveId: "drive-1",
  name: "The Daily",
  slug: "the-daily",
  timezone: "Europe/Berlin",
  language: "en",
  owner: { id: "ada", name: "Ada" },
  at: AT,
};

/** Applies the actions to a new document and fails on any rejected one. */
export function apply(...list: Action[]) {
  const document = list.reduce(
    (current, action) => reducer(current, action),
    utils.createDocument(),
  );
  expect(
    document.operations.global.flatMap((op) => op.error ?? []),
  ).toStrictEqual([]);
  return document;
}

/** A publication that is set up, followed by the actions. */
export const setUp = (...list: Action[]) =>
  apply(actions.setUp(setUpInput), ...list);

/** Checks that the action is rejected with the error and changes nothing. */
export function expectRejected(
  document: ReturnType<typeof utils.createDocument>,
  action: Action,
  error: { is(value: unknown): boolean },
) {
  const next = reducer(document, action);
  expect(error.is(next.operations.global.at(-1))).toBe(true);
  expect(next.state.global).toStrictEqual(document.state.global);
}
