import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleModuleOf, sampleNewsroom } from "../../dev/sample.js";
import { createDraft } from "./draft.js";
import { takesSays, whyNotFile, whyNotFiles } from "./takes.js";
import { createUploads } from "./uploads.js";

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2027-01-12T09:00:00Z") }));
afterEach(() => vi.useRealTimers());

const film = (size = 4) =>
  new File(["x".repeat(size)], "film.mp4", { type: "video/mp4" });

function desk(postId = "zip") {
  const newsroom = sampleNewsroom({ delay: 50 });
  const draft = createDraft({
    postId,
    ready: () => newsroom.snapshot(),
    keep: () => true,
  });
  newsroom.subscribe(() => draft.look());
  const uploads = createUploads({
    draft: () => draft,
    actions: () => newsroom.snapshot().actions,
    addressOf: () => "blob:it",
    forget: () => undefined,
  });
  const state = () =>
    newsroom.snapshot().posts.find(({ id }) => id === postId)!.state;
  return { newsroom, draft, uploads, state };
}
const settled = () => vi.advanceTimersByTimeAsync(5000);

describe("a file for a post", () => {
  it("is described before it goes, and becomes the cover if there is none", async () => {
    const { uploads, state, draft } = desk();
    uploads.add([film()], null);
    const [{ id }] = uploads.view();
    uploads.describe(id, { alt: "A zip", isAi: true });
    void uploads.send(id);
    await vi.advanceTimersByTimeAsync(260);
    expect(uploads.view()[0]).toMatchObject({ state: "sending" });
    expect(uploads.view()[0].part).toBeGreaterThan(0.2);
    // Typing goes on, and is saved meanwhile.
    draft.write("title", "While it goes up");
    uploads.describe(id, { alt: "A zip, closed" });
    await settled();
    expect(uploads.view()).toEqual([]);
    const [file] = state().media;
    expect(file).toMatchObject({ alt: "A zip, closed", aiGenerated: true });
    expect(state().coverId).toBe(file.id);
    expect(state().title).toBe("While it goes up");
    expect(draft.view()).toMatchObject({ news: [], saving: { is: "saved" } });
  });

  it("takes the place of a cover only if somebody says so", async () => {
    const { uploads, state } = desk("kettle");
    const { coverId } = state();
    uploads.add([film(), film(5)], null);
    const [first, second] = uploads.view();
    expect(first.isCover).toBe(false);
    void uploads.send(first.id);
    await settled();
    expect(state().coverId).toBe(coverId);
    uploads.describe(second.id, { isCover: true });
    void uploads.send(second.id);
    await settled();
    expect(state().media).toHaveLength(3);
    expect(state().coverId).toBe(state().media.at(-1)?.id);
  });

  it("goes to the place that it was chosen for", async () => {
    const { uploads, state } = desk();
    const [{ channelId }] = state().destinations;
    uploads.add([film()], channelId);
    void uploads.send(uploads.view()[0].id);
    await settled();
    expect(state().destinations[0].mediaId).toBe(state().media[0].id);
    expect(state().coverId ?? null).toBeNull();
  });

  it("isn't added to a post that was approved while it was on its way", async () => {
    const { newsroom, uploads, state, draft } = desk("kettle");
    uploads.add([film()], null);
    const [{ id }] = uploads.view();
    uploads.describe(id, { alt: "A film" });
    draft.saw(draft.view());
    void uploads.send(id);
    const { actions, posts } = newsroom.deskOf("dario").snapshot();
    void actions.approve(posts.find((post) => post.id === "kettle")!);
    await settled();
    draft.saw(draft.view());
    expect(state().status).toBe("APPROVED");
    expect(uploads.view()).toMatchObject([
      { alt: "A film", state: "asking", why: { code: "REFUSED" } },
    ]);
    // Sent once more, after the question.
    void uploads.send(id);
    await settled();
    expect(uploads.view()).toEqual([]);
    expect(state()).toMatchObject({ status: "IN_REVIEW" });
    expect(state().media).toHaveLength(2);
  });

  it("never overwrites what a colleague has said about it meanwhile", async () => {
    const { newsroom, uploads, state, draft } = desk("kettle");
    const { actions } = newsroom.snapshot();
    const addMedia = actions.addMedia.bind(actions);
    vi.spyOn(actions, "addMedia").mockImplementation(async (...input) => {
      const answer = await addMedia(...input);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return answer;
    });
    uploads.add([film()], null);
    const [{ id }] = uploads.view();
    uploads.describe(id, { alt: "A film" });
    void uploads.send(id);
    // The file is in the post, and its sender hasn't heard of it.
    const dario = newsroom.deskOf("dario");
    const there = () => state().media.find(({ alt }) => alt === "A film");
    while (!there()) await vi.advanceTimersByTimeAsync(20);
    uploads.describe(id, { alt: "A film of a kettle" });
    const mediaId = there()!.id;
    const { state: now } = dario
      .snapshot()
      .posts.find((post) => post.id === "kettle")!;
    void dario
      .snapshot()
      .actions.describeMedia(
        "kettle",
        mediaId,
        "Steam, filmed by Dario",
        now.contentRevision,
      );
    await settled();
    const field = `alt:${mediaId}` as const;
    const { words, clashes } = draft.view();
    const inSight = [
      words[field],
      ...(clashes.get(field)?.clashes ?? []).flatMap(({ mine, theirs }) => [
        mine,
        theirs,
      ]),
      ...draft.view().leftovers.map(({ text }) => text),
    ].join(" ");
    expect(inSight).toContain("Steam, filmed by Dario");
    expect(inSight).toContain("kettle");
  });

  it("says if it is there, but couldn't be made the cover", async () => {
    const { newsroom, uploads, draft } = desk("kettle");
    uploads.add([film()], null);
    const [{ id }] = uploads.view();
    uploads.describe(id, { alt: "A film", isCover: true });
    const { actions } = newsroom.snapshot();
    vi.spyOn(actions, "setCover").mockResolvedValue({
      ok: false,
      error: { code: "FAILED", message: "No cover today." },
    });
    const sent = uploads.send(id);
    await settled();
    expect(await sent).toMatchObject({
      unused: { message: "No cover today." },
    });
    expect(draft.view().post.state.media).toHaveLength(2);
  });

  it("can be stopped, and is tried again after a failure", async () => {
    const { newsroom, uploads, state } = desk();
    uploads.add([film()], null);
    const [{ id }] = uploads.view();
    uploads.describe(id, { alt: "A zip" });
    void uploads.send(id);
    await vi.advanceTimersByTimeAsync(120);
    uploads.cancel(id);
    await settled();
    expect(state().media).toEqual([]);
    expect(uploads.view()).toMatchObject([
      { alt: "A zip", state: "asking", why: null },
    ]);
    newsroom.setOnline(false);
    void uploads.send(id);
    await settled();
    expect(uploads.view()).toMatchObject([
      { alt: "A zip", why: { code: "OFFLINE" } },
    ]);
    newsroom.setOnline(true);
    void uploads.send(id);
    await settled();
    expect(state().media).toHaveLength(1);
    uploads.add([film()], null);
    uploads.cancel(uploads.view()[0].id);
    expect(uploads.view()).toEqual([]);
  });

  it("is one that a post can have", () => {
    expect(whyNotFile(film())).toBeNull();
    const text = new File(["x"], "notes.txt", { type: "text/plain" });
    expect(whyNotFile(text)).toMatch(/^“notes.txt” is neither/);
    const large = film();
    Object.defineProperty(large, "size", { value: 200 * 1024 * 1024 });
    expect(whyNotFile(large)).toMatch(
      /is 200 MB, and a post takes up to 100 MB/,
    );
  });

  it("is refused by its name, also beside others that are", () => {
    const text = (name: string) =>
      new File(["x"], name, { type: "text/plain" });
    expect(whyNotFiles([film()])).toBeNull();
    const both = whyNotFiles([text("one.txt"), film(), text("two.txt")])!;
    expect(both).toMatch(/“one.txt” is neither.*“two.txt” is neither/);
    const many = ["a", "b", "c", "d", "e"].map(text);
    expect(whyNotFiles(many)).toMatch(
      /“c” is .* “d” and “e” can’t be used, either\.$/,
    );
  });

  it("is told what each place takes", () => {
    expect(takesSays(sampleModuleOf("x")!)).toBe(
      "X takes JPEG, PNG, WebP and GIF images up to 5 MB, and MP4 videos up to 100 MB, with a width of 0.33 to 3.00 times the height, of 0.5 to 1200 seconds.",
    );
    expect(takesSays(sampleModuleOf("substack")!)).not.toMatch(/video/);
  });
});
