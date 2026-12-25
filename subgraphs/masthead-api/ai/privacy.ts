/**
 * What the app says about privacy where somebody uses AI. OpenRouter's docs
 * say it; if they change, so must this.
 */
import type { Environment } from "./deps.js";
import { serviceFrom } from "./service.js";
import type { Kind } from "./tables.js";

export interface PrivacyNote {
  text: string;
  /** Null if there is nothing that this rests on. */
  source: string | null;
  /** The day on which the source said so. */
  readOn: string | null;
}

const KEEPS_NOTHING: PrivacyNote = {
  text: "OpenRouter sends this only to providers that agree not to keep prompts. There is one exception: OpenRouter and some providers may keep what they flag as abuse.",
  source: "https://openrouter.ai/docs/guides/features/zdr",
  readOn: "2026-12-25",
};

/** For OpenRouter, by what is made. */
export const PRIVACY: Readonly<Record<Kind, PrivacyNote>> = {
  text: KEEPS_NOTHING,
  image: KEEPS_NOTHING,
  video: {
    text: "There is no such promise for videos. The provider keeps the video for a while, so that it can be fetched, and may keep the prompt and the image, too. Providers that train on them are left out.",
    source:
      "https://openrouter.ai/docs/guides/overview/multimodal/video-generation#zero-data-retention",
    readOn: "2026-12-25",
  },
};

/** The same, unless the server is set up to use another service. */
export function privacyOf(
  kind: Kind,
  env: Environment = process.env,
): PrivacyNote {
  const { address, isOpenRouter } = serviceFrom(env);
  if (isOpenRouter) return PRIVACY[kind];
  return {
    text: `This goes to ${new URL(address).host}, the AI service that this Switchboard is set up to use. What it keeps is up to that service.`,
    source: null,
    readOn: null,
  };
}
