/**
 * What is documented about models and isn't in OpenRouter's lists, but decides
 * what a call can cost. Each entry says where it is from, and `READ_ON` when.
 */
import type { Kind } from "./tables.js";

export const READ_ON = "2026-12-25";

/**
 * Text models whose cost no limit of ours holds, by name. They are never
 * offered, because their highest price can't be worked out.
 */
export const WITHOUT_LIMIT: readonly {
  name: RegExp;
  why: string;
  source: string;
}[] = [
  {
    name: /^perplexity\//,
    why: "They search without being asked, and each search is paid for: search is core to their API.",
    source:
      "https://openrouter.ai/docs/guides/features/server-tools/web-search#native-search-providers",
  },
  {
    name: /^x-ai\//,
    why: 'Their limit "only applies to visible output tokens (i.e. does not apply to tokens used for reasoning or function calls)", and all of them reason.',
    source: "https://docs.x.ai/openapi.json",
  },
  {
    name: /[-/](search-preview|search-api|deep-research)/,
    why: 'OpenAI\'s "Chat Completions search models always search before responding", and those for deep research are made to.',
    source: "https://platform.openai.com/docs/guides/tools-web-search",
  },
  {
    name: /[-/]multi-agent/,
    why: '"All tokens consumed by both the leader agent and sub-agents are billed", whatever the answer may have.',
    source: "https://docs.x.ai/developers/model-capabilities/text/multi-agent",
  },
];

export interface ImageTokens {
  /** What one image usually takes, by resolution. "" is without a choice. */
  usual?: Readonly<Record<string, number>>;
  /**
   * The most that an answer can have, if the maker says so. It counts instead
   * of the list's limit, which is lower than Microsoft's own.
   */
  most?: number;
  sources: readonly string[];
}

const microsoft = (name: string): ImageTokens => ({
  most: 4_096,
  sources: [`https://ai.azure.com/catalog/models/${name}`],
});

export const IMAGE_TOKENS: Readonly<Partial<Record<string, ImageTokens>>> = {
  "microsoft/mai-image-2.7": {
    ...microsoft("MAI-Image-2.7"),
    // About a megapixel in every shape, and $34.82 for 1,000 images.
    usual: { "": 1_024 },
    sources: [
      "https://ai.azure.com/catalog/models/MAI-Image-2.7",
      "https://openrouter.ai/docs/guides/overview/multimodal/image-generation#default-size-per-model-family",
      "https://artificialanalysis.ai/image/leaderboard/text-to-image",
    ],
  },
  "microsoft/mai-image-2.7-flash": microsoft("MAI-Image-2.7-Flash"),
  "microsoft/mai-image-2.6": microsoft("MAI-Image-2.6"),
  "microsoft/mai-image-2.6-flash": microsoft("MAI-Image-2.6-Flash"),
  // No limit for an answer: Google says that a prompt gives as many images as
  // fit into 65,536 tokens, and that `max_output_tokens` doesn't cap them.
  "google/gemini-nano-banana-3": {
    usual: { "1K": 1_120, "2K": 1_680, "4K": 3_780, "8K": 11_340 },
    sources: [
      "https://cloud.google.com/vertex-ai/generative-ai/pricing",
      "https://ai.google.dev/gemini-api/docs/image-generation#limitations",
    ],
  },
};

/**
 * What to use instead of a default that costs more than it can. All of them
 * keep to their limit by the docs, or are paid by the image or the second.
 */
export const GOOD_MODELS: Readonly<Record<Kind, readonly string[]>> = {
  text: [
    "anthropic/claude-sonnet-5.6",
    "anthropic/claude-haiku-5.5",
    "google/gemini-3.8-flash",
    "openai/gpt-6.3-astra",
  ],
  image: [
    "microsoft/mai-image-2.7",
    "microsoft/mai-image-2.7-flash",
    "krea/krea-2-large",
  ],
  video: [
    "bytedance/seedance-2.6-flash",
    "google/veo-3.1-lite",
    "alibaba/wan-3.0",
  ],
};
