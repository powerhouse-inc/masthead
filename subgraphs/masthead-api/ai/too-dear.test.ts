import { makeImages } from "./images.js";
import { createTestAi, DAILY, KEY, says } from "./testing.js";
import { check } from "./text.js";

const test = await createTestAi();
afterAll(() => test.destroy());
beforeEach(() => test.clear());

const SONNET = "anthropic/claude-sonnet-5.6";
const DAY = 86_400;
const code = (name: string) => ({ extensions: { code: name } });

const input = {
  publication: DAILY,
  actorId: "ada",
  post: { title: "", excerpt: "", text: "The mayor resigns" },
};
/** A check that costs this much. Its highest price is about six cents. */
const checkFor = (usd: number, kit = test.kit()) => {
  test.answer(says({ remarks: [] }, usd));
  return check(kit, input);
};
const offered = async (kit = test.kit()) =>
  (await kit.models.offered("text")).map(({ id }) => id);

describe("a call that costs more than it can by the price list", () => {
  it("still gives its answer, and is the last one with that model", async () => {
    const kit = test.kit();
    // Less than what is reserved, which is for asking twice.
    expect(await checkFor(0.12, kit)).toEqual({ remarks: [] });
    const [{ usd, maxUsd }] = await test.spends();
    expect(usd).toBe(0.12);
    expect(maxUsd).toBeGreaterThan(0.12);

    expect(await offered(kit)).not.toContain(SONNET);
    await expect(check(kit, input)).rejects.toMatchObject(
      code("AI_MODEL_TOO_DEAR"),
    );
    expect(test.sent).toHaveLength(1);
  });

  it("is in the log once, with both figures and nothing else", async () => {
    const kit = test.kit();
    const tooDear = says({ remarks: [] }, 0.12);
    test.answer(tooDear, tooDear);
    await Promise.all([check(kit, input), check(kit, input)]);
    expect(test.lines).toEqual([
      expect.stringMatching(
        /anthropic\/claude-sonnet-5\.6 cost \$0\.12 .*\$0\.0\d+/,
      ),
    ]);
    const all = [...test.lines, await test.stored()].join();
    expect(all).not.toContain("mayor");
    expect(all).not.toContain(KEY);
  });

  it("doesn't matter up to a tenth", async () => {
    await checkFor(0.01);
    const kit = test.kit();
    const model = await kit.models.chosen("text", "daily");
    const reservation = await kit.budget.reserve("daily", "ada", 1, true, {
      kind: "text",
      model: model.id,
    });
    await reservation.settle(1.1);
    expect(await offered()).toContain(SONNET);
    expect(test.lines).toEqual([expect.stringMatching(/more than/)]);
  });

  it("keeps the model out after a restart, for a week", async () => {
    const kit = test.kit();
    await checkFor(0.12, kit);
    test.later(6 * DAY);
    expect(await offered(test.kit())).not.toContain(SONNET);
    test.later(2 * DAY);
    expect(await offered(test.kit())).toContain(SONNET);
    // Without a restart, it stays out.
    expect(await offered(kit)).not.toContain(SONNET);
  });

  it("counts from the last time that it cost too much", async () => {
    const [one, other] = [test.kit(), test.kit()];
    await checkFor(0.12, one);
    test.later(5 * DAY);
    const again = await other.budget.reserve("daily", "ada", 0.1, true, {
      kind: "text",
      model: SONNET,
    });
    await again.settle(0.2);
    test.later(5 * DAY);
    expect(await offered(test.kit())).not.toContain(SONNET);
  });

  it("keeps the model out for this process if it can't be stored", async () => {
    const kit = test.kit();
    vi.spyOn(test.db, "insertInto").mockImplementation(() => {
      throw new Error("gone");
    });
    test.answer(says({ remarks: [] }, 0.12));
    await check(kit, input);
    vi.restoreAllMocks();
    expect(await offered(kit)).not.toContain(SONNET);
    expect(await offered(test.kit())).toContain(SONNET);
  });

  it("goes by each image, not by all that were reserved", async () => {
    const png = Buffer.from("89504e470d0a1a0a".padEnd(64, "0"), "hex");
    const image = (cost: number) => () =>
      Response.json({
        data: [{ b64_json: png.toString("base64") }],
        usage: { cost },
      });
    test.answer(image(0.03), image(0.2));
    const kit = test.kit();
    const asker = { publication: DAILY, actorId: "ada" };
    await makeImages(kit, { ...asker, prompt: "A pier", count: 2 });
    const ids = (await kit.models.offered("image")).map(({ id }) => id);
    expect(ids).not.toContain("microsoft/mai-image-2.7");
    expect(ids).toContain("krea/krea-2-medium");
  });
});
