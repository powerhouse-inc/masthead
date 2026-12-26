import { describe, expect, it } from "vitest";
import { defaultFor } from "../../../subgraphs/masthead-api/ai/defaults.js";
import { GOOD_MODELS } from "../../../subgraphs/masthead-api/ai/documented.js";
import * as privacy from "../../../subgraphs/masthead-api/ai/privacy.js";
import {
  KEEPS_NOTHING,
  MAY_KEEP,
  SAMPLE_AI,
  VIDEO_IS_KEPT,
} from "./sample-ai.js";

describe("the AI of the sample", () => {
  it("says of privacy what the AI core says", () => {
    expect(KEEPS_NOTHING).toBe(privacy.KEEPS_NOTHING.text);
    expect(MAY_KEEP).toBe(privacy.MAY_KEEP.text);
    expect(VIDEO_IS_KEPT).toBe(privacy.VIDEO_IS_KEPT.text);
  });

  it("has the models that the core names", () => {
    for (const kind of ["text", "image", "video"] as const) {
      const { models, usualId } = SAMPLE_AI.offers[kind];
      expect(usualId).toBe(defaultFor(kind, {}));
      expect(models.map(({ id }) => id)).toEqual([...GOOD_MODELS[kind]]);
    }
  });
});
