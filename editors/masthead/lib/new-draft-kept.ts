/** Whether what the browser has kept is what this version of the app knows. */
import type { LastTime, NewDraft } from "./new-draft.js";
import type { Tray } from "./tray.js";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isText = (value: unknown) => typeof value === "string";
const isTextOrNull = (value: unknown) => value === null || isText(value);

const arePlaces = (value: unknown) =>
  Array.isArray(value) &&
  value.every(
    (one) =>
      isObject(one) &&
      isText(one.channelId) &&
      isText(one.role) &&
      typeof one.delayMinutes === "number",
  );

const isWhen = (value: unknown) =>
  isObject(value) &&
  (value.kind === "next" ||
    value.kind === "later" ||
    (value.kind === "at" &&
      typeof value.at === "number" &&
      isTextOrNull(value.slotId)));

const isAttempt = (value: unknown) =>
  isObject(value) && isText(value.origin) && Array.isArray(value.tries);

export const isNewDraft = (value: unknown): value is NewDraft =>
  isObject(value) &&
  isText(value.id) &&
  isTextOrNull(value.opened) &&
  arePlaces(value.places) &&
  (value.own === null || arePlaces(value.own)) &&
  (value.start === "blank" ||
    value.start === "brief" ||
    value.start === "ai") &&
  isText(value.title) &&
  isText(value.brief) &&
  isWhen(value.when) &&
  isAttempt(value.attempt);

export const isLastTime = (value: unknown): value is LastTime =>
  isObject(value) &&
  isTextOrNull(value.presetId) &&
  arePlaces(value.places) &&
  typeof value.isLater === "boolean";

const STATES: readonly unknown[] = ["open", "sending", "refused", "unheard"];
const isItem = (value: unknown): value is Record<string, unknown> =>
  isObject(value) && STATES.includes(value.state) && isTextOrNull(value.why);

export const isTray = (value: unknown): value is Tray =>
  isObject(value) &&
  Array.isArray(value.drafts) &&
  value.drafts.every((one) => isItem(one) && isNewDraft(one.draft)) &&
  Array.isArray(value.ideas) &&
  value.ideas.every(
    (one) =>
      isItem(one) &&
      isText(one.id) &&
      isText(one.title) &&
      isAttempt(one.attempt),
  ) &&
  isText(value.line);
