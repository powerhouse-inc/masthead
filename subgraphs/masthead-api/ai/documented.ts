/**
 * What is documented about how many tokens an image takes, for the default
 * image model and the one before it. OpenRouter's lists don't say it.
 */
export interface Documented {
  /** For one image, by resolution. "" is for a model without a choice. */
  imageTokens: Readonly<Record<string, number>>;
  /** The most that one answer can have, where the maker sets a limit. */
  mostTokens?: number;
  sources: readonly string[];
  /** The day on which the sources said so. */
  readOn: string;
}

export const DOCUMENTED: Readonly<Partial<Record<string, Documented>>> = {
  "microsoft/mai-image-2.7": {
    // About a megapixel in every shape, and $34.82 for 1,000 images.
    imageTokens: { "": 1_024 },
    mostTokens: 4_096,
    sources: [
      "https://ai.azure.com/catalog/models/MAI-Image-2.7",
      "https://openrouter.ai/docs/guides/overview/multimodal/image-generation#default-size-per-model-family",
      "https://artificialanalysis.ai/image/leaderboard/text-to-image",
    ],
    readOn: "2026-12-25",
  },
  // No limit for an answer: Google says that a prompt gives as many images as
  // fit into 65,536 tokens, and that `max_output_tokens` doesn't cap them.
  "google/gemini-nano-banana-3": {
    imageTokens: { "1K": 1_120, "2K": 1_680, "4K": 3_780, "8K": 11_340 },
    sources: [
      "https://cloud.google.com/vertex-ai/generative-ai/pricing",
      "https://ai.google.dev/gemini-api/docs/image-generation#limitations",
    ],
    readOn: "2026-12-25",
  },
};
