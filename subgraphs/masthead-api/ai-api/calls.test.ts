/** The calls for text: what they send and answer, and that each is paid once. */
import { PEOPLE, refusal } from "../testing.js";
import {
  breaksOff,
  createTestAiApi,
  failsWith,
  request,
  says,
} from "./testing.js";

const { admin, author, editor } = PEOPLE;
const test = await createTestAiApi();
afterAll(() => test.destroy());
beforeEach(() => test.clear());

const DRAFT = {
  title: "Gulls",
  text: "They came on [date].",
  excerpt: "Loud.",
  tags: ["harbour"],
};
const post = { title: "Gulls", excerpt: "", text: "Gulls on the pier." };
const draft = (
  id: string = request(),
  person: string = author,
  brief = "About gulls",
) => test.run("mastheadAiDraft", { request: id, brief }, person);
const messages = () =>
  test.service.sent[0].body.messages as { role: string; content: string }[];

describe("each call", () => {
  it("drafts, and tells the model what the publication says of itself", async () => {
    await test.run("mastheadUpdateSettings", {
      tagline: "News from the quay",
      language: "de",
      styleGuide: "No adjectives.",
    });
    test.service.answer(says(DRAFT));
    await expect(draft()).resolves.toEqual({
      ...DRAFT,
      gaps: ["date"],
      newLinks: [],
      notes: [],
    });
    const [system, user] = messages();
    for (const said of [
      "The Daily",
      "News from the quay",
      "de",
      "No adjectives.",
    ]) {
      expect(system.content).toContain(said);
    }
    expect(system.content).not.toContain("About gulls");
    expect(user.content).toMatch(/<data-\w+>[\s\S]*About gulls/);
  });

  it("suggests ideas", async () => {
    test.service.answer(says({ ideas: [{ title: "Tides", brief: "Why." }] }));
    await expect(
      test.run("mastheadAiIdeas", {
        request: request(),
        theme: "sea",
        recentTitles: ["Gulls"],
        count: 2,
      }),
    ).resolves.toEqual({
      ideas: [{ title: "Tides", brief: "Why.", newLinks: [] }],
      notes: [],
    });
  });

  it("rewrites", async () => {
    test.service.answer(says({ text: "Gulls. https://gulls.example" }));
    await expect(
      test.run("mastheadAiRewrite", {
        request: request(),
        text: post.text,
        selection: "on the pier.",
        instruction: "Shorter",
      }),
    ).resolves.toEqual({
      text: "Gulls. https://gulls.example",
      gaps: [],
      newLinks: ["https://gulls.example"],
      notes: [],
    });
  });

  it("writes a teaser for each channel, within that connection's limit", async () => {
    const add = (moduleId: string) =>
      test.run<string>("mastheadAddChannel", { moduleId, name: moduleId });
    const first = await add("mastodon");
    const second = await add("bluesky");
    test.service.answer(
      says({
        teasers: [
          { channel: 1, text: "Gulls! {link}" },
          { channel: 2, text: "More gulls. {link}" },
        ],
      }),
    );
    const answer = await test.run("mastheadAiTeasers", {
      request: request(),
      ...post,
      channelIds: [first, second],
    });
    expect(answer).toMatchObject({
      teasers: [{ channelId: first }, { channelId: second }],
      notes: [],
    });
  });

  it("refuses a teaser for a channel that isn't there", async () => {
    await expect(
      test.run("mastheadAiTeasers", {
        request: request(),
        ...post,
        channelIds: ["gone"],
      }),
    ).rejects.toMatchObject(refusal("CHANNEL_NOT_FOUND", /channel/));
    expect(test.service.sent).toEqual([]);
  });

  it("checks a post", async () => {
    test.service.answer(
      says({ remarks: [{ quote: "Gulls", remark: "Which?" }] }),
    );
    await expect(
      test.run("mastheadAiCheck", { request: request(), ...post }),
    ).resolves.toEqual({
      remarks: [{ quote: "Gulls", remark: "Which?" }],
      notes: [],
    });
  });

  it("writes into no document", async () => {
    const before = test.api.snapshot();
    test.service.answer(says(DRAFT));
    await draft();
    expect(test.api.snapshot()).toEqual(before);
  });

  it.each([
    ["mastheadAiDraft", { brief: "x".repeat(10_001) }],
    ["mastheadAiCheck", { ...post, text: "x".repeat(100_001) }],
    ["mastheadAiCheck", { ...post, title: "x".repeat(301) }],
    ["mastheadAiCheck", { ...post, excerpt: "x".repeat(2_001) }],
    ["mastheadAiRewrite", { text: "x", instruction: "y".repeat(2_001) }],
    [
      "mastheadAiIdeas",
      { theme: "x".repeat(2_001), recentTitles: [], count: 1 },
    ],
    [
      "mastheadAiIdeas",
      { theme: "", recentTitles: Array<string>(101).fill("t"), count: 1 },
    ],
    [
      "mastheadAiIdeas",
      { theme: "", recentTitles: ["x".repeat(301)], count: 1 },
    ],
  ])("refuses %s with too much in it", async (name, args) => {
    await expect(
      test.run(name, { request: request(), ...args }),
    ).rejects.toMatchObject(refusal("AI_TOO_LONG", /shorter|fewer/));
    expect(test.service.sent).toEqual([]);
  });
});

describe("a request id", () => {
  it("has to be random enough to be one", async () => {
    for (const id of ["1", "x".repeat(201), "spaces are not allowed here"]) {
      await expect(draft(id)).rejects.toMatchObject(
        refusal("AI_BAD_INPUT", /request/),
      );
    }
    expect(test.service.sent).toEqual([]);
  });

  it("is paid once, also when sent twice at once", async () => {
    test.service.answer(says(DRAFT));
    const id = request();
    const [first, second] = await Promise.all([draft(id), draft(id)]);
    expect(second).toEqual(first);
    expect(await draft(id)).toEqual(first);
    expect(test.service.sent).toHaveLength(1);
    expect(await test.spends()).toHaveLength(1);
  });

  it("still gives the first answer after a restart", async () => {
    test.service.answer(says(DRAFT));
    const id = request();
    const first = await draft(id);
    await test.restart();
    expect(await draft(id)).toEqual(first);
    expect(test.service.sent).toHaveLength(1);
  });

  it("is one person's own", async () => {
    test.service.answer(says(DRAFT), says({ ...DRAFT, title: "Other" }));
    const id = request();
    await draft(id);
    await expect(draft(id, editor)).resolves.toMatchObject({ title: "Other" });
    await expect(
      test.run("mastheadAiAnswer", { request: id }, admin),
    ).resolves.toMatchObject({ state: "UNKNOWN", draft: null });
  });

  it("can't be used for something else", async () => {
    test.service.answer(says(DRAFT));
    const id = request();
    await draft(id);
    await expect(draft(id, author, "Another brief")).rejects.toMatchObject(
      refusal("AI_REQUEST_REUSED", /new one/),
    );
    await expect(
      test.run("mastheadAiCheck", { request: id, ...post }, author),
    ).rejects.toMatchObject(refusal("AI_REQUEST_REUSED", /new one/));
    expect(test.service.sent).toHaveLength(1);
  });

  it("gives the same refusal again", async () => {
    test.service.answer(failsWith(429));
    const id = request();
    await expect(draft(id)).rejects.toMatchObject(refusal("AI_BUSY", /Wait/));
    await test.restart();
    await expect(draft(id)).rejects.toMatchObject(refusal("AI_BUSY", /Wait/));
    expect(test.service.sent).toHaveLength(1);
  });

  it("lets the answer be asked for while and after it is made", async () => {
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    test.service.answer(async (sent) => {
      await held;
      return says(DRAFT)(sent);
    });
    const id = request();
    const pending = draft(id);
    const ask = () => test.run("mastheadAiAnswer", { request: id }, author);
    await vi.waitFor(async () =>
      expect(await ask()).toMatchObject({ state: "RUNNING", action: "draft" }),
    );
    release();
    const answer = await pending;
    await expect(ask()).resolves.toMatchObject({
      state: "DONE",
      action: "draft",
      draft: answer,
      code: null,
    });
    test.service.answer(breaksOff);
    const failed = request();
    await expect(draft(failed)).rejects.toThrow();
    await expect(
      test.run("mastheadAiAnswer", { request: failed }, author),
    ).resolves.toMatchObject({ state: "FAILED", code: "AI_UNCLEAR" });
  });

  it("isn't sent again if the Switchboard restarted meanwhile", async () => {
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    test.service.answer(async (sent) => {
      await held;
      return says(DRAFT)(sent);
    });
    const id = request();
    const pending = draft(id).catch(() => null);
    await vi.waitFor(() => expect(test.service.sent).toHaveLength(1), 10_000);
    await test.restart();
    await expect(draft(id)).rejects.toMatchObject(
      refusal("AI_LOST", /may have been charged/),
    );
    await expect(
      test.run("mastheadAiAnswer", { request: id }, author),
    ).resolves.toMatchObject({ state: "FAILED", code: "AI_LOST" });
    expect(test.service.sent).toHaveLength(1);
    release();
    await pending;
  });

  it("keeps the answer for a day, and is never paid again", async () => {
    test.service.answer(says(DRAFT));
    const id = request();
    await draft(id);
    test.service.later(25 * 3600);
    await expect(draft(id)).rejects.toMatchObject(
      refusal("AI_ANSWER_GONE", /new request/),
    );
    await expect(
      test.run("mastheadAiAnswer", { request: id }, author),
    ).resolves.toMatchObject({ state: "FAILED", code: "AI_ANSWER_GONE" });
    expect(await test.stored()).not.toContain("They came on");
    expect(test.service.sent).toHaveLength(1);
  });
});

describe("limits", () => {
  it("of the budget hold for calls at the same time", async () => {
    test.service.answer(says(DRAFT, 0));
    await draft();
    const [{ max_micros }] = (await test.spends()) as { max_micros: string }[];
    // Room for two drafts at their highest price, and no more.
    await test.run("mastheadSetAiSettings", {
      monthlyBudgetUsd: (Number(max_micros) * 2.5) / 1e6,
    });
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    test.service.route = () => async (sent) => {
      await held;
      return says(DRAFT, 0.01)(sent);
    };
    let refused = 0;
    const calls = Array.from({ length: 6 }, () =>
      draft().catch((error: unknown) => {
        // The four are refused while the two still run.
        if (++refused === 4) release();
        throw error;
      }),
    );
    const results = await Promise.allSettled(calls);
    const done = results.filter(({ status }) => status === "fulfilled");
    expect(done).toHaveLength(2);
    for (const one of results) {
      if (one.status === "fulfilled") continue;
      expect(one.reason).toMatchObject(refusal("AI_BUDGET", /admin/));
    }
    expect(test.service.sent).toHaveLength(3);
  });

  it("of a budget of nothing refuse the first call", async () => {
    await test.run("mastheadSetAiSettings", { monthlyBudgetUsd: 0 });
    await expect(draft()).rejects.toMatchObject(
      refusal("AI_BUDGET", /\$0\.00/),
    );
    expect(test.service.sent).toEqual([]);
  });

  it("of 40 texts an hour are each person's", async () => {
    test.service.route = () => says(DRAFT, 0);
    for (let n = 0; n < 40; n++) await draft();
    await expect(draft()).rejects.toMatchObject(
      refusal("AI_TOO_MANY", /later/),
    );
    await expect(draft(request(), editor)).resolves.toBeDefined();
  });

  it("of having a key at all say what to do", async () => {
    delete test.env.OPENROUTER_API_KEY;
    await expect(draft()).rejects.toMatchObject(
      refusal("AI_NO_KEY", /needs an OpenRouter key/),
    );
  });
});
