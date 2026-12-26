import { jobsOf, tick } from "./jobs.js";
import {
  breaksOff,
  createTestAi,
  DAILY,
  failsWith,
  KEY,
  type Sent,
} from "./testing.js";
import { planVideo, startVideo, type VideoInput } from "./videos.js";

const code = (name: string) => ({ extensions: { code: name } });

const test = await createTestAi();
afterAll(() => test.destroy());
beforeEach(() => test.clear());

/** What five seconds at 720p can cost at most. */
const MOST = 0.537422;

const input: VideoInput = {
  publication: DAILY,
  actorId: "ada",
  postId: "post-1",
  prompt: "Gulls over the pier, says the mayor",
  seconds: 5,
  acceptedMaxUsd: 0.54,
};
const start = (more: Partial<VideoInput> = {}) =>
  startVideo(test.kit(), { ...input, ...more });

const started = () =>
  Response.json({ id: "remote-1", status: "pending" }, { status: 202 });
const is =
  (status: string, more: object = {}) =>
  () =>
    Response.json({ id: "remote-1", status, ...more });
const MP4 = Buffer.from("0000002066747970" + "69736f6d".repeat(8), "hex");
const film = () => new Response(MP4);
const done = is("completed", { usage: { cost: 0.5076 } });

const jobs = () => jobsOf(test.kit(), "daily", "post-1");
const state = async () => (await jobs())[0].state;

/** The next poll, by a process that knows only the tables. */
const poll = (seconds = 15) => {
  test.later(seconds);
  return tick(test.kit());
};

describe("planVideo", () => {
  it("says what it usually costs, too", async () => {
    const plan = await planVideo(test.kit(), "daily", { seconds: 5 });
    expect(plan).toMatchObject({ maxUsd: MOST, usualUsd: 0.5076 });
  });

  it("says the price that a person has to accept", async () => {
    const { maxUsd } = await planVideo(test.kit(), "daily", {
      seconds: 5,
      withImage: true,
    });
    expect(maxUsd).toBeGreaterThan(MOST);
    const firstFrame = new Blob([
      Buffer.from("89504e470d0a1a0a".padEnd(64, "0"), "hex"),
    ]);
    await expect(start({ firstFrame })).rejects.toMatchObject(
      code("AI_PRICE_NOT_ACCEPTED"),
    );
    test.answer(started);
    await start({ firstFrame, acceptedMaxUsd: maxUsd });
    expect(await test.spends()).toMatchObject([{ maxUsd }]);
  });
});

describe("startVideo", () => {
  it("stores the job and its reservation before the request", async () => {
    let during: unknown;
    test.answer(async () => {
      during = [
        await test.db.selectFrom("jobs").select("state").execute(),
        await test.spends(),
      ];
      return started();
    });
    const job = await start();
    expect(during).toEqual([
      [{ state: "STARTING" }],
      [{ kind: "video", usd: null, maxUsd: MOST }],
    ]);
    expect(job).toMatchObject({
      postId: "post-1",
      state: "RUNNING",
      message: null,
      file: null,
    });
    expect(test.sent[0].body).toEqual({
      model: "bytedance/seedance-2.6-flash",
      prompt: input.prompt,
      duration: 5,
      resolution: "720p",
      aspect_ratio: "16:9",
      generate_audio: true,
      provider: { data_collection: "deny" },
    });
  });

  it.each([undefined, null, NaN, 0, 0.53, -1])(
    "is refused when %s was accepted as its price",
    async (acceptedMaxUsd) => {
      await expect(
        start({ acceptedMaxUsd: acceptedMaxUsd as number }),
      ).rejects.toThrow(/up to \$0\.54\. Accept that price/);
      expect(test.sent).toEqual([]);
      expect(await jobs()).toEqual([]);
      expect(await test.spends()).toEqual([]);
    },
  );

  it("may cost exactly what was accepted", async () => {
    test.answer(started);
    await start({ acceptedMaxUsd: MOST });
    expect(await state()).toBe("RUNNING");
  });

  it("starts from an image, in a shape and without sound", async () => {
    test.answer(started);
    const png = Buffer.from("89504e470d0a1a0a".padEnd(64, "0"), "hex");
    await start({
      firstFrame: new Blob([png]),
      shape: { min: 0.5, max: 0.6 },
      audio: false,
      acceptedMaxUsd: 1,
    });
    expect(test.sent[0].body).toMatchObject({
      aspect_ratio: "9:16",
      generate_audio: false,
      frame_images: [
        {
          type: "image_url",
          image_url: { url: `data:image/png;base64,${png.toString("base64")}` },
          frame_type: "first_frame",
        },
      ],
    });
  });

  it("refuses what the model can't make", async () => {
    for (const wrong of [
      { seconds: 3 },
      { seconds: -1 },
      { resolution: "8K" },
      { shape: "5:4" },
      { prompt: " " },
      { prompt: "a".repeat(4_001) },
    ]) {
      await expect(start(wrong)).rejects.toMatchObject(code("AI_BAD_INPUT"));
    }
    expect(test.sent).toEqual([]);
    expect(await test.spends()).toEqual([]);
  });

  it("isn't started over budget", async () => {
    test.settings.monthlyBudgetUsd = 0.5;
    await expect(start()).rejects.toMatchObject(code("AI_BUDGET"));
    expect(await jobs()).toEqual([]);
  });

  it("releases its reservation when it is refused", async () => {
    test.answer(failsWith(402));
    expect(await start()).toMatchObject({
      state: "FAILED",
      message: expect.stringMatching(/no credit/) as string,
    });
    expect(await test.spends()).toMatchObject([{ usd: 0 }]);
  });

  it("is UNCLEAR, and counts at its maximum, without a clear answer", async () => {
    for (const answer of [breaksOff, failsWith(503), () => new Response("?")]) {
      await test.clear();
      test.answer(answer);
      expect(await start()).toMatchObject({ state: "UNCLEAR" });
      expect(await test.spends()).toMatchObject([{ usd: MOST }]);
      await poll(3_600);
      expect(test.sent).toHaveLength(1);
      expect(await state()).toBe("UNCLEAR");
    }
  });

  it("is UNCLEAR if it started and that can't be stored", async () => {
    test.answer(() => {
      vi.spyOn(test.db, "updateTable").mockImplementationOnce(() => {
        throw new Error("gone");
      });
      return started();
    });
    expect(await start()).toMatchObject({
      state: "UNCLEAR",
      message: expect.stringMatching(/before you try again/) as string,
    });
    expect(await test.spends()).toMatchObject([{ usd: MOST }]);
    // For whoever looks for it.
    expect(test.lines.join()).toContain("remote-1");
    await poll(3_600);
    expect(await state()).toBe("UNCLEAR");
    expect(test.sent).toHaveLength(1);
  });

  it("sends nothing if the job can't be stored", async () => {
    const kit = test.kit();
    const insertInto = test.db.insertInto.bind(test.db);
    const insert = vi.spyOn(test.db, "insertInto");
    // The list of models is kept as well, before the job.
    insert.mockImplementation((table) => {
      if ((table as string) === "jobs") throw new Error("gone");
      return insertInto(table);
    });
    await expect(startVideo(kit, input)).rejects.toThrow("gone");
    expect(test.sent).toEqual([]);
    expect(await test.spends()).toMatchObject([{ usd: 0 }]);
    insert.mockRestore();
  });
});

describe("tick", () => {
  it("asks every 15 seconds, and saves the file before the job is READY", async () => {
    test.answer(started);
    await start();
    await tick(test.kit());
    expect(test.sent).toHaveLength(1);

    test.answer(is("pending"), is("in_progress"));
    await poll();
    await poll();
    expect(await state()).toBe("RUNNING");

    test.answer(done, film);
    let whenSaved: unknown;
    const kit = test.kit();
    test.later(15);
    await tick({
      ...kit,
      saveFile: async (file, name) => {
        whenSaved = [await state(), await test.spends()];
        return kit.saveFile(file, name);
      },
    });
    expect(whenSaved).toMatchObject(["RUNNING", [{ usd: 0.5076 }]]);
    expect(await jobs()).toMatchObject([
      {
        state: "READY",
        file: {
          ref: "attachment://1",
          mimeType: "video/mp4",
          bytes: MP4.length,
          seconds: 5,
        },
      },
    ]);
    expect(test.saved[0].name).toMatch(/^video-[\w-]+\.mp4$/);
    expect(test.saved[0].file.type).toBe("video/mp4");
    expect(test.sent.slice(1).map(({ path }: Sent) => path)).toEqual([
      "/videos/remote-1",
      "/videos/remote-1",
      "/videos/remote-1",
      "/videos/remote-1/content?index=0",
    ]);
    await poll(3_600);
    expect(test.sent).toHaveLength(5);
  });

  it("asks once when two run at the same time", async () => {
    test.answer(started);
    await start();
    test.later(15);
    test.answer(done, film);
    await Promise.all([tick(test.kit()), tick(test.kit())]);
    expect(test.sent).toHaveLength(3);
    expect(test.saved).toHaveLength(1);
  });

  it("doesn't ask again while an answer takes its time", async () => {
    test.answer(started);
    await start();
    test.later(15);
    let answer = (_: Response) => {};
    test.answer(() => new Promise((resolve) => (answer = resolve)), film);
    const slow = tick(test.kit());
    await vi.waitFor(() => expect(test.sent).toHaveLength(2));
    await poll(20);
    expect(test.sent).toHaveLength(2);
    answer(done());
    await slow;
    expect(await state()).toBe("READY");
    expect(test.saved).toHaveLength(1);
  });

  it.each(["failed", "cancelled", "expired"])(
    "counts a job that is %s at its maximum, and says why",
    async (status) => {
      test.answer(started, is(status, { error: input.prompt }));
      await start();
      await poll();
      expect(await jobs()).toMatchObject([
        {
          state: "FAILED",
          message: expect.stringMatching(/may have been charged/) as string,
        },
      ]);
      expect(await test.spends()).toMatchObject([{ usd: MOST }]);
    },
  );

  it("shows a failed job in the settings, where it can be corrected", async () => {
    test.answer(started, is("failed"));
    await start();
    await poll();
    const { budget } = test.kit();
    const { failedVideos } = await budget.spending("daily");
    expect(failedVideos).toMatchObject([
      { postId: "post-1", countedUsd: MOST, correctedUsd: null },
    ]);
    await budget.correct(failedVideos[0].reservationId, 0, {
      publicationId: "daily",
      actorId: "eve",
    });
    expect((await budget.spending("daily")).usedUsd).toBe(0);
  });

  it("counts one that moderation blocked at its maximum, too", async () => {
    const error = "Generated video rejected by content moderation.";
    test.answer(started, is("failed", { error }));
    await start();
    await poll();
    const [{ message }] = await jobs();
    expect(message).toMatch(/content rules.*may have been charged/s);
    expect(await test.spends()).toMatchObject([{ usd: MOST }]);
  });

  it("counts what a failed job cost, if it says so", async () => {
    const error = "Generated video rejected by content moderation.";
    test.answer(started, is("failed", { error, usage: { cost: 0.3 } }));
    await start();
    await poll();
    const [{ message }] = await jobs();
    expect(message).toMatch(/content rules/);
    expect(message).not.toMatch(/may have been/);
    expect(await test.spends()).toMatchObject([{ usd: 0.3 }]);
  });

  it("counts a finished video without a price at its maximum", async () => {
    test.answer(started, is("completed"), film);
    await start();
    await poll();
    expect(await state()).toBe("READY");
    expect(await test.spends()).toMatchObject([{ usd: MOST }]);
  });

  it("stops using a model whose video cost far more than it can", async () => {
    test.state.key = { key: KEY, own: true };
    const dear = is("completed", { usage: { cost: 0.7 } });
    test.answer(started, dear, film);
    await start();
    await poll();
    expect(await state()).toBe("READY");
    expect(test.lines.join()).toMatch(
      /bytedance\/seedance-2\.6-flash cost \$0\.7 .*\$0\.537422/,
    );
    await expect(start()).rejects.toThrow(
      /choose google\/veo-3\.1-lite in settings/,
    );
  });

  it("goes on when an answer is missing", async () => {
    test.answer(started, breaksOff, failsWith(500), failsWith(404));
    await start();
    for (let n = 0; n < 3; n++) await poll();
    expect(await state()).toBe("RUNNING");
    test.answer(done, () => new Response("", { status: 502 }), done, film);
    await poll();
    expect(await state()).toBe("RUNNING");
    await poll(60);
    expect(await state()).toBe("READY");
    expect(await test.spends()).toMatchObject([{ usd: 0.5076 }]);
  });

  it("tells people when the file can't be saved, and stops after 5 tries", async () => {
    test.answer(started);
    await start();
    const kit = {
      ...test.kit(),
      saveFile: vi.fn(() => Promise.reject(new Error("disk full"))),
    };
    for (let tries = 1; tries <= 5; tries++) {
      test.answer(done, film);
      test.later(3_600);
      await tick(kit);
      expect(kit.saveFile).toHaveBeenCalledTimes(tries);
      const [{ state, message }] = await jobs();
      expect(state).toBe(tries < 5 ? "RUNNING" : "FAILED");
      expect(message).toMatch(/couldn't be saved/);
    }
    await poll(3_600);
    expect(kit.saveFile).toHaveBeenCalledTimes(5);
    expect(await test.spends()).toMatchObject([{ usd: 0.5076 }]);
  });

  it("fetches two files at once, and the others after them", async () => {
    test.answer(started, started, started);
    for (let n = 0; n < 3; n++) await start();
    let fetching = 0;
    let most = 0;
    const slowly = async () => {
      most = Math.max(most, ++fetching);
      await new Promise((resolve) => setTimeout(resolve, 20));
      fetching--;
      return film();
    };
    test.route = ({ path }) => (path.includes("content") ? slowly : done);
    test.later(15);
    await Promise.all([tick(test.kit()), tick(test.kit())]);
    const states = async () => (await jobs()).map(({ state }) => state).sort();
    expect(await states()).toEqual(["READY", "READY", "RUNNING"]);
    await poll();
    expect(await states()).toEqual(["READY", "READY", "READY"]);
    expect(most).toBe(2);
  });

  it("asks again later when the file can't be saved", async () => {
    test.answer(started, done, film);
    await start();
    test.later(15);
    await tick({
      ...test.kit(),
      saveFile: () => Promise.reject(new Error(`disk full ${KEY}`)),
    });
    expect(await state()).toBe("RUNNING");
    expect(test.lines.join()).not.toContain(KEY);
    test.answer(done, film);
    await poll(600);
    expect(await jobs()).toMatchObject([{ state: "READY", message: null }]);
    expect(await test.spends()).toMatchObject([{ usd: 0.5076 }]);
  });

  it("fails a video that is gone, or isn't one, and counts its cost", async () => {
    for (const answer of [
      () => new Response("", { status: 410 }),
      () => new Response("<html>"),
    ]) {
      await test.clear();
      test.answer(started, done, answer);
      await start();
      await poll();
      expect(await jobs()).toMatchObject([{ state: "FAILED", file: null }]);
      expect(test.saved).toEqual([]);
      expect(await test.spends()).toMatchObject([{ usd: 0.5076 }]);
    }
  });

  it("makes a start that a crash cut off UNCLEAR, at its maximum", async () => {
    test.answer(() => new Promise<Response>(() => {}));
    void start();
    await vi.waitFor(() => expect(test.sent).toHaveLength(1));
    await poll(60);
    expect(await state()).toBe("RUNNING");
    expect(await test.spends()).toMatchObject([{ usd: null }]);
    await poll(300);
    expect(await state()).toBe("UNCLEAR");
    expect(await test.spends()).toMatchObject([{ usd: MOST }]);
    expect(test.sent).toHaveLength(1);
  });

  it("takes a video whose start is answered after all", async () => {
    let answer = (_: Response) => {};
    test.answer(() => new Promise((resolve) => (answer = resolve)));
    const late = start();
    await vi.waitFor(() => expect(test.sent).toHaveLength(1));
    // As after a laptop slept.
    await poll(3_600);
    expect(await state()).toBe("UNCLEAR");
    answer(started());
    expect(await late).toMatchObject({ state: "RUNNING", message: null });
    test.answer(done, film);
    await poll();
    expect(await jobs()).toMatchObject([{ state: "READY", message: null }]);
    // It was settled at its maximum, and stays so.
    expect(await test.spends()).toMatchObject([{ usd: MOST }]);
  });

  it("goes on after days without the server", async () => {
    test.answer(started);
    await start();
    test.later(2 * 86_400);
    // The settings screen settles what is a day old.
    expect((await test.kit().budget.spending("daily")).usedUsd).toBe(MOST);
    test.answer(done, film);
    await tick(test.kit());
    expect(await state()).toBe("READY");
    expect(await test.spends()).toMatchObject([{ usd: 0.5076 }]);
  });

  it("asks once an hour after a day, and gives up after a week", async () => {
    test.answer(started, breaksOff);
    await start();
    await poll(86_401);
    expect(await state()).toBe("RUNNING");
    await poll(60);
    expect(test.sent).toHaveLength(2);
    test.answer(breaksOff);
    await poll(3_600);
    expect(test.sent).toHaveLength(3);
    test.answer(breaksOff);
    await poll(7 * 86_400);
    expect(await state()).toBe("UNCLEAR");
    expect(await test.spends()).toMatchObject([{ usd: MOST }]);
  });

  it("still fetches an old video when that fails at first", async () => {
    test.answer(started, done, failsWith(500));
    await start();
    await poll(2 * 86_400);
    expect(await state()).toBe("RUNNING");
    test.answer(done, film);
    await poll(3_600);
    expect(await state()).toBe("READY");
  });

  it("waits while there is no key, and doesn't hold up others", async () => {
    test.answer(started);
    await start();
    const kit = test.kit();
    await tick({
      ...kit,
      client: { ...kit.client, access: () => Promise.reject(new Error("x")) },
    });
    test.state.key = null;
    await poll();
    expect(await state()).toBe("RUNNING");
  });

  it("stores and logs neither the prompt nor the key", async () => {
    const leak = `${input.prompt} ${KEY}`;
    test.answer(started, is("failed", { error: leak }), failsWith(400, leak));
    await start();
    await poll();
    await start();
    const all = [
      await test.stored(),
      ...test.lines,
      JSON.stringify(await jobs()),
    ];
    expect(all.join("\n")).not.toContain("mayor");
    expect(all.join("\n")).not.toContain(KEY);
  });
});

describe("jobsOf", () => {
  it("has the jobs of one post, newest first", async () => {
    test.answer(started, started, started);
    await start();
    test.later(1);
    const second = await start();
    await start({ postId: "post-2" });
    const found = await jobs();
    expect(found).toHaveLength(2);
    expect(found[0]).toEqual(second);
    expect(await jobsOf(test.kit(), "weekly", "post-1")).toEqual([]);
  });
});
