import type { ImageOptions } from "./prices.js";
import type { Kind } from "./tables.js";
import { createTestAi } from "./testing.js";
import { usualPrice } from "./usual-price.js";

const test = await createTestAi();
afterAll(() => test.destroy());
beforeEach(() => test.clear());

/** Calls that worked, each as what it cost and what it could have cost. */
async function paid(kind: Kind, model: string, ...costs: [number, number][]) {
  const { budget } = test.kit();
  for (const [usd, maxUsd] of costs) {
    test.later(1);
    const call = { kind, model };
    const one = await budget.reserve("daily", "ada", maxUsd, true, call);
    await one.settle(usd);
  }
}

const usualImages = async (id: string, options: ImageOptions) => {
  const kit = test.kit();
  test.settings.imageModel = id;
  const model = await kit.models.chosen("image", "daily");
  return usualPrice(kit, "daily", "image", model, options);
};

describe("usualPrice", () => {
  it("is what the maker or the list says, before anything was made", async () => {
    // Google: 1,120 tokens for 1K, 1,680 for 2K, at $30 per million.
    const banana = "google/gemini-nano-banana-3";
    expect(await usualImages(banana, { count: 1, resolution: "1K" })).toBe(
      0.0336,
    );
    expect(await usualImages(banana, { count: 2, resolution: "2K" })).toBe(
      0.1008,
    );
    // 1,024 tokens at $34 per million.
    expect(await usualImages("microsoft/mai-image-2.7", { count: 1 })).toBe(
      0.034816,
    );
    // Paid by the image. The surcharges are for what is never asked for.
    expect(
      await usualImages("krea/krea-2-medium", { count: 2, resolution: "1K" }),
    ).toBe(0.06);
  });

  it("isn't known where nobody says it", async () => {
    const kit = test.kit();
    const writer = await kit.models.chosen("text", "daily");
    const options = { inputBytes: 1_000, maxTokens: 1_000 };
    expect(await usualPrice(kit, "daily", "text", writer, options)).toBeNull();
    const banana = "google/gemini-nano-banana-3";
    expect(await usualImages(banana, { count: 1 })).toBeNull();
    expect(
      await usualImages(banana, { count: 1, resolution: "3K" }),
    ).toBeNull();
  });

  it("is the median of the publication's own calls once there are some", async () => {
    const mai = "microsoft/mai-image-2.7";
    const most = 0.159744;
    await paid("image", mai, [0.03, most], [0.05, most], [0.036, most]);
    expect(await usualImages(mai, { count: 1 })).toBe(0.036);
    await paid("image", mai, [0.038, most]);
    expect(await usualImages(mai, { count: 1 })).toBe(0.037);
  });

  it("goes with how much is asked for", async () => {
    const mai = "microsoft/mai-image-2.7";
    // One image for 3 cents, and four for 12.
    await paid("image", mai, [0.03, 0.159744], [0.12, 4 * 0.159744]);
    expect(await usualImages(mai, { count: 1 })).toBe(0.03);
    expect(await usualImages(mai, { count: 3 })).toBeCloseTo(0.09, 5);
  });

  it("is never more than the highest price", async () => {
    const mai = "microsoft/mai-image-2.7";
    await paid("image", mai, [0.17, 0.159744]);
    expect(await usualImages(mai, { count: 1 })).toBe(0.159744);
  });

  it("is the median itself for a text", async () => {
    const kit = test.kit();
    const writer = await kit.models.chosen("text", "daily");
    await paid("text", writer.id, [0.01, 0.2], [0.03, 0.9], [0.02, 0.1]);
    const options = { inputBytes: 90_000, maxTokens: 8_000 };
    expect(await usualPrice(kit, "daily", "text", writer, options)).toBe(0.02);
    expect(await usualPrice(kit, "weekly", "text", writer, options)).toBeNull();
  });

  it("leaves the room for a video out that the highest price has", async () => {
    const kit = test.kit();
    const filmer = await kit.models.chosen("video", "daily");
    const clip = { seconds: 5, resolution: "720p", aspectRatio: "16:9" };
    // As on OpenRouter's page: $0.10152 a second.
    expect(await usualPrice(kit, "daily", "video", filmer, clip)).toBe(0.5076);
  });
});
