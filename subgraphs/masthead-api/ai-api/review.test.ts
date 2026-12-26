/** What the first review of the AI calls found. */
import { POLL_MS } from "../ai/jobs.js";
import { PEOPLE, refusal } from "../testing.js";
import { aiRuntime, tickNow } from "./runtime.js";
import {
  completed,
  createTestAiApi,
  film,
  image,
  request,
  says,
  started,
} from "./testing.js";

const { admin, author, editor } = PEOPLE;
const OWN = "sk-or-v1-own-4f9a";
const test = await createTestAiApi();
afterAll(() => test.destroy());
beforeEach(() => test.clear());
afterEach(() => {
  vi.useRealTimers();
});

interface Job {
  id: string;
  postId: string;
  state: string;
  message: string | null;
}
interface Plan {
  maxUsd: number;
  characters: number | null;
  fits: boolean;
}

const planImages = (more: object = {}, person: string = author) =>
  test.run<Plan>("mastheadAiPlanImages", { count: 4, ...more }, person);
const images = (more: object = {}, person: string = author) =>
  test.run<{ images: { ref: string }[] }>(
    "mastheadAiImages",
    {
      request: request(),
      count: 1,
      prompt: "A harbour",
      acceptedMaxUsd: 1,
      ...more,
    },
    person,
  );
const video = (more: object = {}, person: string = editor) =>
  test.run<Job>(
    "mastheadAiVideo",
    {
      request: request(),
      postId: test.addPost(),
      prompt: "Gulls",
      seconds: 5,
      acceptedMaxUsd: 1,
      ...more,
    },
    person,
  );
const videosOf = (postId: string, person: string = editor) =>
  test.run<Job[]>("mastheadAiVideos", { postId }, person);
const spent = async () =>
  (await test.spends()) as {
    kind: string;
    max_micros: string;
    actual_micros: string | null;
  }[];
const works = () => Response.json({ data: {} });
const later = () => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  return { held, release: () => release() };
};

describe("images are made at the price that was accepted", () => {
  it("and not after somebody chose a dearer model", async () => {
    const { maxUsd } = await planImages();
    await test.run("mastheadSetAiSettings", {
      imageModel: "google/gemini-nano-banana-3",
    });
    await expect(
      images({ count: 4, acceptedMaxUsd: maxUsd }),
    ).rejects.toMatchObject(refusal("AI_PRICE_NOT_ACCEPTED", /images.*\$/));
    expect(await spent()).toEqual([]);
    expect(test.service.sent).toEqual([]);
  });

  it("which may be exactly the highest one", async () => {
    const { maxUsd } = await planImages({ count: 1 });
    test.service.answer(image());
    await expect(images({ acceptedMaxUsd: maxUsd })).resolves.toBeDefined();
  });
});

describe("a prompt for an image is a call of its own", () => {
  const post = { title: "Gulls", excerpt: "", text: "鴎".repeat(100_000) };
  const plan = () => test.run<Plan>("mastheadAiPlanImagePrompt", post, author);
  const draft = (more: object = {}) =>
    test.run(
      "mastheadAiImagePrompt",
      { request: request(), ...post, acceptedMaxUsd: 1, ...more },
      author,
    );

  it("says its highest price first, for the start of a long post", async () => {
    const { maxUsd, characters } = await plan();
    expect(characters).toBe(6_000);
    expect(await spent()).toEqual([]);
    test.service.answer(says({ prompt: "Gulls at dawn" }));
    const id = request();
    await expect(
      draft({ request: id, acceptedMaxUsd: maxUsd }),
    ).resolves.toEqual({ prompt: "Gulls at dawn", notes: [] });
    const [row] = await spent();
    expect(row.kind).toBe("text");
    expect(Number(row.max_micros) / 1e6).toBe(maxUsd);
    const sent = JSON.stringify(test.service.sent[0].body);
    expect(sent.match(/鴎/g)).toHaveLength(6_000);
    await expect(
      test.run("mastheadAiAnswer", { request: id }, author),
    ).resolves.toMatchObject({
      action: "imagePrompt",
      imagePrompt: { prompt: "Gulls at dawn" },
    });
  });

  it("is refused above the accepted price", async () => {
    const { maxUsd } = await plan();
    await expect(draft({ acceptedMaxUsd: maxUsd / 2 })).rejects.toMatchObject(
      refusal("AI_PRICE_NOT_ACCEPTED", /\$/),
    );
    expect(test.service.sent).toEqual([]);
  });

  it("leaves the images with the prompt alone", () => {
    const args = test.api.argumentsOf("mastheadAiImages");
    expect(args).toContain("prompt");
    for (const gone of ["title", "excerpt", "text"]) {
      expect(args).not.toContain(gone);
    }
  });
});

it("says what a model offers to those who may use it", async () => {
  await test.run("mastheadSetAiSettings", {
    videoModel: "google/veo-3.1-lite",
  });
  await expect(test.run("mastheadAi", {}, editor)).resolves.toMatchObject({
    image: {
      aspectRatios: expect.arrayContaining(["1:1"]) as string[],
      resolutions: expect.any(Array) as string[],
      seconds: null,
      audioChoice: null,
      takesImage: true,
    },
    video: {
      seconds: [4, 6, 8],
      aspectRatios: expect.arrayContaining(["16:9"]) as string[],
      resolutions: expect.arrayContaining(["720p"]) as string[],
      audioChoice: expect.any(Boolean) as boolean,
      takesImage: expect.any(Boolean) as boolean,
    },
  });
  await expect(test.run("mastheadAi", {}, author)).resolves.toMatchObject({
    video: null,
  });
});

describe("a video that hangs", () => {
  it("blocks the next one for an hour only, and still counts", async () => {
    test.service.route = ({ method }) =>
      method === "POST" ? started : () => Response.json({ status: "pending" });
    const first = await video();
    test.service.later(3599);
    await expect(video()).rejects.toMatchObject({
      extensions: { code: "AI_VIDEO_RUNNING", postId: first.postId },
    });
    const id = request();
    const postId = test.addPost();
    await expect(video({ request: id, postId })).rejects.toMatchObject({
      extensions: { postId: first.postId },
    });
    // The same again, from what was kept.
    await expect(video({ request: id, postId })).rejects.toMatchObject({
      extensions: { code: "AI_VIDEO_RUNNING", postId: first.postId },
    });
    test.service.later(2);
    await expect(video()).resolves.toMatchObject({ state: "RUNNING" });
    expect(await spent()).toHaveLength(2);
    await expect(videosOf(first.postId)).resolves.toMatchObject([
      { state: "RUNNING" },
    ]);
  });
});

describe("a change of the publication's key", () => {
  const lost = async () =>
    test.run<{ videosLostOnNewKey: number; videosLostOnKeyRemoval: number }>(
      "mastheadAi",
    );
  const setKey = (key = OWN) => {
    test.service.answer(works);
    return test.run("mastheadAiSetKey", { key });
  };

  it("is said before, and gives up the videos of the other key", async () => {
    test.service.answer(started);
    const job = await video();
    await expect(lost()).resolves.toMatchObject({
      videosLostOnNewKey: 1,
      videosLostOnKeyRemoval: 0,
    });
    await expect(test.run("mastheadAi", {}, editor)).resolves.toMatchObject({
      videosLostOnNewKey: null,
      videosLostOnKeyRemoval: null,
    });
    await setKey();
    await expect(videosOf(job.postId)).resolves.toMatchObject([
      { state: "UNCLEAR", message: expect.stringMatching(/key/) as string },
    ]);
    const [row] = await spent();
    expect(row.actual_micros).toBe(row.max_micros);
  });

  it("keeps the videos of the key that stays", async () => {
    await setKey();
    test.service.answer(started);
    const job = await video();
    await setKey();
    await expect(videosOf(job.postId)).resolves.toMatchObject([
      { state: "RUNNING" },
    ]);
    await expect(lost()).resolves.toMatchObject({
      videosLostOnKeyRemoval: 1,
    });
    await test.run("mastheadAiRemoveKey");
    await expect(videosOf(job.postId)).resolves.toMatchObject([
      { state: "UNCLEAR" },
    ]);
  });

  it("waits for a video that is being started", async () => {
    const { held, release } = later();
    test.service.answer(async () => {
      await held;
      return started();
    });
    const postId = test.addPost();
    const starting = video({ postId });
    await vi.waitFor(() => expect(test.service.sent).toHaveLength(1));
    const saving = setKey();
    setTimeout(release, 100);
    await Promise.all([starting, saving]);
    await expect(videosOf(postId)).resolves.toMatchObject([
      { state: "UNCLEAR" },
    ]);
  });

  it("doesn't lose a video that is being fetched", async () => {
    const { held, release } = later();
    let fetching = false;
    test.service.answer(started, completed, async () => {
      fetching = true;
      await held;
      return film();
    });
    const job = await video();
    test.service.later(15);
    const moving = tickNow();
    await vi.waitFor(() => expect(fetching).toBe(true));
    await setKey();
    release();
    await moving;
    await expect(videosOf(job.postId)).resolves.toMatchObject([
      { state: "READY" },
    ]);
  });
});

it("asks about videos while a download stalls", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  await test.restart();
  const { held, release } = later();
  let polls = 0;
  test.service.route = ({ method, path }) => {
    if (method === "POST") return started;
    if (path.endsWith("/content?index=0") || path.includes("content")) {
      return async () => {
        await held;
        return film();
      };
    }
    polls++;
    return polls === 1 ? completed : () => Response.json({ status: "pending" });
  };
  await video({}, editor);
  test.service.later(15);
  await vi.advanceTimersByTimeAsync(POLL_MS);
  await vi.waitFor(() => expect(polls).toBe(1));
  await video({}, admin);
  test.service.later(15);
  await vi.advanceTimersByTimeAsync(POLL_MS);
  await vi.waitFor(() => expect(polls).toBe(2), { timeout: 3_000 });
  release();
});

describe("an answer that was paid for", () => {
  const draft = () =>
    test.run("mastheadAiDraft", { request: request(), brief: "Gulls" }, author);
  const DRAFT = { title: "Gulls", text: "Loud.", excerpt: "", tags: [] };

  it("is given even if it can't be kept", async () => {
    test.service.answer(async (sent) => {
      const { db } = await aiRuntime();
      await db.schema
        .alterTable("requests")
        .renameColumn("answer", "elsewhere")
        .execute();
      return says(DRAFT)(sent);
    });
    await expect(draft()).resolves.toMatchObject({ title: "Gulls" });
    expect(test.lines.join("\n")).toMatch(/couldn't be kept/);
  });

  it("is given, and can be opened, if its file can't be noted", async () => {
    test.service.answer(async () => {
      const { db } = await aiRuntime();
      await db.schema.dropTable("files").execute();
      await db.schema.createTable("files").addColumn("x", "text").execute();
      return image()();
    });
    const made = await images();
    await expect(
      test.run(
        "mastheadAiFile",
        { ref: made.images[0].ref, offset: 0 },
        author,
      ),
    ).resolves.toMatchObject({ next: null });
  });
});

it("keeps neither a request id nor an answer as written", async () => {
  test.service.answer(
    says({ title: "Gulls", text: "Very loud.", excerpt: "", tags: [] }),
  );
  const id = request();
  const args = { request: id, brief: "Gulls" };
  const first = await test.run("mastheadAiDraft", args, author);
  const stored = await test.stored();
  expect(stored).not.toContain(id);
  expect(stored).not.toContain("Very loud");
  await test.restart();
  await expect(test.run("mastheadAiDraft", args, author)).resolves.toEqual(
    first,
  );
});

describe("at once", () => {
  const busy = refusal("AI_TOO_MANY_AT_ONCE", /Wait/);
  const outcomes = (results: PromiseSettledResult<unknown>[]) => ({
    done: results.filter(({ status }) => status === "fulfilled").length,
    refused: results.flatMap((one) =>
      one.status === "rejected" ? [one.reason as Error] : [],
    ),
  });

  it("a person makes 3 image calls, and all together 8", async () => {
    const { held, release } = later();
    test.service.route = () => async () => {
      await held;
      return image()();
    };
    const calls = [author, editor, admin].flatMap((person) =>
      Array.from({ length: 4 }, () => images({}, person)),
    );
    let turnedAway = 0;
    for (const call of calls) {
      // All four are refused while the eight still run.
      call.catch(() => {
        if (++turnedAway === 4) release();
      });
    }
    const settled = Promise.allSettled(calls);
    const { done, refused } = outcomes(await settled);
    expect(done).toBe(8);
    expect(refused).toHaveLength(4);
    for (const error of refused) expect(error).toMatchObject(busy);
    // And then again.
    await expect(images()).resolves.toBeDefined();
  });

  it("a person loads 3 parts of files", async () => {
    test.service.answer(image());
    const [{ ref }] = (await images()).images;
    const open = () => test.run("mastheadAiFile", { ref, offset: 0 }, author);
    const release = test.holdDownloads();
    let turnedAway = 0;
    const count = () =>
      open().catch((error: unknown) => {
        if (++turnedAway === 7) release();
        throw error;
      });
    const { done, refused } = outcomes(
      await Promise.allSettled(Array.from({ length: 10 }, count)),
    );
    expect(done).toBe(3);
    for (const error of refused) expect(error).toMatchObject(busy);
    await expect(open()).resolves.toBeDefined();
  });
});

it("says whether a call would fit the Switchboard's budget", async () => {
  await expect(planImages({ count: 1 })).resolves.toMatchObject({
    fits: true,
  });
  test.env.MASTHEAD_AI_MONTHLY_USD = "0.1";
  await test.restart();
  await expect(planImages({ count: 1 })).resolves.toMatchObject({
    fits: false,
    leftUsd: 20,
  });
  await expect(
    test.run("mastheadAiPlanVideo", { seconds: 5 }, editor),
  ).resolves.toMatchObject({ fits: false });
});

describe("a request that was paid for", () => {
  it("needs no place among the image calls", async () => {
    test.service.answer(image());
    const done = request();
    const first = await images({ request: done });
    const { held, release } = later();
    test.service.route = () => async () => {
      await held;
      return image()();
    };
    const busyId = request();
    const running = [images({ request: busyId }), images(), images()];
    await vi.waitFor(() => expect(test.service.sent).toHaveLength(4));
    const refused = request();
    await expect(images({ request: refused })).rejects.toMatchObject(
      refusal("AI_TOO_MANY_AT_ONCE", /Wait/),
    );
    await expect(images({ request: done })).resolves.toEqual(first);
    // A second click on one that still runs, also after a reload.
    const again = images({ request: busyId });
    release();
    const [answer] = await Promise.all(running);
    await expect(again).resolves.toEqual(answer);
    // Nothing was kept for the refused one.
    await expect(images({ request: refused })).resolves.toBeDefined();
  });
});

describe("starts of videos", () => {
  it("don't wait for each other, and a change of the key for all", async () => {
    const first = later();
    let starts = 0;
    test.service.route = ({ method, path }) => {
      if (path === "/key") return works;
      if (method !== "POST") return () => Response.json({ status: "pending" });
      if (++starts > 1) return started;
      return async () => {
        await first.held;
        return started();
      };
    };
    const slowPost = test.addPost();
    const slow = video({ postId: slowPost }, editor);
    await vi.waitFor(() => expect(starts).toBe(1));
    // Another person's start goes through while the first one hangs.
    await expect(video({}, admin)).resolves.toMatchObject({
      state: "RUNNING",
    });
    let saved = false;
    const saving = test
      .run("mastheadAiSetKey", { key: OWN })
      .then(() => (saved = true));
    await new Promise((done) => setTimeout(done, 200));
    expect(saved).toBe(false);
    first.release();
    await Promise.all([slow, saving]);
    await expect(videosOf(slowPost)).resolves.toMatchObject([
      { state: "UNCLEAR" },
    ]);
  });
});
