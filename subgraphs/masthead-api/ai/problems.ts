/**
 * What people are told when AI can't do something, each with what to do next.
 * All of it is fixed text: what a service answers may quote a post or a key,
 * so it never gets in here.
 */
import type { GraphQLError } from "graphql";
import { problem } from "../errors.js";
import type { Kind } from "./tables.js";

const OPERATOR = "whoever runs the Switchboard";

export const noKey = () =>
  problem(
    "AI_NO_KEY",
    `AI needs an OpenRouter key. An admin can add one in settings, or ${OPERATOR} can set OPENROUTER_API_KEY.`,
  );

export const noServiceKey = () =>
  problem(
    "AI_NO_KEY",
    `MASTHEAD_AI_BASE_URL is set without a key for it. Ask ${OPERATOR} to set MASTHEAD_AI_API_KEY.`,
  );

export const badAddress = () =>
  problem(
    "AI_BAD_ADDRESS",
    `MASTHEAD_AI_BASE_URL isn't an address that can be used. Ask ${OPERATOR} to correct it.`,
  );

export const keyRefused = () =>
  problem(
    "AI_KEY_REFUSED",
    `The AI service doesn't accept the key. An admin can enter another one in settings, or ${OPERATOR} can replace the server's.`,
  );

export const noCredit = () =>
  problem(
    "AI_NO_CREDIT",
    "The AI account has no credit left, or its key has reached a limit. Add credit or raise the limit at openrouter.ai, then try again.",
  );

export const modelGone = () =>
  problem(
    "AI_MODEL_GONE",
    "This AI model isn't available any more. Choose another one in settings.",
  );

export const refused = () =>
  problem(
    "AI_REFUSED",
    "The AI service refused this because of its content rules. Change the text or the prompt and try again.",
  );

export const tooLong = () =>
  problem(
    "AI_TOO_LONG",
    "This is too long for AI. Take a shorter part of it, or say it in fewer words, and try again.",
  );

export const notTaken = () =>
  problem(
    "AI_NOT_TAKEN",
    "The AI model doesn't take this request. Ask for less or for something else, or choose another model in settings.",
  );

export const tooBusy = () =>
  problem(
    "AI_BUSY",
    "The AI service is too busy right now. Wait a minute and try again.",
  );

export const unreachable = () =>
  problem(
    "AI_UNREACHABLE",
    "The AI service can't be reached. Try again in a few minutes, and if it stays like this, check the Switchboard's connection.",
  );

export const unclear = () =>
  problem(
    "AI_UNCLEAR",
    "The AI service gave no clear answer. It may have charged for this, so the highest price counts toward the budget. Wait a moment, then decide whether to try again.",
  );

export const unreadable = () =>
  problem(
    "AI_UNREADABLE",
    "The AI model's answer couldn't be used. Try again, or choose another model in settings.",
  );

export const cutOff = () =>
  problem(
    "AI_CUT_OFF",
    "The AI model ran out of room before it was done. Ask for a shorter text, or for a part of it, or choose another model in settings.",
  );

export const noList = () =>
  problem(
    "AI_NO_LIST",
    "The list of AI models can't be read right now. Try again in a minute.",
  );

const SETTING = {
  text: "MASTHEAD_AI_MODEL",
  image: "MASTHEAD_IMAGE_MODEL",
  video: "MASTHEAD_VIDEO_MODEL",
} as const satisfies Record<Kind, string>;

export const notOffered = (
  kind: Kind,
  model: string,
  isDefault: boolean,
): GraphQLError =>
  problem(
    "AI_MODEL_GONE",
    isDefault
      ? `The default model for ${kind}, ${model}, isn't offered any more. An admin can choose another one in settings, or ${OPERATOR} can set ${SETTING[kind]}.`
      : `The model ${model} isn't offered any more. An admin can choose another one in settings.`,
  );

export const modelTooDear = (
  model: string,
  instead: string | undefined,
): GraphQLError =>
  problem(
    "AI_MODEL_TOO_DEAR",
    [
      `The model ${model} costs more than its price list says, so it isn't used for a week.`,
      instead
        ? `An admin can choose ${instead} in settings instead.`
        : "An admin can choose another one in settings.",
    ].join(" "),
  );

export const badInput = (message: string) => problem("AI_BAD_INPUT", message);

export const noPublicationBudget = (
  budget: string,
  failed: { videos: number; usd: string },
) =>
  problem(
    "AI_BUDGET",
    [
      `What is left of this month's AI budget of ${budget} doesn't cover the most that this can cost. Ask for less, such as fewer images or a shorter video. An admin can also raise the budget in settings.`,
      ...(failed.videos > 0
        ? [
            `${failed.usd} of it is for ${failed.videos} failed ${failed.videos === 1 ? "video" : "videos"}, counted at the highest price because nobody says what a failed video cost. An admin can correct that in settings.`,
          ]
        : []),
    ].join(" "),
  );

/** Beside a result, for the person who asked. */
export const SEARCHED =
  "A web search ran for this although nobody asked for one, so parts of the text went to a search service and it cost more than usual.";

export const notCorrectable = () =>
  problem(
    "AI_BAD_INPUT",
    "This can't be corrected. Enter an amount of 0 or more, for a failed video of this publication whose cost isn't known.",
  );

export const noServerBudget = () =>
  problem(
    "AI_BUDGET",
    `What is left of the Switchboard's AI budget for this month doesn't cover the most that this can cost. Ask for less, or ask ${OPERATOR} to raise MASTHEAD_AI_MONTHLY_USD. A key of your own has a budget of its own.`,
  );

export const tooManyCalls = (perHour: number) =>
  problem(
    "AI_TOO_MANY",
    `You have asked AI for text ${perHour} times in the last hour, which is the limit. Try again later.`,
  );

export const noImage = () =>
  problem(
    "AI_NO_IMAGE",
    "The AI model gave no image that can be used. Change the prompt and try again, or choose another model in settings.",
  );

export const imageTooLarge = () =>
  problem(
    "AI_NO_IMAGE",
    "The image was made and paid for, but it is larger than 8 MB, which is the limit. Try again with a lower resolution.",
  );

export const notSaved = () =>
  problem(
    "AI_NOT_SAVED",
    `The image was made and paid for, but it couldn't be saved. Ask ${OPERATOR} to check its storage before you make another one.`,
  );

const PRICED = {
  video: ["This video", "it"],
  images: ["These images", "them"],
  prompt: ["This prompt", "it"],
} as const;

export const priceNotAccepted = (
  highest: string,
  what: keyof typeof PRICED = "video",
) =>
  problem(
    "AI_PRICE_NOT_ACCEPTED",
    `${PRICED[what][0]} can cost up to ${highest}. Accept that price to make ${PRICED[what][1]}.`,
  );

const MAYBE_CHARGED =
  "It may have been charged all the same, so its highest price counts toward the budget.";

/** What a video's job says when something didn't work. */
export const VIDEO = {
  failed:
    "The video couldn't be made. Change the prompt or the image and try again.",
  refused:
    "The AI service refused this video because of its content rules. Change the prompt or the image and try again.",
  /** After one of the two, if nobody says what it cost. */
  maybeCharged: MAYBE_CHARGED,
  gone: "The video was made and paid for, but it can't be fetched any more. It has to be made again.",
  unusable:
    "The video was made and paid for, but its file isn't an MP4 that can be used. Choose another model in settings.",
  tooLarge:
    "The video was made and paid for, but it is larger than 100 MB, which is the limit. Make a shorter one, or one with a lower resolution.",
  notSavedYet: `The video is made, but it couldn't be saved yet. It is tried again by itself. If this stays, ask ${OPERATOR} to check its storage.`,
  notSaved: `The video was made and paid for, but it couldn't be saved after several tries. Ask ${OPERATOR} to check its storage, and to look for the video at openrouter.ai.`,
  unclear:
    "Nobody knows whether this video is being made, because the AI service gave no clear answer. Its highest price counts toward the budget. Check the account's activity at openrouter.ai before you try again.",
  keyChanged: `The publication's AI key was changed while this video was being made, so it can't be fetched any more. ${MAYBE_CHARGED} Look for it in the old key's account at openrouter.ai.`,
  notStored: `This video was started, but the Switchboard couldn't keep track of it. Its highest price counts toward the budget. Ask ${OPERATOR} to look for it at openrouter.ai before you try again.`,
} as const;
