import { makeImages } from "./images.js";
import { startAi } from "./kit.js";
import { LISTS } from "./testing-lists.js";
import { createTestAi, DAILY, KEY, says } from "./testing.js";
import { check } from "./text.js";

const test = await createTestAi();
afterAll(() => test.destroy());
beforeEach(async () => {
  await test.clear();
  test.settings.textModel = GPT;
});

const GPT = "openai/gpt-6.3-astra";
const SONNET = "anthropic/claude-sonnet-5.6";
const DAY = 86_400;
const code = (name: string) => ({ extensions: { code: name } });
const post = { title: "", excerpt: "", text: "The mayor resigns" };

/** A check, whose highest price with either model is well below a dollar. */
const checkFor = (usd: number, publication = "daily", kit = test.kit()) => {
  test.answer(says({ remarks: [] }, usd));
  return check(kit, {
    publication: { ...DAILY, id: publication },
    actorId: "ada",
    post,
  });
};
const chosen = (publication: string) =>
  test.kit().models.chosen("text", publication);
const offered = async (publication?: string) =>
  (await test.kit().models.offered("text", publication)).map(({ id }) => id);

describe("on a publication's own key", () => {
  beforeEach(() => {
    test.state.key = { key: KEY, own: true };
  });

  it("one call that cost too much blocks a model for that publication", async () => {
    // The answer that was paid for is still given.
    expect(await checkFor(2)).toMatchObject({ remarks: [] });
    await expect(chosen("daily")).rejects.toMatchObject(
      code("AI_MODEL_TOO_DEAR"),
    );
    expect(await offered("daily")).toEqual([SONNET]);
    expect(test.sent).toHaveLength(1);

    expect((await chosen("weekly")).id).toBe(GPT);
    expect(await offered("weekly")).toContain(GPT);
    expect(await offered()).toContain(GPT);
  });

  it("never blocks one for others, however often it happens", async () => {
    test.settings.monthlyBudgetUsd = 100;
    for (const name of ["a", "b", "c"]) await checkFor(2, name);
    expect((await chosen("weekly")).id).toBe(GPT);
  });

  it("can block the default, and names another good one", async () => {
    test.settings.textModel = null;
    await checkFor(2);
    await expect(chosen("daily")).rejects.toThrow(
      new RegExp(`${SONNET} costs more .*choose ${GPT.replace("/", "\\/")} in`),
    );
    expect((await chosen("weekly")).id).toBe(SONNET);
  });
});

describe("on the server's key", () => {
  it("the second such call within a week blocks a model for all", async () => {
    await checkFor(2, "a");
    expect((await chosen("daily")).id).toBe(GPT);
    test.later(6 * DAY);
    await checkFor(2, "b");
    await expect(chosen("daily")).rejects.toThrow(
      /costs more than its price list says.*choose anthropic\/claude-sonnet-5\.6 in settings/,
    );
    expect(await offered("daily")).toEqual([SONNET]);
    expect(await offered()).toEqual([SONNET]);
  });

  it("two calls that are more than a week apart don't", async () => {
    await checkFor(2);
    test.later(8 * DAY);
    await checkFor(2);
    expect((await chosen("daily")).id).toBe(GPT);
  });

  it("never blocks the default, but says so at each call and start", async () => {
    test.settings.textModel = null;
    for (let n = 0; n < 3; n++) await checkFor(2);
    expect((await chosen("daily")).id).toBe(SONNET);
    expect(await offered("daily")).toContain(SONNET);
    expect(test.lines).toHaveLength(6);
    expect(test.lines[0]).toMatch(
      /anthropic\/claude-sonnet-5\.6 cost \$2 .*\$0\.\d+.*default/,
    );
    expect((await test.spends()).map(({ usd }) => usd)).toEqual([2, 2, 2]);

    test.lines.length = 0;
    await startAi(test.deps, {});
    expect(test.lines).toEqual([
      expect.stringMatching(/anthropic\/claude-sonnet-5\.6.*3 calls.*\$2/),
    ]);
    // Another one is the default now, so this one can be blocked.
    test.lines.length = 0;
    const kit = await startAi(test.deps, { MASTHEAD_AI_MODEL: GPT });
    expect(test.lines).toEqual([]);
    const ids = (await kit.models.offered("text")).map(({ id }) => id);
    expect(ids).toEqual([GPT]);
  });
});

describe("a block", () => {
  it("ends after a week, with and without a restart", async () => {
    const kit = test.kit();
    await checkFor(2, "daily", kit);
    await checkFor(2, "daily", kit);
    test.later(6.9 * DAY);
    await expect(kit.models.chosen("text", "daily")).rejects.toMatchObject(
      code("AI_MODEL_TOO_DEAR"),
    );
    test.later(0.2 * DAY);
    expect((await kit.models.chosen("text", "daily")).id).toBe(GPT);
    expect((await chosen("daily")).id).toBe(GPT);
  });

  it("doesn't come from up to a tenth more", async () => {
    const kit = test.kit();
    const paid = {
      kind: "text",
      model: GPT,
      publicationId: "daily",
      own: false,
    } as const;
    for (let n = 0; n < 3; n++) {
      await kit.tooDear.check(paid, 1.1, 1, () => Promise.resolve(1));
    }
    expect((await chosen("daily")).id).toBe(GPT);
    expect(test.lines).toEqual([]);
  });

  it("doesn't come from a price that went up meanwhile", async () => {
    const kit = test.kit();
    await kit.models.offered("text");
    test.later(120);
    // The list says ten times as much by now.
    const zdr = structuredClone(LISTS["/endpoints/zdr"]) as {
      data: { model_id: string; pricing: Record<string, unknown> }[];
    };
    for (const { model_id, pricing } of zdr.data) {
      if (model_id !== GPT) continue;
      pricing.completion = "0.0008";
    }
    test.lists["/endpoints/zdr"] = zdr;
    await checkFor(2, "daily", kit);
    await checkFor(2, "daily", kit);
    expect((await kit.models.chosen("text", "daily")).id).toBe(GPT);
    expect(test.lines.join()).not.toMatch(/price list/);
    // And the new price counts from now on.
    expect((await test.spends()).at(-1)?.maxUsd).toBeGreaterThan(8);
  });

  it("doesn't come while the price list can't be read again", async () => {
    const kit = test.kit();
    await kit.models.offered("text");
    test.later(120);
    test.lists["/models"] = undefined;
    await checkFor(2, "daily", kit);
    await checkFor(2, "daily", kit);
    test.lists = {};
    expect((await chosen("daily")).id).toBe(GPT);
  });

  it("says in the log which model, both figures, and nothing else", async () => {
    await checkFor(2);
    await checkFor(2);
    const lines = test.lines.filter((line) => line.includes("price list"));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/openai\/gpt-6\.3-astra cost \$2 .*\$0\.\d+/);
    const all = [...test.lines, await test.stored()].join();
    expect(all).not.toContain("mayor");
    expect(all).not.toContain(KEY);
  });

  it("goes by each image, not by all that were reserved", async () => {
    const png = Buffer.from("89504e470d0a1a0a".padEnd(64, "0"), "hex");
    const image = (cost: number) => () =>
      Response.json({
        data: [{ b64_json: png.toString("base64") }],
        usage: { cost },
      });
    test.settings.imageModel = "krea/krea-2-medium";
    test.answer(image(0.01), image(0.06), image(0.06));
    const asker = { publication: DAILY, actorId: "ada" };
    await makeImages(test.kit(), { ...asker, prompt: "A pier", count: 3 });
    await expect(test.kit().models.chosen("image", "daily")).rejects.toThrow(
      /choose microsoft\/mai-image-2\.7 in settings/,
    );
  });
});
