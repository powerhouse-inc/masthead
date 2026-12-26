/** What a page is told of the AI, without asking anybody outside for it. */
import type { RoomAnswer } from "../../../lib/page-copy.js";
import { createTestAiApi, KEY, request, says } from "../ai-api/testing.js";
import { PEOPLE } from "../testing.js";
import { forgetFacts } from "./facts.js";
import { forgetRooms } from "./rooms.js";

const { admin, editor, author } = PEOPLE;
const test = await createTestAiApi();
afterAll(() => test.destroy());

let asked: string[];
beforeEach(async () => {
  await test.clear();
  forgetFacts();
  asked = [];
  const { deps } = test.service;
  const real = deps.fetch;
  vi.spyOn(deps, "fetch").mockImplementation((url, init) => {
    asked.push(new URL(url as string).pathname);
    return real(url, init);
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const aiFor = async (who: string) => {
  const { around } = await test.run<RoomAnswer>("mastheadRoom", {}, who);
  return around!.ai;
};
/** So much later, as the rooms count it. */
const later = (ms: number) => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + ms });
};
const MINUTE = 60_000;

it("asks nobody outside while pages are open, whoever has them open", async () => {
  for (const [round, who] of [author, editor, admin, author].entries()) {
    const { key, missing, text } = await aiFor(who);
    expect({ key, missing }).toEqual({ key: "SWITCHBOARD", missing: null });
    // Nobody has looked at the models yet, and it says so.
    expect(text).toMatchObject({
      ...{ model: "anthropic/claude-sonnet-5.6", mayKeep: true, problem: null },
      privacy: expect.stringMatching(/hasn't looked up/) as string,
    });
    later((round + 1) * 60 * MINUTE);
  }
  expect(asked).toEqual([]);
});

it("knows what the last list said, also after a restart and while the service is down", async () => {
  await test.run("mastheadAiModels", { kind: "TEXT" });
  await test.run("mastheadAiModels", { kind: "IMAGE" });
  expect(asked.length).toBeGreaterThan(0);
  asked.length = 0;
  const known = await aiFor(editor);
  expect(known.text).toEqual({
    ...{ model: "Anthropic: Claude Sonnet 5.6", mayKeep: false, problem: null },
    privacy: expect.stringMatching(/agree not to keep/) as string,
  });
  expect(known.image?.privacy).toMatch(/agree not to keep/);
  expect(known.video?.privacy).toMatch(/no such promise for videos/);

  await test.restart();
  forgetRooms();
  forgetFacts();
  test.service.lists = { "/models": undefined, "/endpoints/zdr": undefined };
  for (let round = 0; round < 5; round++) {
    later(MINUTE);
    expect((await aiFor(editor)).text).toEqual(known.text);
  }
  expect(asked).toEqual([]);
});

it("says so if the last list doesn't have the chosen model any more", async () => {
  await test.run("mastheadAiModels", { kind: "TEXT" });
  asked.length = 0;
  await test.run("mastheadSetAiSettings", { textModel: "gone/model" });
  const { text } = await aiFor(author);
  expect(text).toMatchObject({ model: "gone/model", mayKeep: true });
  expect(text!.problem).toMatch(/gone\/model/);
  expect(asked).toEqual([]);
});

it("doesn't say for days that a model is gone, which may be there again", async () => {
  await test.run("mastheadAiModels", { kind: "TEXT" });
  await test.run("mastheadSetAiSettings", { textModel: "gone/model" });
  expect((await aiFor(author)).text!.problem).not.toBeNull();
  asked.length = 0;
  test.service.later(25 * 60 * 60);
  forgetFacts();
  expect((await aiFor(author)).text).toMatchObject({
    ...{ model: "gone/model", mayKeep: true, problem: null },
  });
  expect(asked).toEqual([]);
});

it("learns of the models from whoever uses AI", async () => {
  await aiFor(author);
  test.service.answer(
    says({ title: "Gulls", text: "Loud.", excerpt: "", tags: [] }),
  );
  await test.run(
    "mastheadAiDraft",
    { request: request(), brief: "Gulls" },
    author,
  );
  asked.length = 0;
  // The room looks again after a while, for the next question of a page.
  later(MINUTE);
  await aiFor(author);
  await vi.waitFor(async () => {
    expect((await aiFor(author)).text?.mayKeep).toBe(false);
  });
  expect(asked).toEqual([]);
});

it("has a new key in the very next answer", async () => {
  delete test.env.OPENROUTER_API_KEY;
  expect((await aiFor(admin)).key).toBeNull();
  test.service.answer(() => Response.json({ data: { label: "x" } }));
  await test.run("mastheadAiSetKey", { key: "sk-or-v1-own-4f9a" });
  expect((await aiFor(admin)).key).toBe("PUBLICATION");
  await test.run("mastheadAiRemoveKey");
  expect((await aiFor(admin)).key).toBeNull();
});

it("looks again after 15 seconds what nobody tells it of", async () => {
  delete test.env.OPENROUTER_API_KEY;
  expect((await aiFor(author)).key).toBeNull();
  test.env.OPENROUTER_API_KEY = KEY;
  later(14_000);
  expect((await aiFor(author)).key).toBeNull();
  later(2_000);
  // This one still gets what was known, and has it looked up.
  await aiFor(author);
  await vi.waitFor(async () => {
    expect((await aiFor(author)).key).toBe("SWITCHBOARD");
  });
});
