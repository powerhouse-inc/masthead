/**
 * What the API itself refuses around AI, each with what to do next. What the AI
 * functions refuse is in `../ai/problems.ts`.
 */
import { GraphQLError } from "graphql";
import { problem } from "../errors.js";

const OPERATOR = "whoever looks after your workspace";

export const MASTER_KEY = "PH_WORKFLOWS_SECRETS_MASTER_KEY";

export const noMasterKey = () =>
  problem(
    "AI_NO_MASTER_KEY",
    `A key of the publication's own can't be stored or read here yet. Ask ${OPERATOR} to set that up.`,
  );

export const keyUnreadable = () =>
  problem(
    "AI_KEY_UNREADABLE",
    "The publication's AI key can't be read any more, because the key that protects it here has changed. An admin has to enter the key again in settings, or remove it.",
  );

export const keyMalformed = () =>
  problem(
    "AI_BAD_INPUT",
    "This isn't a key. Copy the whole key from openrouter.ai, without spaces or line breaks.",
  );

export const ownKeyUnused = () =>
  problem(
    "AI_OWN_KEY_UNUSED",
    `Your workspace uses another AI service than OpenRouter, so a publication's own OpenRouter key isn't used. Ask ${OPERATOR} about it.`,
  );

export const notReady = () =>
  problem(
    "AI_NOT_READY",
    `AI can't make images or videos yet, because Masthead has no place for files. Ask ${OPERATOR} to look at Masthead's log, and to restart it.`,
  );

export const badBudget = () =>
  problem(
    "AI_NOT_READY",
    `AI can't start, because its budget for the month isn't set up right here. Ask ${OPERATOR} to correct it.`,
  );

export const badRequestId = () =>
  problem(
    "AI_BAD_INPUT",
    "`request` has to be 16 to 200 letters, digits, hyphens or underscores, chosen at random for each new call.",
  );

export const requestReused = () =>
  problem(
    "AI_REQUEST_REUSED",
    "This `request` id was used for something else. Send the call with a new one.",
  );

export const requestLost = () =>
  problem(
    "AI_LOST",
    "Masthead restarted while this was made, so the result is lost. It may have been charged. Look whether you need it again, and start it with a new request.",
  );

export const answerGone = () =>
  problem(
    "AI_ANSWER_GONE",
    "This answer was kept for a day and is gone. Start the call again with a new request.",
  );

/** `postId` says where the one that is being made is. */
export const videoRunning = (postId: string) =>
  new GraphQLError(
    "A video of yours is still being made for this publication. Wait until it is done, then start the next one.",
    { extensions: { code: "AI_VIDEO_RUNNING", postId } },
  );

export const tooManyAtOnce = () =>
  problem(
    "AI_TOO_MANY_AT_ONCE",
    "Too many images or files are being worked on right now. Wait until one is done, then try again.",
  );

export const postNotFound = () =>
  problem(
    "POST_NOT_FOUND",
    "This post isn't here, or you can't open it. Reload the page.",
  );

export const fileNotFound = () =>
  problem(
    "AI_FILE_NOT_FOUND",
    "There is no such file of yours here. Only whoever asked for an image or video can open it before it is in a post.",
  );

export const fileUnavailable = () =>
  problem(
    "AI_FILE_UNAVAILABLE",
    `The file can't be read right now. Try again in a moment, and if it stays like this, ask ${OPERATOR} to check its storage.`,
  );
