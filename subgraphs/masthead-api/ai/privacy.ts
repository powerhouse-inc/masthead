/**
 * What the app says about privacy where somebody uses AI. OpenRouter's docs
 * say it; if they change, so must this.
 */
import type { Environment } from "./deps.js";
import { READ_ON } from "./documented.js";
import { serviceFrom } from "./service.js";
import type { Kind } from "./tables.js";

export interface PrivacyNote {
  text: string;
  /** Null if there is nothing that this rests on. */
  source: string | null;
  /** The day on which the source said so. */
  readOn: string | null;
}

const ZERO_RETENTION = "https://openrouter.ai/docs/guides/features/zdr";
const VIDEOS =
  "https://openrouter.ai/docs/guides/overview/multimodal/video-generation#zero-data-retention";

const ofOpenRouter = (text: string, source: string): PrivacyNote => ({
  text,
  source,
  readOn: READ_ON,
});

/** "No routine storage of prompts or responses after processing". */
export const KEEPS_NOTHING = ofOpenRouter(
  "OpenRouter sends this only to providers that agree not to keep prompts and answers. The one exception is what is flagged as sexual abuse of children, where the law can require it.",
  ZERO_RETENTION,
);

/**
 * "OpenRouter or a provider may retain prompts and responses from any request,
 * whether flagged or not, only to detect, investigate, and prevent abuse."
 */
export const MAY_KEEP = ofOpenRouter(
  "A provider of this model may keep any request and its answer for a while, flagged or not, to look for abuse. It may not train on them. Other models keep nothing: an admin can choose one in settings.",
  ZERO_RETENTION,
);

/** "The provider must retain the generated video output briefly". */
export const VIDEO_IS_KEPT = ofOpenRouter(
  "There is no such promise for videos. The provider keeps the video for a while, so that it can be fetched, and may keep the prompt and the image, too. Providers that train on them are left out.",
  VIDEOS,
);

/** Until a list of the models was loaded for the first time. */
export const NOT_KNOWN: PrivacyNote = {
  text: "Masthead hasn't looked up yet what the provider of this model keeps, so it may keep what it gets for a while. It is looked up once somebody uses AI, or once an admin opens the models in settings.",
  source: null,
  readOn: null,
};

/** What holds for this model. Undefined if nothing is known of it yet. */
export function privacyOf(
  kind: Kind,
  model: { providerMayKeep: boolean } | undefined,
  env: Environment = process.env,
): PrivacyNote {
  const { address, isOpenRouter } = serviceFrom(env);
  if (!isOpenRouter) {
    return {
      text: `This goes to ${new URL(address).host}, the AI service that this Switchboard is set up to use. What it keeps is up to that service.`,
      source: null,
      readOn: null,
    };
  }
  if (kind === "video") return VIDEO_IS_KEPT;
  if (!model) return NOT_KNOWN;
  return model.providerMayKeep ? MAY_KEEP : KEEPS_NOTHING;
}
