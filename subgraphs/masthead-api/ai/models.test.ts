import { createClient } from "./client.js";
import type { Environment } from "./deps.js";
import { createModels, maxPrice, type ModelOf } from "./models.js";
import { createLastLists } from "./last-lists.js";
import { createTestAi } from "./testing.js";
import { LISTS } from "./testing-lists.js";
import type { Kind } from "./tables.js";

const code = (name: string) => ({ extensions: { code: name } });

let at: Date;
let asked: string[];
let lists: Record<string, unknown>;
let chosen: Record<`${Kind}Model`, string | null>;

beforeEach(() => {
  at = new Date("2026-12-25T12:00:00Z");
  asked = [];
  lists = structuredClone(LISTS);
  chosen = { textModel: null, imageModel: null, videoModel: null };
});

function modelsWith(env: Environment = {}) {
  const client = createClient(
    {
      fetch: (url) => {
        const path = (url as string).replace(
          "https://openrouter.ai/api/v1",
          "",
        );
        asked.push(path);
        return Promise.resolve(
          path in lists
            ? Response.json(lists[path])
            : new Response("", { status: 500 }),
        );
      },
      key: () => Promise.resolve(null),
      log: () => {},
    },
    env,
  );
  return createModels(
    {
      now: () => at,
      settings: () => Promise.resolve({ ...chosen, monthlyBudgetUsd: 20 }),
      tooDear: { blockedFor: () => Promise.resolve(new Set()) },
      lastLists: {
        read: () => Promise.resolve(undefined),
        save: () => Promise.resolve(),
      },
      log: () => {},
    },
    client,
    env,
  );
}

const ids = async (kind: Kind) =>
  (await modelsWith().offered(kind)).map(({ id }) => id);

async function model<K extends Kind>(kind: K, id: string): Promise<ModelOf<K>> {
  const found = (await modelsWith().offered(kind)).find((one) => one.id === id);
  if (!found) throw new Error(`${id} isn't offered`);
  return found;
}

/** The entry of a list, to change it. */
const entry = (path: string, id: string) =>
  (lists[path] as { data: Record<string, unknown>[] }).data.find(
    (one) => one.id === id || one.model_id === id,
  ) as Record<string, unknown>;

describe("offered", () => {
  it("has text models with zero retention and a price", async () => {
    // Not the batch variant, the router without a price, the one that makes
    // images, nor the one that no provider runs without keeping anything. And
    // none whose cost has no limit: one searches by itself, one thinks beyond
    // `max_tokens`, and one doesn't take `max_tokens` at all.
    expect(await ids("text")).toEqual([
      "anthropic/claude-sonnet-5.6",
      "openai/gpt-6.3-astra",
    ]);
  });

  it("has image models with zero retention that need no image", async () => {
    expect(await ids("image")).toEqual([
      "microsoft/mai-image-2.7",
      "krea/krea-2-medium",
      "google/gemini-nano-banana-3",
    ]);
  });

  it("has video models that work from a text alone", async () => {
    expect(await ids("video")).toEqual([
      "bytedance/seedance-2.6-flash",
      "google/veo-3.1-lite",
      "x-ai/grok-imagine-video",
    ]);
  });

  it("starts with models whose providers keep nothing at all", async () => {
    const marks = async (kind: Kind) =>
      (await modelsWith().offered(kind)).map((one) => one.providerMayKeep);
    expect(await marks("text")).toEqual([false, true]);
    expect(await marks("image")).toEqual([false, false, true]);
  });

  it("says what each one can do", async () => {
    expect(await model("image", "google/gemini-nano-banana-3")).toMatchObject({
      name: "Google: Nano Banana 3",
      resolutions: ["1K", "2K", "4K", "8K"],
      perCall: 1,
      takesImage: true,
      providerMayKeep: true,
    });
    expect(await model("video", "bytedance/seedance-2.6-flash")).toMatchObject({
      resolutions: ["720p", "1080p"],
      takesFirstFrame: true,
      hasAudioChoice: true,
    });
    // -1 lets the model choose the length, and so the price. Under 4 seconds,
    // a provider may bill for more than was asked for.
    for (const id of [
      "bytedance/seedance-2.6-flash",
      "x-ai/grok-imagine-video",
    ]) {
      expect((await model("video", id)).seconds[0]).toBe(4);
    }
  });

  it("leaves out a model with a price that can't be read", async () => {
    entry("/endpoints/zdr", "anthropic/claude-sonnet-5.6").pricing = {
      prompt: "soon",
      completion: "0.00001",
    };
    expect(await ids("text")).not.toContain("anthropic/claude-sonnet-5.6");
  });

  it("leaves out a text model with a price that isn't known", async () => {
    const sonnet = entry("/endpoints/zdr", "anthropic/claude-sonnet-5.6");
    const pricing = sonnet.pricing as object;
    sonnet.pricing = { ...pricing, moon_phase: "0" };
    expect(await ids("text")).toContain("anthropic/claude-sonnet-5.6");
    for (const wrong of [
      { moon_phase: "0.5" },
      { request: "soon" },
      { overrides: [{ moon_phase: "0.5" }] },
      { overrides: [{ min_words: 7, prompt: "0.1" }] },
    ]) {
      sonnet.pricing = { ...pricing, ...wrong };
      expect(await ids("text")).not.toContain("anthropic/claude-sonnet-5.6");
    }
  });

  it("leaves out by name what searches or thinks without a limit", async () => {
    const names = [
      "perplexity/sonar",
      "openai/o9-deep-research",
      "openai/gpt-7-search-preview",
      "x-ai/grok-5",
      "x-ai/grok-4.20-multi-agent",
    ];
    for (const id of names) {
      lists = structuredClone(LISTS);
      for (const path of ["/models", "/endpoints/zdr"]) {
        const one = entry(path, "anthropic/claude-sonnet-5.6");
        one[path === "/models" ? "id" : "model_id"] = id;
      }
      // Every provider of it needs the new name.
      const { data } = lists["/endpoints/zdr"] as {
        data: { model_id: string }[];
      };
      for (const one of data) {
        if (one.model_id === "anthropic/claude-sonnet-5.6") one.model_id = id;
      }
      expect(await ids("text")).toEqual(["openai/gpt-6.3-astra"]);
    }
  });

  it("goes on without an image model whose prices can't be read", async () => {
    const path = "/images/models/krea/krea-2-medium/endpoints";
    const page = lists[path];
    delete lists[path];
    const models = modelsWith();
    const found = async () =>
      (await models.offered("image")).map(({ id }) => id);
    expect(await found()).toEqual([
      "microsoft/mai-image-2.7",
      "google/gemini-nano-banana-3",
    ]);
    chosen.imageModel = "krea/krea-2-medium";
    await expect(models.chosen("image", "daily")).rejects.toMatchObject(
      code("AI_NO_LIST"),
    );
    // It is tried again soon, and not only in an hour.
    lists[path] = page;
    at = new Date(at.getTime() + 60_000);
    expect(await found()).toContain("krea/krea-2-medium");
  });

  it("leaves out a video model with a kind of price that isn't known", async () => {
    entry("/videos/models", "google/veo-3.1-lite").pricing_skus = {
      duration_seconds: "0.1",
      surcharge_per_moon_phase: "3",
    };
    expect(await ids("video")).not.toContain("google/veo-3.1-lite");
  });

  it("is read once an hour, also when several ask at once", async () => {
    const models = modelsWith();
    await Promise.all([models.offered("text"), models.offered("text")]);
    expect(asked).toEqual(["/models", "/endpoints/zdr"]);
    at = new Date(at.getTime() + 59 * 60_000);
    await models.offered("text");
    expect(asked).toHaveLength(2);
    at = new Date(at.getTime() + 60_000);
    await models.offered("text");
    expect(asked).toHaveLength(4);
  });

  it("is asked for again after a failure", async () => {
    const all = lists["/models"];
    delete lists["/models"];
    const models = modelsWith();
    await expect(models.offered("text")).rejects.toMatchObject(
      code("AI_NO_LIST"),
    );
    lists["/models"] = all;
    expect(await models.offered("text")).toHaveLength(2);
  });

  it("ignores entries that make no sense", async () => {
    (lists["/models"] as { data: unknown[] }).data.push(null, 7, { id: 1 });
    expect(await ids("text")).toHaveLength(2);
  });
});

describe("chosen", () => {
  it("is the default without a setting", async () => {
    const models = modelsWith();
    expect((await models.chosen("text", "daily")).id).toBe(
      "anthropic/claude-sonnet-5.6",
    );
    expect((await models.chosen("image", "daily")).id).toBe(
      "microsoft/mai-image-2.7",
    );
    expect((await models.chosen("video", "daily")).id).toBe(
      "bytedance/seedance-2.6-flash",
    );
  });

  it("is what the server or the publication sets", async () => {
    const env = {
      MASTHEAD_AI_MODEL: "openai/gpt-6.3-astra",
      MASTHEAD_IMAGE_MODEL: "krea/krea-2-medium",
      MASTHEAD_VIDEO_MODEL: "google/veo-3.1-lite",
    };
    const models = modelsWith(env);
    expect((await models.chosen("text", "daily")).id).toBe(
      "openai/gpt-6.3-astra",
    );
    expect((await models.chosen("image", "daily")).id).toBe(
      "krea/krea-2-medium",
    );
    expect((await models.chosen("video", "daily")).id).toBe(
      "google/veo-3.1-lite",
    );
    chosen.textModel = "anthropic/claude-sonnet-5.6";
    expect((await models.chosen("text", "daily")).id).toBe(
      "anthropic/claude-sonnet-5.6",
    );
    chosen.textModel = "";
    expect((await models.chosen("text", "daily")).id).toBe(
      "openai/gpt-6.3-astra",
    );
  });

  it("is never another one when it is gone", async () => {
    lists["/models"] = { data: [] };
    await expect(modelsWith().chosen("text", "daily")).rejects.toThrow(
      /default model for text, anthropic\/claude-sonnet-5\.6, isn't offered any more.*MASTHEAD_AI_MODEL/,
    );
    chosen.textModel = "openai/gpt-6.3-astra";
    await expect(modelsWith().chosen("text", "daily")).rejects.toThrow(
      /openai\/gpt-6\.3-astra isn't offered any more\. An admin can choose/,
    );
  });
});

describe("maxPrice", () => {
  describe("of a text", () => {
    it("takes every byte for a token, and all of the answer's room", async () => {
      const sonnet = await model("text", "anthropic/claude-sonnet-5.6");
      // Written to a cache, input costs $2.50 per million. A thousand more
      // are for what a provider puts around the messages.
      expect(
        maxPrice("text", sonnet, { inputBytes: 9_000, maxTokens: 4_000 }),
      ).toBe(0.025 + 0.04);
    });

    it("is that of the dearest provider", async () => {
      const gpt = await model("text", "openai/gpt-6.3-astra");
      expect(
        maxPrice("text", gpt, { inputBytes: 9_000, maxTokens: 1_000 }),
      ).toBe(0.2 + 0.08);
    });

    it("counts a surcharge for long input only where it can apply", async () => {
      const gpt = await model("text", "openai/gpt-6.3-astra");
      expect(
        maxPrice("text", gpt, { inputBytes: 299_000, maxTokens: 1_000 }),
      ).toBe(12 + 0.12);
    });
  });

  describe("of images", () => {
    it("is at most 20 cents each with the default", async () => {
      const usual = await modelsWith().chosen("image", "daily");
      for (const from of [false, true]) {
        const usd = maxPrice("image", usual, { count: 1, from }) as number;
        // Microsoft's limit of 4,096 tokens, not the list's 1,024.
        expect(usd).toBeGreaterThan(4_096 * 0.000_034);
        expect(usd).toBeLessThan(from ? 0.18 : 0.16);
      }
    });

    it("is by the maker's limit, whatever the list says", async () => {
      entry("/endpoints/zdr", "microsoft/mai-image-2.7").max_completion_tokens =
        32_000;
      const mai = await model("image", "microsoft/mai-image-2.7");
      expect(maxPrice("image", mai, { count: 1 })).toBeCloseTo(
        4_096 * 0.000_034 + 4_096 * 0.000_005,
        5,
      );
    });

    it("is all that the model can write, where tokens are paid", async () => {
      const banana = await model("image", "google/gemini-nano-banana-3");
      const one = 65_536 * 0.000_03 + 13_000 * 0.000_001_5;
      expect(
        maxPrice("image", banana, { count: 1, resolution: "1K" }),
      ).toBeCloseTo(one, 5);
      expect(
        maxPrice("image", banana, { count: 4, resolution: "1K" }),
      ).toBeCloseTo(4 * one, 5);
    });

    it("adds an image to start from", async () => {
      const banana = await model("image", "google/gemini-nano-banana-3");
      const from = maxPrice("image", banana, {
        count: 1,
        resolution: "1K",
        from: true,
      });
      expect(from).toBeCloseTo(65_536 * 0.000_03 + 131_072 * 0.000_001_5, 5);
    });

    it("is the dearest variant, where images are paid", async () => {
      const krea = await model("image", "krea/krea-2-medium");
      expect(maxPrice("image", krea, { count: 3, resolution: "1K" })).toBe(
        0.12,
      );
    });

    it("isn't known for a size that the model doesn't have", async () => {
      const krea = await model("image", "krea/krea-2-medium");
      expect(
        maxPrice("image", krea, { count: 1, resolution: "8K" }),
      ).toBeNull();
      expect(maxPrice("image", krea, { count: 0 })).toBeNull();
    });
  });

  describe("of a video", () => {
    const clip = { seconds: 5, resolution: "720p", aspectRatio: "16:9" };

    it("counts tokens as OpenRouter does, with some room", async () => {
      const seedance = await model("video", "bytedance/seedance-2.6-flash");
      // OpenRouter's page says $0.10152 a second at 720p, $0.20412 at 1080p.
      const small = maxPrice("video", seedance, clip) as number;
      expect(small).toBeGreaterThan(5 * 0.10152);
      expect(small).toBeLessThan(5 * 0.10152 * 1.1);
      const large = maxPrice("video", seedance, {
        ...clip,
        resolution: "1080p",
      }) as number;
      expect(large).toBeGreaterThan(5 * 0.20412);
      expect(large).toBeLessThan(5 * 0.20412 * 1.1);
    });

    it("counts the pixels of the shape, and any shape for a first frame", async () => {
      const seedance = await model("video", "bytedance/seedance-2.6-flash");
      const at1080 = (aspectRatio: string, firstFrame = false) =>
        maxPrice("video", seedance, {
          seconds: 5,
          resolution: "1080p",
          aspectRatio,
          firstFrame,
        }) as number;
      expect(at1080("1:1")).toBeLessThan(at1080("16:9"));
      expect(at1080("21:9")).toBeGreaterThan(at1080("16:9"));
      expect(at1080("1:1", true)).toBe(at1080("21:9"));
    });

    it("is by the second, resolution and sound", async () => {
      const veo = await model("video", "google/veo-3.1-lite");
      const eight = { ...clip, seconds: 8 };
      expect(maxPrice("video", veo, { ...eight, audio: true })).toBe(0.4);
      expect(maxPrice("video", veo, { ...eight, audio: false })).toBe(0.24);
      expect(
        maxPrice("video", veo, { ...eight, resolution: "1080p", audio: true }),
      ).toBe(0.64);
    });

    it("counts at least five seconds", async () => {
      const veo = await model("video", "google/veo-3.1-lite");
      expect(maxPrice("video", veo, { ...clip, seconds: 4 })).toBe(0.25);
      expect(maxPrice("video", veo, { ...clip, seconds: 6 })).toBe(0.3);
    });

    it("counts the sound of a model that always makes some", async () => {
      const veo = await model("video", "google/veo-3.1-lite");
      const silent = { ...clip, seconds: 8, audio: false };
      expect(maxPrice("video", { ...veo, hasAudioChoice: false }, silent)).toBe(
        0.4,
      );
    });

    it("adds what a first frame costs, and reads cents as cents", async () => {
      const grok = await model("video", "x-ai/grok-imagine-video");
      expect(maxPrice("video", grok, clip)).toBe(0.35);
      expect(maxPrice("video", grok, { ...clip, firstFrame: true })).toBe(
        0.352,
      );
    });

    it("is at least what the model charges for any clip", async () => {
      entry("/videos/models", "x-ai/grok-imagine-video").pricing_skus = {
        cents_per_second_output: "2",
        minimum_cents_per_generation: "56",
      };
      const grok = await model("video", "x-ai/grok-imagine-video");
      expect(maxPrice("video", grok, clip)).toBe(0.56);
    });

    it("isn't known for what the model can't make", async () => {
      const veo = await model("video", "google/veo-3.1-lite");
      for (const wrong of [
        { seconds: 5 },
        { seconds: -1 },
        { seconds: 8, resolution: "4K" },
        { seconds: 8, aspectRatio: "1:1" },
      ]) {
        expect(maxPrice("video", veo, { ...clip, ...wrong })).toBeNull();
      }
    });
  });
});

describe("the last lists", () => {
  it("keep a whole one in place of one with holes, and none of another service", async () => {
    const ai = await createTestAi();
    try {
      const of = (env: Environment = {}) => createLastLists(ai.deps, env);
      const [one, two] = ["a/one", "a/two"].map((id) => ({
        ...{ id, name: id, providerMayKeep: false },
      }));
      await expect(of().read("text")).resolves.toBeUndefined();
      await of().save("text", { models: [one], isWhole: false });
      await of().save("text", { models: [one, two], isWhole: true });
      await of().save("text", { models: [two], isWhole: false });
      await expect(of().read("text")).resolves.toEqual({
        ...{ models: [one, two], isWhole: true, isOld: false },
      });
      await of().save("text", { models: [two], isWhole: true });
      expect((await of().read("text"))?.models).toEqual([two]);
      await expect(of().read("image")).resolves.toBeUndefined();
      const other = of({ MASTHEAD_AI_BASE_URL: "https://ai.example/v1" });
      await expect(other.read("text")).resolves.toBeUndefined();
    } finally {
      await ai.destroy();
    }
  });
});
