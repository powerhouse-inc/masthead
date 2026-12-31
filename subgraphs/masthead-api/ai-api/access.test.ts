/** Every role against every call of the AI. */
import { createTestApi, PEOPLE, refusal } from "../testing.js";
import { aiEntries } from "./index.js";
import { createTestAiApi, request } from "./testing.js";

const test = await createTestAiApi();
afterAll(() => test.destroy());
beforeEach(() => test.clear());

const post = { title: "Gulls", excerpt: "", text: "Gulls on the pier." };

const MEMBERS = ["mastheadAi", "mastheadAiAnswer"] as const;
const TEXT_AND_IMAGES = [
  "mastheadAiIdeas",
  "mastheadAiDraft",
  "mastheadAiRewrite",
  "mastheadAiTeasers",
  "mastheadAiCheck",
  "mastheadAiImages",
  "mastheadAiPlanImages",
  "mastheadAiImagePrompt",
  "mastheadAiPlanImagePrompt",
  "mastheadAiFile",
] as const;
const VIDEO = [
  "mastheadAiVideo",
  "mastheadAiPlanVideo",
  "mastheadAiVideos",
] as const;
const ADMIN = [
  "mastheadAiModels",
  "mastheadAiBudget",
  "mastheadAiSetKey",
  "mastheadAiRemoveKey",
  "mastheadAiCorrect",
] as const;
const ALL = [...MEMBERS, ...TEXT_AND_IMAGES, ...VIDEO, ...ADMIN];

const argsOf = (): Record<(typeof ALL)[number], object> => ({
  mastheadAi: {},
  mastheadAiAnswer: { request: request() },
  mastheadAiIdeas: {
    request: request(),
    theme: "harbour",
    recentTitles: [],
    count: 1,
  },
  mastheadAiDraft: { request: request(), brief: "About gulls" },
  mastheadAiRewrite: {
    request: request(),
    text: post.text,
    instruction: "Shorter",
  },
  mastheadAiTeasers: { request: request(), ...post, channelIds: ["blog"] },
  mastheadAiCheck: { request: request(), ...post },
  mastheadAiImages: {
    request: request(),
    count: 1,
    prompt: "A harbour",
    acceptedMaxUsd: 1,
  },
  mastheadAiImagePrompt: { request: request(), ...post, acceptedMaxUsd: 1 },
  mastheadAiPlanImagePrompt: post,
  mastheadAiPlanImages: { count: 1 },
  mastheadAiFile: { ref: "attachment://v1:guess", offset: 0 },
  mastheadAiVideo: {
    request: request(),
    postId: test.addPost(),
    prompt: "Gulls",
    seconds: 5,
    acceptedMaxUsd: 1,
  },
  mastheadAiPlanVideo: { seconds: 5 },
  mastheadAiVideos: { postId: "post" },
  mastheadAiModels: { kind: "TEXT" },
  mastheadAiBudget: {},
  mastheadAiSetKey: { key: "sk-or-v1-own" },
  mastheadAiRemoveKey: {},
  mastheadAiCorrect: { reservationId: "nothing", actualUsd: 0 },
});

/** What a call comes to, apart from what the AI service would say. */
async function outcome(name: (typeof ALL)[number], person?: string) {
  try {
    await test.api.run(
      name,
      { driveId: test.driveId, ...argsOf()[name] },
      person,
    );
    return "ok";
  } catch (error) {
    const { code } = (error as { extensions: { code: string } }).extensions;
    return code;
  }
}

/** Codes that only come after the check of who is asking. */
const PAST_THE_CHECK = [
  "ok",
  // The test's AI service answers nothing: it was reached, or would have been.
  "AI_UNCLEAR",
  "AI_FILE_NOT_FOUND",
  "AI_BAD_INPUT",
  "AI_UNREACHABLE",
  "POST_NOT_FOUND",
];

const allowed = {
  admin: ALL,
  editor: [...MEMBERS, ...TEXT_AND_IMAGES, ...VIDEO],
  author: [...MEMBERS, ...TEXT_AND_IMAGES],
};

describe.each(["admin", "editor", "author"] as const)("an %s", (role) => {
  const may: readonly string[] = allowed[role];

  it.each(ALL)("and %s", async (name) => {
    const result = await outcome(name, PEOPLE[role]);
    if (may.includes(name)) expect(PAST_THE_CHECK).toContain(result);
    else {
      expect(result).toBe("FORBIDDEN");
      expect(test.service.sent).toEqual([]);
      expect(await test.spends()).toEqual([]);
    }
  });
});

describe.each([
  ["somebody who may read the drive", PEOPLE.reader, "NOT_A_MEMBER"],
  ["a stranger", PEOPLE.stranger, "FORBIDDEN"],
  ["nobody signed in", undefined, "UNAUTHENTICATED"],
])("%s", (_, person, code) => {
  it.each(ALL)("learns nothing from %s", async (name) => {
    expect(await outcome(name, person)).toBe(code);
    expect(test.service.sent).toEqual([]);
    expect(await test.spends()).toEqual([]);
  });
});

it("covers every call of the AI, queries too", () => {
  const all: string[] = [];
  const name = (one: string) => void all.push(one);
  aiEntries({ query: name, mutation: name } as unknown as Parameters<
    typeof aiEntries
  >[0]);
  expect(all.length).toBeGreaterThan(15);
  expect([...ALL].sort()).toEqual(all.sort());
});

it("refuses every call where the permissions aren't enforced", async () => {
  const args = argsOf();
  const api = createTestApi({ signedIn: false });
  for (const name of ALL) {
    await expect(
      api.run(name, { driveId: test.driveId, ...args[name] }, PEOPLE.admin),
    ).rejects.toMatchObject(refusal("NOT_READY", /isn't ready here yet/));
  }
  expect(test.service.sent).toEqual([]);
});

it("refuses a member who was removed", async () => {
  await test.run("mastheadRemoveMember", { id: PEOPLE.author });
  await expect(
    test.run(
      "mastheadAiDraft",
      { request: request(), brief: "x" },
      PEOPLE.author,
    ),
  ).rejects.toMatchObject(refusal("FORBIDDEN", /ask an admin/i));
  expect(test.service.sent).toEqual([]);
});
