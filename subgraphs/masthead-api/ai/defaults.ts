/** The model of each kind that is used unless a publication chooses another. */
import type { Environment } from "./deps.js";
import type { Kind } from "./tables.js";

const DEFAULTS: Record<Kind, { setting: string; model: string }> = {
  text: { setting: "MASTHEAD_AI_MODEL", model: "anthropic/claude-sonnet-5.6" },
  image: {
    setting: "MASTHEAD_IMAGE_MODEL",
    // As good as Google's, whose highest price is $1.99, and its provider
    // keeps nothing. Most of the others with zero retention are behind.
    model: "microsoft/mai-image-2.7",
  },
  video: {
    setting: "MASTHEAD_VIDEO_MODEL",
    model: "bytedance/seedance-2.6-flash",
  },
};

export function defaultFor(kind: Kind, env: Environment): string {
  const { setting, model } = DEFAULTS[kind];
  return env[setting]?.trim() || model;
}
