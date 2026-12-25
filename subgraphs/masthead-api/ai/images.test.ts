import { makeImages, planImages, shapeFor } from "./images.js";
import {
  breaksOff,
  createTestAi,
  DAILY,
  failsWith,
  KEY,
  says,
} from "./testing.js";

const code = (name: string) => ({ extensions: { code: name } });

const test = await createTestAi();
afterAll(() => test.destroy());
/** A model that has everything to choose from. */
beforeEach(async () => {
  await test.clear();
  test.settings.imageModel = "google/gemini-nano-banana-3";
});

const PNG = Buffer.alloc(64);
PNG.write("89504e470d0a1a0a0000000d494844520000038000000460", "hex");

const image =
  (cost: number | null = 0.04, file: Buffer = PNG) =>
  () =>
    Response.json({
      data: [{ b64_json: file.toString("base64"), media_type: "image/png" }],
      ...(cost !== null && { usage: { cost } }),
    });

const input = {
  publication: DAILY,
  actorId: "ada",
  prompt: "A quiet harbour",
  count: 1,
};
const make = (more: object = {}) =>
  makeImages(test.kit(), { ...input, ...more });

describe("makeImages", () => {
  it("saves each image, and gives what a post needs to know of it", async () => {
    test.answer(image());
    const { images, problem, prompt } = await make({
      shape: { min: 0.8, max: 1.91 },
    });
    expect(images).toEqual([
      {
        ref: "attachment://1",
        mimeType: "image/png",
        bytes: 64,
        width: 896,
        height: 1120,
      },
    ]);
    expect(problem).toBeNull();
    expect(prompt).toBe("A quiet harbour");
    expect(test.saved[0].name).toMatch(/^image-[\w-]+\.png$/);
    expect(test.saved[0].file.type).toBe("image/png");
    expect(test.sent[0].body).toEqual({
      model: "google/gemini-nano-banana-3",
      prompt: "A quiet harbour",
      n: 1,
      resolution: "1K",
      aspect_ratio: "4:5",
      provider: { zdr: true, data_collection: "deny" },
    });
    expect(await test.spends()).toMatchObject([{ kind: "image", usd: 0.04 }]);
  });

  it("makes four with a model that makes one at a time, in one reservation", async () => {
    test.answer(image(0.04), image(0.05), image(0.04), image(0.04));
    const { images } = await make({ count: 4 });
    expect(images).toHaveLength(4);
    expect(test.sent.map(({ body }) => body.n)).toEqual([1, 1, 1, 1]);
    const spends = await test.spends();
    expect(spends).toMatchObject([{ usd: 0.17 }]);
    expect(spends[0].maxUsd).toBeCloseTo(4 * 1.98558, 4);
  });

  it("keeps those that worked, and says why others are missing", async () => {
    test.answer(image(), failsWith(429), breaksOff, image());
    const { images, problem } = await make({ count: 4 });
    expect(images).toHaveLength(2);
    expect(problem).toMatch(/^2 of 4 images are missing\. .*too busy/);
    expect(test.sent).toHaveLength(4);
    // Two that are paid, a free refusal, and one that nobody knows about.
    expect((await test.spends())[0].usd).toBeCloseTo(0.08 + 1.98558, 5);
  });

  it("fails with the reason if none worked, and costs nothing", async () => {
    test.answer(failsWith(403));
    await expect(make()).rejects.toMatchObject(code("AI_REFUSED"));
    expect(await test.spends()).toMatchObject([{ usd: 0 }]);
  });

  it("doesn't save what isn't an image, though it is paid for", async () => {
    test.answer(image(0.04, Buffer.from("<svg onload='alert(1)'/>")));
    await expect(make()).rejects.toMatchObject(code("AI_NO_IMAGE"));
    expect(test.saved).toEqual([]);
    expect(await test.spends()).toMatchObject([{ usd: 0.04 }]);
  });

  it("doesn't save an image that is larger than a post may have", async () => {
    const large = Buffer.alloc(8 * 1024 * 1024 + 1);
    PNG.copy(large);
    test.answer(image(0.04, large));
    await expect(make()).rejects.toThrow(/8 MB/);
    expect(test.saved).toEqual([]);
  });

  it("counts what was paid even if saving fails", async () => {
    test.answer(image());
    const kit = {
      ...test.kit(),
      saveFile: () => Promise.reject(new Error(`disk full ${KEY}`)),
    };
    const failed = makeImages(kit, input);
    await expect(failed).rejects.toMatchObject(code("AI_NOT_SAVED"));
    await expect(failed).rejects.toThrow(/made and paid for/);
    await expect(failed).rejects.not.toThrow(KEY);
    expect(await test.spends()).toMatchObject([{ usd: 0.04 }]);
    expect(test.lines.join()).not.toContain(KEY);
  });

  it("counts an answer without a price at its highest price", async () => {
    test.answer(image(null));
    await make();
    expect((await test.spends())[0].usd).toBeGreaterThan(1.9);
  });

  it("starts from an image that is given", async () => {
    test.answer(image());
    await make({ from: new Blob([PNG], { type: "text/html" }) });
    expect(test.sent[0].body.input_references).toEqual([
      {
        type: "image_url",
        image_url: { url: `data:image/png;base64,${PNG.toString("base64")}` },
      },
    ]);
    await expect(make({ from: new Blob(["<svg/>"]) })).rejects.toThrow(
      /JPEG, PNG, WebP or GIF/,
    );
  });

  it("drafts a prompt from the post if there is none", async () => {
    test.answer(says({ prompt: "Gulls over a pier" }, 0.01), image());
    const { prompt, notes } = await make({
      prompt: undefined,
      post: { title: "Harbour reopens", excerpt: "", text: "It is open." },
    });
    expect(prompt).toBe("Gulls over a pier");
    expect(notes).toEqual([]);
    expect(test.sent[1].body.prompt).toBe("Gulls over a pier");
    expect(await test.spends()).toMatchObject([
      { kind: "image", usd: 0.04 },
      { kind: "text", usd: 0.01 },
    ]);
  });

  it("reserves for the image first, and lets go of it without a prompt", async () => {
    test.answer(failsWith(503));
    const post = { title: "Harbour reopens", excerpt: "", text: "It is open." };
    await expect(make({ prompt: "", post })).rejects.toMatchObject(
      code("AI_BUSY"),
    );
    expect((await test.spends()).map(({ usd }) => usd)).toEqual([0, 0]);

    test.settings.monthlyBudgetUsd = 1;
    await expect(make({ prompt: "", post })).rejects.toMatchObject(
      code("AI_BUDGET"),
    );
    expect(test.sent).toHaveLength(1);
  });

  it("asks for several at once where the model can do that", async () => {
    const kit = test.kit();
    const model = await kit.models.chosen("image", "daily");
    vi.spyOn(kit.models, "chosen").mockResolvedValue({ ...model, perCall: 3 });
    test.answer(image(), image());
    await makeImages(kit, { ...input, count: 4 });
    expect(test.sent.map(({ body }) => body.n)).toEqual([3, 1]);
  });

  it("names no resolution to the default model, which has no choice", async () => {
    test.settings.imageModel = null;
    // Enough for one image, but not for what others may cost at most.
    test.settings.monthlyBudgetUsd = 0.16;
    test.answer(image());
    await make({ shape: { min: 0.8, max: 1.91 } });
    expect(test.sent[0].body).toMatchObject({
      model: "microsoft/mai-image-2.7",
      aspect_ratio: "1:1",
    });
    expect(test.sent[0].body).not.toHaveProperty("resolution");
  });

  it.each([0, 5, 1.5, NaN])("makes 1 to 4, not %s", async (count) => {
    await expect(make({ count })).rejects.toMatchObject(code("AI_BAD_INPUT"));
    expect(await test.spends()).toEqual([]);
  });

  it("refuses what it can't ask for, before it costs anything", async () => {
    for (const wrong of [
      { prompt: undefined },
      { prompt: "a".repeat(4_001) },
      { shape: { min: 30, max: 40 } },
      { shape: "7:3" },
      { resolution: "3K" },
    ]) {
      await expect(make(wrong)).rejects.toThrow();
    }
    expect(test.sent).toEqual([]);
    expect(await test.spends()).toEqual([]);
  });
});

describe("planImages", () => {
  it("says the highest price before anything is asked for", async () => {
    const plan = await planImages(test.kit(), "daily", { count: 2 });
    expect(plan.maxUsd).toBeCloseTo(2 * 1.98558, 5);
    expect(plan.usualUsd).toBeCloseTo(2 * 0.0336, 5);
    test.answer(image(), image());
    await make({ count: 2 });
    expect((await test.spends())[0].maxUsd).toBe(plan.maxUsd);
  });
});

describe("shapeFor", () => {
  const ratios = ["1:1", "4:5", "16:9", "9:16", "21:9"];

  it("takes the shape that is asked for", () => {
    expect(shapeFor(ratios, "9:16")).toBe("9:16");
    expect(shapeFor(ratios, "5:7")).toBeNull();
  });

  it("finds one that a channel takes", () => {
    expect(shapeFor(ratios, { min: 0.8, max: 1.91 })).toBe("4:5");
    expect(shapeFor(ratios, { min: 0.95, max: 1.05 })).toBe("1:1");
    expect(shapeFor(ratios, { min: 2, max: 3 })).toBe("21:9");
    expect(shapeFor(ratios, { min: 5, max: 6 })).toBeNull();
  });

  it("is wide without a wish", () => {
    expect(shapeFor(ratios)).toBe("16:9");
    expect(shapeFor(["1:1"])).toBe("1:1");
  });
});
