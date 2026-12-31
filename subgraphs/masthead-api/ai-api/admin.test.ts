/** Keys, models, money, and that nothing secret gets out. */
import { PEOPLE, refusal } from "../testing.js";
import {
  breaksOff,
  createTestAiApi,
  failsWith,
  image,
  KEY,
  MASTER,
  request,
  says,
  started,
} from "./testing.js";
import { MASTER_KEY } from "./problems.js";

const { admin, author, editor } = PEOPLE;
const OWN = "sk-or-v1-own-4f9a";
const test = await createTestAiApi();
afterAll(() => test.destroy());
beforeEach(() => test.clear());

const DRAFT = { title: "Gulls", text: "Loud.", excerpt: "", tags: [] };
const draft = (person = author) =>
  test.run("mastheadAiDraft", { request: request(), brief: "Gulls" }, person);
const works = () => Response.json({ data: { label: "x", usage: 0 } });
const setKey = (key = OWN) => test.run("mastheadAiSetKey", { key });
const state = (person = author) => test.run("mastheadAi", {}, person);

describe("whether AI is there", () => {
  it("is said to every member, with whose key", async () => {
    await expect(state()).resolves.toMatchObject({
      available: true,
      key: "SERVER",
      ownKeySet: false,
      canSaveOwnKey: true,
      missing: [],
      text: {
        model: "anthropic/claude-sonnet-5.6",
        privacy: expect.stringMatching(/keep/) as string,
        problem: null,
      },
      image: { model: "microsoft/mai-image-2.7" },
      video: null,
    });
    await expect(state(editor)).resolves.toMatchObject({
      video: { privacy: expect.stringMatching(/videos/) as string },
    });
  });

  it("says what is missing", async () => {
    delete test.env.OPENROUTER_API_KEY;
    delete test.env[MASTER_KEY];
    await expect(state()).resolves.toMatchObject({
      available: false,
      key: null,
      canSaveOwnKey: false,
      missing: [
        expect.stringMatching(/needs an OpenRouter key/) as string,
        expect.stringMatching(/keys can't be kept safe here/) as string,
      ],
    });
  });

  it("is part of what Masthead says about the Switchboard", async () => {
    const features = () => test.api.run("mastheadFeatures");
    const env = { ...process.env };
    try {
      process.env.OPENROUTER_API_KEY = KEY;
      process.env[MASTER_KEY] = MASTER;
      await expect(features()).resolves.toMatchObject({
        ai: true,
        aiMissing: [],
      });
      delete process.env.OPENROUTER_API_KEY;
      delete process.env[MASTER_KEY];
      const answer = await features();
      expect(answer).toMatchObject({ ai: false });
      expect(JSON.stringify(answer)).toMatch(/OPENROUTER_API_KEY/);
      expect(JSON.stringify(answer)).not.toContain(KEY);
    } finally {
      process.env = env;
    }
  });
});

describe("a publication's own key", () => {
  it("is tried once, stored encrypted and then used", async () => {
    test.service.answer(works, says(DRAFT));
    await expect(setKey()).resolves.toBe(true);
    expect(test.service.sent).toEqual([
      { method: "GET", path: "/key", body: {} },
    ]);
    await expect(state()).resolves.toMatchObject({
      key: "OWN",
      ownKeySet: true,
    });
    await draft();
    expect(test.authorizations.at(-1)).toBe(`Bearer ${OWN}`);
    expect(await test.stored()).not.toContain("own-4f9a");
    await expect(test.run("mastheadAiBudget", {})).resolves.toMatchObject({
      serverLimitReached: false,
    });
  });

  it("can be removed, and the server's is used again", async () => {
    test.service.answer(works, says(DRAFT));
    await setKey();
    await expect(test.run("mastheadAiRemoveKey")).resolves.toBe(true);
    await draft();
    expect(test.authorizations.at(-1)).toBe(`Bearer ${KEY}`);
  });

  it.each([
    [failsWith(401, `bad key ${OWN}`), "AI_KEY_REFUSED", /another one/],
    [failsWith(429), "AI_BUSY", /Wait/],
    [failsWith(500), "AI_UNREACHABLE", /Try again/],
    [breaksOff, "AI_UNREACHABLE", /Try again/],
  ])("isn't stored if the service says no", async (answer, code, message) => {
    test.service.answer(answer);
    await expect(setKey()).rejects.toMatchObject(refusal(code, message));
    await expect(state()).resolves.toMatchObject({ ownKeySet: false });
  });

  it.each(["", "  ", "with space", "line\nbreak", "x".repeat(501)])(
    "that can't be one isn't even tried",
    async (key) => {
      await expect(setKey(key)).rejects.toMatchObject(
        refusal("AI_BAD_INPUT", /key/),
      );
      expect(test.service.sent).toEqual([]);
    },
  );

  it("needs the Switchboard's master key", async () => {
    delete test.env[MASTER_KEY];
    await expect(setKey()).rejects.toMatchObject(
      refusal("AI_NO_MASTER_KEY", /can't be stored or read here yet/),
    );
    expect(test.service.sent).toEqual([]);
  });

  it("has to be entered again after the master key changed", async () => {
    test.service.answer(works);
    await setKey();
    test.env[MASTER_KEY] = "another one";
    await expect(draft()).rejects.toMatchObject(
      refusal("AI_KEY_UNREADABLE", /enter the key again/),
    );
    await expect(state()).resolves.toMatchObject({
      available: false,
      ownKeySet: true,
      missing: [expect.stringMatching(/enter the key again/) as string],
    });
    // The server's key isn't spent in its place.
    expect(test.service.sent).toHaveLength(1);
    test.service.answer(works, says(DRAFT));
    await setKey();
    await expect(draft()).resolves.toBeDefined();
  });

  it("is of no use to another AI service", async () => {
    test.env.MASTHEAD_AI_BASE_URL = "https://models.example/v1";
    test.env.MASTHEAD_AI_API_KEY = "local";
    await expect(setKey()).rejects.toMatchObject(
      refusal("AI_OWN_KEY_UNUSED", /OpenRouter/),
    );
    expect(test.service.sent).toEqual([]);
  });
});

it("lets no key and no text into a log line, an error or a document", async () => {
  const secret = "the mayor resigns on Friday";
  const seen: string[] = [];
  const lines = vi.spyOn(console, "error").mockImplementation((...line) => {
    seen.push(line.join(" "));
  });
  const logs = vi.spyOn(console, "log").mockImplementation((...line) => {
    seen.push(line.join(" "));
  });
  const echo = () =>
    Response.json(
      { error: { code: 400, message: `${secret} ${OWN} ${KEY}` } },
      { status: 400 },
    );
  const attempt = (name: string, args: object, person = editor) =>
    test.run(name, args, person).catch((error: Error) => {
      seen.push(
        JSON.stringify([error.message, error.stack, Object.entries(error)]),
      );
    });
  test.service.answer(echo);
  await attempt("mastheadAiSetKey", { key: OWN }, admin);
  test.service.answer(works);
  await setKey();
  const before = test.api.snapshot();
  test.service.answer(echo, breaksOff, says("not json"), says("not json"));
  for (let n = 0; n < 3; n++) {
    await attempt("mastheadAiDraft", { request: request(), brief: secret });
  }
  // More than the price list allows, which is logged.
  test.service.answer(says(DRAFT, 30), image(30), started, echo);
  await attempt("mastheadAiDraft", { request: request(), brief: secret });
  await attempt("mastheadAiImages", {
    request: request(),
    count: 1,
    prompt: secret,
    acceptedMaxUsd: 1,
  });
  const snapshot = test.api.snapshot();
  lines.mockRestore();
  logs.mockRestore();
  const all = [...seen, ...test.lines].join("\n");
  expect(test.lines.length).toBeGreaterThan(0);
  for (const hidden of [secret, "own-4f9a", KEY, MASTER]) {
    expect(all).not.toContain(hidden);
  }
  expect(JSON.stringify(snapshot)).not.toContain(secret);
  expect(snapshot.documents).toEqual(before.documents);
  expect(await test.stored()).not.toContain("own-4f9a");
});

describe("for admins", () => {
  it("lists the models with price and privacy", async () => {
    for (const kind of ["TEXT", "IMAGE", "VIDEO"]) {
      const models = await test.run<
        {
          id: string;
          maxUsd: number | null;
          priceFor: string;
          privacy: string;
          isDefault: boolean;
          isChosen: boolean;
          providerMayKeep: boolean;
        }[]
      >("mastheadAiModels", { kind });
      expect(models.length).toBeGreaterThan(1);
      const chosen = models.filter((one) => one.isChosen);
      expect(chosen).toEqual([
        expect.objectContaining({
          isDefault: true,
          maxUsd: expect.any(Number) as number,
          priceFor: expect.any(String) as string,
          privacy: expect.any(String) as string,
        }),
      ]);
    }
    expect(await test.spends()).toEqual([]);
  });

  it("says what was spent, and takes a correction for a failed video", async () => {
    test.service.answer(failsWith(400));
    test.service.answer(started, () =>
      Response.json({ id: "remote-1", status: "failed" }),
    );
    const video = () =>
      test.run(
        "mastheadAiVideo",
        {
          request: request(),
          postId: test.addPost(),
          prompt: "Gulls",
          seconds: 5,
          acceptedMaxUsd: 1,
        },
        editor,
      );
    await video();
    await video();
    test.service.later(15);
    await (await import("./runtime.js")).tickNow();
    const spending = await test.run<{
      usedUsd: number;
      leftUsd: number;
      failedVideos: { reservationId: string }[];
    }>("mastheadAiBudget");
    expect(spending).toMatchObject({
      month: "2026-12",
      usedUsd: 0.537422,
      reservedUsd: 0,
      limitUsd: 20,
      leftUsd: 19.462578,
      failedVideos: [{ countedUsd: 0.537422, correctedUsd: null }],
    });
    const [{ reservationId }] = spending.failedVideos;
    await expect(
      test.run("mastheadAiCorrect", { reservationId, actualUsd: 0 }),
    ).resolves.toBe(true);
    await expect(test.run("mastheadAiBudget")).resolves.toMatchObject({
      usedUsd: 0,
      failedVideos: [{ correctedUsd: 0 }],
    });
  });
});
