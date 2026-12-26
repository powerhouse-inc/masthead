/** Images and videos, and who may look at them. */
import { PEOPLE, refusal } from "../testing.js";
import {
  completed,
  createTestAiApi,
  failsWith,
  film,
  image,
  MP4,
  PNG,
  request,
  says,
  started,
} from "./testing.js";
import { tickNow } from "./runtime.js";

const { admin, author, editor } = PEOPLE;
const test = await createTestAiApi();
afterAll(() => test.destroy());
beforeEach(() => test.clear());

interface Images {
  images: { ref: string; mimeType: string; bytes: number }[];
  prompt: string;
}
interface Job {
  id: string;
  state: string;
  file: { ref: string } | null;
}

const makeImages = (more: object = {}, person = author) =>
  test.run<Images>(
    "mastheadAiImages",
    { request: request(), count: 1, prompt: "A harbour", ...more },
    person,
  );
const open = (ref: string, person: string, offset = 0) =>
  test.run<{ data: string; next: number | null; mimeType: string }>(
    "mastheadAiFile",
    { ref, offset },
    person,
  );
const makeVideo = (more: object = {}, person = editor) =>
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
/** The next look at videos that are being made. */
const poll = () => {
  test.service.later(15);
  return tickNow();
};

describe("images", () => {
  it("says the highest and the usual price and what is left, without any cost", async () => {
    await expect(
      test.run("mastheadAiPlanImages", { count: 2, shape: "1:1" }, author),
    ).resolves.toMatchObject({
      model: "microsoft/mai-image-2.7",
      aspectRatio: "1:1",
      maxUsd: expect.any(Number) as number,
      usualUsd: expect.any(Number) as number,
      limitUsd: 20,
      leftUsd: 20,
      serverLimitReached: false,
      note: expect.stringMatching(/Prices can change/) as string,
    });
    expect(await test.spends()).toEqual([]);
    expect(test.service.sent).toEqual([]);
  });

  it("takes the shape that a channel needs", async () => {
    await expect(
      test.run("mastheadAiPlanImages", { count: 1, channelId: "blog" }),
    ).resolves.toMatchObject({ aspectRatio: expect.any(String) as string });
    await expect(
      test.run("mastheadAiPlanImages", { count: 1, channelId: "gone" }),
    ).rejects.toMatchObject(refusal("CHANNEL_NOT_FOUND", /channel/));
  });

  it("are saved, and shown to whoever asked and nobody else", async () => {
    test.service.answer(image());
    const id = request();
    const made = await makeImages({ request: id });
    expect(made.images).toEqual([
      expect.objectContaining({ mimeType: "image/png", bytes: PNG.length }),
    ]);
    const [{ ref }] = made.images;
    await expect(open(ref, author)).resolves.toEqual({
      mimeType: "image/png",
      size: PNG.length,
      offset: 0,
      data: PNG.toString("base64"),
      next: null,
    });
    for (const other of [admin, editor]) {
      await expect(open(ref, other)).rejects.toMatchObject(
        refusal("AI_FILE_NOT_FOUND", /Only whoever asked/),
      );
    }
    await expect(makeImages({ request: id })).resolves.toEqual(made);
    await test.restart();
    await expect(open(ref, author)).resolves.toMatchObject({ next: null });
    await expect(
      test.run("mastheadAiAnswer", { request: id }, author),
    ).resolves.toMatchObject({ state: "DONE", images: made });
    expect(test.service.sent).toHaveLength(1);
  });

  it("are drafted a prompt from the post", async () => {
    test.service.answer(says({ prompt: "Gulls at dawn" }), image());
    await expect(
      makeImages({ prompt: null, title: "Gulls", text: "Gulls." }),
    ).resolves.toMatchObject({ prompt: "Gulls at dawn" });
  });

  it("can start from one of the person's own, or from a post's", async () => {
    test.service.answer(image(), image(), image());
    const [{ ref }] = (await makeImages()).images;
    await makeImages({ fromRef: ref });
    expect(JSON.stringify(test.service.sent[1].body)).toContain(
      PNG.toString("base64"),
    );
    await expect(makeImages({ fromRef: ref }, editor)).rejects.toMatchObject(
      refusal("AI_FILE_NOT_FOUND", /./),
    );
    const postId = test.addPost([{ ref, mimeType: "image/png" }]);
    await makeImages({ fromRef: ref, fromPostId: postId }, editor);
    expect(test.service.sent).toHaveLength(3);
  });

  it("can't start from what the post named doesn't hold", async () => {
    test.service.answer(image());
    const [{ ref }] = (await makeImages()).images;
    await expect(
      makeImages({ fromRef: ref, fromPostId: test.addPost() }, editor),
    ).rejects.toMatchObject(refusal("AI_FILE_NOT_FOUND", /./));
    await expect(
      makeImages({ fromRef: ref, fromPostId: "nowhere" }, editor),
    ).rejects.toMatchObject(refusal("POST_NOT_FOUND", /./));
    expect(test.service.sent).toHaveLength(1);
  });

  it("are refused before any cost without a place for files", async () => {
    test.hasFiles = false;
    await expect(makeImages()).rejects.toMatchObject(
      refusal("AI_NOT_READY", /post-index/),
    );
    expect(await test.spends()).toEqual([]);
  });

  it("of two clicks at the edge of the budget, one is made", async () => {
    // One image is reserved at about 16 cents.
    await test.run("mastheadSetAiSettings", { monthlyBudgetUsd: 0.2 });
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    test.service.route = () => async () => {
      await held;
      return image()();
    };
    const click = () =>
      makeImages().catch((error: unknown) => {
        release();
        throw error;
      });
    const results = await Promise.allSettled([click(), click()]);
    expect(results.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(test.service.sent).toHaveLength(1);
  });
});

describe("videos", () => {
  it("say their price first, and need it accepted", async () => {
    await expect(
      test.run("mastheadAiPlanVideo", { seconds: 5 }, editor),
    ).resolves.toMatchObject({
      maxUsd: 0.537422,
      usualUsd: 0.5076,
      leftUsd: 20,
      seconds: 5,
      keyNote: expect.stringMatching(/key is changed/) as string,
    });
    await expect(makeVideo({ acceptedMaxUsd: 0.1 })).rejects.toMatchObject(
      refusal("AI_PRICE_NOT_ACCEPTED", /\$0\.54/),
    );
    expect(test.service.sent).toEqual([]);
  });

  it("are made, and fetched, and shown to whoever asked only", async () => {
    test.service.answer(started, completed, film);
    const postId = test.addPost();
    const id = request();
    const job = await makeVideo({ request: id, postId });
    expect(job).toMatchObject({ state: "RUNNING", postId, file: null });
    await poll();
    const list = (person: string) =>
      test.run<Job[]>("mastheadAiVideos", { postId }, person);
    const [ready] = await list(editor);
    expect(ready).toMatchObject({ id: job.id, state: "READY" });
    expect(await list(admin)).toEqual([]);
    const ref = ready.file?.ref ?? "";
    await expect(open(ref, editor)).resolves.toMatchObject({
      mimeType: "video/mp4",
      data: MP4.toString("base64"),
      next: null,
    });
    await expect(open(ref, admin)).rejects.toMatchObject(
      refusal("AI_FILE_NOT_FOUND", /./),
    );
    // The same click again tells how the video is by now, and costs nothing.
    await expect(makeVideo({ request: id, postId })).resolves.toMatchObject({
      id: job.id,
      state: "READY",
    });
    await expect(
      test.run("mastheadAiAnswer", { request: id }, editor),
    ).resolves.toMatchObject({ state: "DONE", video: { id: job.id } });
    expect(test.service.sent).toHaveLength(3);
  });

  it("of a post that isn't there are refused", async () => {
    await expect(makeVideo({ postId: "nowhere" })).rejects.toMatchObject(
      refusal("POST_NOT_FOUND", /./),
    );
    expect(await test.spends()).toEqual([]);
  });

  it("are one at a time for each person", async () => {
    test.service.route = ({ method }) =>
      method === "POST" ? started : completed;
    const results = await Promise.allSettled([makeVideo(), makeVideo()]);
    expect(results.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    const [refused] = results.filter(({ status }) => status === "rejected");
    expect((refused as PromiseRejectedResult).reason).toMatchObject(
      refusal("AI_VIDEO_RUNNING", /Wait/),
    );
    await expect(makeVideo({}, admin)).resolves.toMatchObject({
      state: "RUNNING",
    });
    expect(await test.spends()).toHaveLength(2);
  });

  it("that failed don't stop the next", async () => {
    test.service.answer(failsWith(400), started);
    await expect(makeVideo()).resolves.toMatchObject({ state: "FAILED" });
    await expect(makeVideo()).resolves.toMatchObject({ state: "RUNNING" });
  });

  it("start from the post's image", async () => {
    test.service.answer(image(), started);
    const [{ ref }] = (await makeImages({}, editor)).images;
    await makeVideo({ firstFrameRef: ref });
    expect(JSON.stringify(test.service.sent[1].body)).toContain(
      PNG.toString("base64"),
    );
  });

  it("are finished, but not shown, after their maker was removed", async () => {
    test.service.answer(started, completed, film);
    const postId = test.addPost();
    await makeVideo({ postId });
    await test.run("mastheadRemoveMember", { id: editor });
    await poll();
    const job = await test.jobs();
    expect(job).toMatchObject([{ state: "READY" }]);
    await expect(
      test.run("mastheadAiVideos", { postId }, editor),
    ).rejects.toMatchObject(refusal("FORBIDDEN", /./));
    await expect(open(job[0].file_ref ?? "", editor)).rejects.toMatchObject(
      refusal("FORBIDDEN", /./),
    );
  });
});
