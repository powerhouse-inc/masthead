/**
 * What the codes of the API mean for the page: `docs/ai-api.md` has those around
 * AI, `subgraphs/masthead-api` all others. The API sends a sentence with each,
 * which comes first. These are for an answer without one.
 *
 * What is wrong with something for good is `INVALID` or `REFUSED`: nothing but
 * another text, or somebody's press, may send it again. What passes by itself is
 * `BUSY`, and then nothing has happened. `FAILED` leaves that open.
 */
import type { RefusalCode } from "./newsroom.js";

type Meaning = readonly [code: RefusalCode, says?: string];

const AGAIN = "Reload the page and try again.";
const invalid = (says?: string): Meaning => ["INVALID", says];
const refused = (says?: string): Meaning => ["REFUSED", says];
const busy = (says?: string): Meaning => ["BUSY", says];
const failed = (says?: string): Meaning => ["FAILED", says];

export const API_CODES: Partial<Record<string, Meaning>> = {
  UNAUTHENTICATED: ["SIGNED_OUT"],
  INTERNAL_SERVER_ERROR: failed(),
  NOT_A_MEMBER: [
    "FORBIDDEN",
    "You aren’t a member of this publication any more. Ask one of its admins.",
  ],
  NOT_A_FOUNDER: [
    "FORBIDDEN",
    "You may not create publications here. Ask whoever looks after your workspace.",
  ],
  NOT_READY: busy(
    "Masthead isn’t ready here yet. Ask whoever looks after your workspace.",
  ),

  // ── a post ────────────────────────────────────────────────────────────
  POST_NOT_FOUND: refused("This post isn’t there, or you may not open it."),
  TOO_MUCH: invalid("This is too long, or too much at once. Shorten it."),
  BAD_ACTION: refused(`The app sent something that is no change. ${AGAIN}`),
  NOT_ALLOWED: refused(
    `The app sent something that people can’t do to a post. ${AGAIN}`,
  ),
  SIGNATURE: refused(
    "This isn’t signed by you. Sign out and in again, and try once more.",
  ),
  CLOCK: busy(
    "Somebody was faster, or this device’s clock is off. If it doesn’t work soon, set the clock.",
  ),
  RULES: busy("The review rules have just changed. Try again."),
  BUSY: busy(),
  IMAGE_NOT_FOUND: refused(
    "The post doesn’t show this image any more. Reload the page.",
  ),
  STILL_WAITING: refused(
    "An earlier send hasn’t ended yet and can still arrive. Look again later.",
  ),
  OUT_ALREADY: refused("This is out already. Paste its link."),
  INVALID_ORIGIN: invalid(
    `The app sent something that can’t be right. ${AGAIN}`,
  ),

  // ── a publication and its channels ────────────────────────────────────
  INVALID_ADDRESS: invalid("This is no wallet address. Enter it again."),
  BLANK_NAME: invalid("The name is missing. Enter one."),
  BLANK_SETTING: invalid("A setting of the channel is empty. Fill it in."),
  DUPLICATE_SETTING: invalid(`A setting came twice. ${AGAIN}`),
  FIELD_MISSING: invalid("Something is missing in the form. Fill it in."),
  INVALID_FIELD: invalid("One of the fields can’t be right. Check it."),
  UNKNOWN_FIELD: invalid(`The form of this channel has changed. ${AGAIN}`),
  UNKNOWN_LANGUAGE: invalid("This language isn’t known. Choose another one."),
  UNKNOWN_TIMEZONE: invalid("This time zone isn’t known. Choose another one."),
  UNKNOWN_MODULE: invalid(`This service isn’t known here. ${AGAIN}`),
  SLUG_TAKEN: invalid("Another publication has this address. Choose another."),
  SLUG_USED_BEFORE: invalid(
    "Another publication had this address before. Choose another.",
  ),
  ADDRESS_NOT_USED: invalid("This channel takes no address. Leave it out."),
  HAND_OVER_NEEDED: refused(
    "Masthead alone has to decide who may open the drive. Agree to that first.",
  ),
  DELETED: refused("This publication was deleted. Reload the page."),
  CHANGED: refused(
    "This channel’s connection was changed past Masthead. Disconnect it, and connect it again.",
  ),
  BLOCKED: busy(
    "This couldn’t be done now. If it doesn’t work soon, ask whoever looks after your workspace.",
  ),
  NOT_NOW: busy(
    "A part of this can’t be found now. If it doesn’t work soon, ask whoever looks after your workspace.",
  ),
  DRIVE_OPEN: refused(
    "Others can change this publication’s drive, past its rules. Ask whoever looks after your workspace.",
  ),
  DRIVE_LINKED: refused(
    "This publication’s drive hangs on another one. Ask whoever looks after your workspace.",
  ),
  OTHER_MODE: refused(
    "This publication was made with other permission settings. Ask whoever looks after your workspace.",
  ),
  DRIVE_IN_USE: refused(
    "This drive is in use already. Create the publication in an empty one.",
  ),
  NOT_PROTECTED: refused(
    "The publication’s drive couldn’t be closed to others. Ask whoever looks after your workspace.",
  ),
  INCOMPLETE: failed(
    "Not everything worked. Reload the page, look what is there, and try again.",
  ),
  SENDING: busy(
    "A post to this channel is still on its way. Try again when it is out.",
  ),
  NOT_CONNECTED: refused("This channel isn’t connected. Connect it first."),
  NO_CONNECTION_NEEDED: refused("This channel needs no connection."),
  NO_SIGN_IN_PAGE: refused("This service has no sign-in page. Use its keys."),
  NO_PUBLIC_ADDRESS: refused(
    "Masthead doesn’t know its own address here. Ask whoever looks after your workspace.",
  ),
  WORKFLOWS_OFF: refused(
    "Workflows are off here, so nothing can be sent. Ask whoever looks after your workspace.",
  ),

  // ── the AI ────────────────────────────────────────────────────────────
  AI_NOT_READY: refused(
    "The AI can’t start. Ask whoever looks after your workspace.",
  ),
  AI_NO_KEY: refused("The AI has no key. Ask an admin."),
  AI_KEY_REFUSED: refused("The AI’s key isn’t taken. Ask an admin."),
  AI_KEY_UNREADABLE: refused("The AI’s key can’t be read. Enter it again."),
  AI_OWN_KEY_UNUSED: refused("A key of your own isn’t used here."),
  AI_NO_MASTER_KEY: refused(
    "A key can’t be stored here. Ask whoever looks after your workspace.",
  ),
  AI_NO_CREDIT: refused("The AI’s account has no credit left. Ask an admin."),
  AI_BUDGET: refused("The budget for the AI is used up. Ask an admin."),
  AI_PRICE_NOT_ACCEPTED: refused("The price has changed. Look at it again."),
  AI_MODEL_GONE: refused("This model is gone. Choose another one."),
  AI_MODEL_TOO_DEAR: refused("This model costs too much. Choose another one."),
  AI_NO_LIST: refused("The list of models didn’t come. Try again later."),
  AI_REFUSED: refused("The AI didn’t want to do that. Say it another way."),
  AI_NOT_TAKEN: invalid("The AI didn’t take that. Change it."),
  AI_BAD_INPUT: invalid(),
  AI_BAD_ADDRESS: invalid("This address can’t be right. Check it."),
  AI_TOO_LONG: invalid("This is too long for the AI. Shorten it."),
  AI_TOO_MANY: busy("That was a lot in one hour. Try again later."),
  AI_TOO_MANY_AT_ONCE: busy("Too much is being made. Wait until one is done."),
  AI_VIDEO_RUNNING: busy("A video of yours is still being made. Wait for it."),
  AI_BUSY: busy("The AI is busy. Try again in a minute."),
  AI_UNREACHABLE: failed("The AI couldn’t be reached. Try again."),
  AI_UNCLEAR: failed("Nobody knows if that worked. It may have been charged."),
  AI_LOST: failed("The result got lost. It may have been charged."),
  AI_ANSWER_GONE: refused("This answer is gone. Start again."),
  AI_REQUEST_REUSED: refused("This was sent for something else. Start again."),
  AI_UNREADABLE: refused("The AI’s answer couldn’t be read. Try again."),
  AI_CUT_OFF: refused("The AI’s answer broke off. Ask for less."),
  AI_NO_IMAGE: refused("The AI sent no image. Try again."),
  AI_NOT_SAVED: refused("What the AI made couldn’t be saved. Try again."),
  AI_FILE_NOT_FOUND: refused("This file isn’t there any more."),
  AI_FILE_UNAVAILABLE: refused("This file couldn’t be loaded. Try again."),
};
