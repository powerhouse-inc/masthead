/**
 * The models of the sample. Which there are and what is said about privacy is
 * from the AI core, and `sample-ai.test.ts` compares them. The prices and what
 * was spent are invented.
 */
import type { SampleAi } from "../lib/memory-ai.js";
import type { AiModel } from "../lib/newsroom.js";

export const KEEPS_NOTHING =
  "OpenRouter sends this only to providers that agree not to keep prompts and answers. The one exception is what is flagged as sexual abuse of children, where the law can require it.";
export const MAY_KEEP =
  "A provider of this model may keep any request and its answer for a while, flagged or not, to look for abuse. It may not train on them. Other models keep nothing: an admin can choose one in settings.";
export const VIDEO_IS_KEPT =
  "There is no such promise for videos. The provider keeps the video for a while, so that it can be fetched, and may keep the prompt and the image, too. Providers that train on them are left out.";

const model = (
  id: string,
  name: string,
  maxUsd: number,
  mayKeep = false,
  priceFor = "one request for a draft of about 1,000 words",
): AiModel => ({
  id,
  name,
  maxUsd,
  priceFor,
  mayKeep,
  privacy: mayKeep ? MAY_KEEP : KEEPS_NOTHING,
});
const image = (id: string, name: string, maxUsd: number, mayKeep = false) =>
  model(id, name, maxUsd, mayKeep, "one image");
const video = (id: string, name: string, maxUsd: number): AiModel => ({
  ...model(id, name, maxUsd, true, "a video of 5 seconds at 720p"),
  privacy: VIDEO_IS_KEPT,
});

export const SAMPLE_AI: SampleAi = {
  offers: {
    text: {
      usualId: "anthropic/claude-sonnet-5.6",
      models: [
        model("anthropic/claude-sonnet-5.6", "Claude Sonnet 5.6", 0.041),
        model("anthropic/claude-haiku-5.5", "Claude Haiku 5.5", 0.012),
        model("google/gemini-3.8-flash", "Gemini 3.8 Flash", 0.006, true),
        model("openai/gpt-6.3-astra", "GPT-6.3 Astra", 0.052, true),
      ],
    },
    image: {
      usualId: "microsoft/mai-image-2.7",
      models: [
        image("microsoft/mai-image-2.7", "MAI-Image 2.7", 0.055),
        image("microsoft/mai-image-2.7-flash", "MAI-Image 2.7 Flash", 0.021),
        image("krea/krea-2-large", "Krea 2 Large", 0.09, true),
      ],
    },
    video: {
      usualId: "bytedance/seedance-2.6-flash",
      models: [
        video("bytedance/seedance-2.6-flash", "Seedance 2.6 Flash", 0.24),
        video("google/veo-3.1-lite", "Veo 3.1 Lite", 0.4),
        video("alibaba/wan-3.0", "Wan 3.0", 0.55),
      ],
    },
  },
  usedUsd: 6.42,
  runningVideos: 1,
  failedVideos: [
    {
      id: "failed-1",
      postId: "kettle",
      countedUsd: 0.9,
      correctedUsd: null,
      createdAt: "2027-01-09T14:20:00.000Z",
    },
  ],
};
