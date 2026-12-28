import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Actions,
  AiDraft,
  AiImages,
  AiVideo,
  Answer,
  Kept,
} from "../../../lib/newsroom.js";
import { createQuestions, KEPT_IN, type Kind } from "./questions.js";

const DRAFT: AiDraft = {
  ...{ title: "Gulls", text: "They are back.", excerpt: "", tags: [] },
  ...{ gaps: [], newLinks: [], notes: [] },
};
const refused = (code: "UNHEARD" | "REFUSED" | "CANCELLED"): Answer<never> => ({
  ...{ ok: false, error: { code, message: "No." } },
});

function memoryStore() {
  const all = new Map<string, string>();
  return {
    all,
    getItem: (key: string) => all.get(key) ?? null,
    setItem: (key: string, text: string) => void all.set(key, text),
    removeItem: (key: string) => void all.delete(key),
  };
}

function open({
  store = memoryStore(),
  kept = { is: "gone" },
  looks = [],
}: {
  store?: ReturnType<typeof memoryStore>;
  /** What each look for an answer finds, or the last ones after `looks`. */
  kept?: Kept;
  looks?: Answer<Kept>[];
} = {}) {
  const ends: ((answer: Answer<AiDraft>) => void)[] = [];
  const writeDraft = vi.fn<Actions["writeDraft"]>(
    () => new Promise((resolve) => ends.push(resolve)),
  );
  const keptAnswer = vi.fn<Actions["keptAnswer"]>(() =>
    Promise.resolve(looks.shift() ?? { ok: true, value: kept }),
  );
  const made: ((answer: Answer<AiImages>) => void)[] = [];
  const makeImages = vi.fn<Actions["makeImages"]>(
    () => new Promise((resolve) => made.push(resolve)),
  );
  const onAnswer = vi.fn();
  const questions = createQuestions({
    ...{ postId: "kettle", key: "the-daily:bo", store, onAnswer },
    actions: () =>
      ({ writeDraft, makeImages, keptAnswer }) as unknown as Actions,
  });
  const calls = { writeDraft, makeImages, keptAnswer, onAnswer };
  return { questions, ...calls, ends, made, store };
}
const settle = () => new Promise((go) => setTimeout(go, 0));
const requestOf = (call: Parameters<Actions["writeDraft"]>) => call[1].request;
const ask = ({ questions }: ReturnType<typeof open>, brief = "Gulls") =>
  questions.ask("draft", { brief }, { title: "", body: "" });

it("says that it asks, and then what came, once", async () => {
  const it = open();
  ask(it);
  expect(it.questions.view().draft).toMatchObject({ state: "asking" });
  expect(it.questions.isAsking()).toBe(true);
  // A second press is no second question.
  ask(it);
  expect(it.writeDraft).toHaveBeenCalledTimes(1);
  it.ends[0]({ ok: true, value: DRAFT });
  await settle();
  expect(it.questions.view().draft).toMatchObject({
    ...{ state: "there", value: DRAFT, seen: { title: "", body: "" } },
  });
  expect(it.onAnswer).toHaveBeenCalledExactlyOnceWith("draft", true);
});

it("asks the very same once more if nobody knows of an answer", async () => {
  const it = open();
  ask(it);
  it.ends[0](refused("UNHEARD"));
  await settle();
  expect(it.questions.view().draft?.state).toBe("failed");
  it.questions.again("draft");
  const [first, second] = it.writeDraft.mock.calls;
  expect(second[0]).toBe(first[0]);
  expect(requestOf(second)).toBe(requestOf(first));
});

it("asks something new after a no", async () => {
  const it = open();
  ask(it);
  it.ends[0](refused("REFUSED"));
  await settle();
  it.questions.again("draft");
  const [first, second] = it.writeDraft.mock.calls;
  expect(requestOf(second)).not.toBe(requestOf(first));
});

it("stops waiting, and can wait for it after all", async () => {
  const it = open();
  ask(it);
  const { signal } = it.writeDraft.mock.calls[0][1];
  it.questions.stop("draft");
  expect(signal?.aborted).toBe(true);
  it.ends[0](refused("CANCELLED"));
  await settle();
  expect(it.questions.view().draft?.state).toBe("stopped");
  // Whoever has stopped it knows that, and isn't told.
  expect(it.onAnswer).not.toHaveBeenCalled();
  it.questions.again("draft");
  const [first, second] = it.writeDraft.mock.calls;
  expect(requestOf(second)).toBe(requestOf(first));
});

it("forgets what is discarded, also if the answer comes later", async () => {
  const it = open();
  ask(it);
  it.questions.discard("draft");
  expect(it.questions.view().draft).toBeUndefined();
  expect(it.questions.isAsking()).toBe(false);
  it.ends[0]({ ok: true, value: DRAFT });
  await settle();
  expect(it.questions.view().draft).toBeUndefined();
  ask(it, "Other birds");
  it.ends[1]({ ok: true, value: DRAFT });
  await settle();
  expect(it.questions.view().draft?.wish).toEqual({ brief: "Other birds" });
});

it("can bring back what was discarded", async () => {
  const it = open();
  ask(it);
  it.ends[0]({ ok: true, value: DRAFT });
  await settle();
  const back = it.questions.discard("draft");
  back();
  expect(it.questions.view().draft?.value).toBe(DRAFT);
});

it("knows which parts are settled", async () => {
  const it = open();
  ask(it);
  it.ends[0]({ ok: true, value: DRAFT });
  await settle();
  const back = it.questions.settle("draft", "title");
  expect([...it.questions.view().draft!.done]).toEqual(["title"]);
  back();
  expect([...it.questions.view().draft!.done]).toEqual([]);
});

it("keeps only the request for a page that is loaded anew", async () => {
  const it = open();
  ask(it, "A secret about gulls");
  const kept = [...it.store.all].flat().join(" ");
  expect(kept).toContain(requestOf(it.writeDraft.mock.calls[0]));
  expect(kept).not.toMatch(/secret/);
  const answers = { draft: DRAFT };
  const next = open({ store: it.store, kept: { is: "there", answers } });
  await settle();
  expect(next.keptAnswer).toHaveBeenCalledTimes(1);
  expect(next.questions.view().draft).toMatchObject({
    ...{ state: "there", value: DRAFT, wish: null, seen: null },
  });
  next.questions.discard("draft");
  expect(it.store.all.has(`${KEPT_IN}the-daily:bo`)).toBe(false);
});

it("asks nobody where nothing was asked before", async () => {
  const it = open();
  await settle();
  expect(it.keptAnswer).not.toHaveBeenCalled();
});

describe("on a page that is loaded anew", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const LOST = {
    ok: false,
    error: { code: "OFFLINE", message: "No." },
  } as const;
  const IMAGES = { images: [], problem: null, notes: [] };
  const order = ({ questions }: ReturnType<typeof open>, prompt = "Gulls") =>
    questions.ask("images", { prompt, count: 4, acceptedMaxUsd: 1 }, {});

  /** Images are ordered, and the page is loaded again before they come. */
  function reloaded(...looks: Answer<Kept>[]) {
    const before = open();
    order(before);
    const next = open({ store: before.store, looks });
    return { ...next, first: before.makeImages.mock.calls[0][1].request };
  }

  it("shows what is still being made, and then what came", async () => {
    const it = reloaded(
      { ok: true, value: { is: "running" } },
      { ok: true, value: { is: "running" } },
      { ok: true, value: { is: "there", answers: { images: IMAGES } } },
    );
    const { questions } = it;
    expect(questions.view().images).toMatchObject({
      ...{ state: "asking", wish: null, isLooking: true },
    });
    await pass(0);
    expect(questions.view().images).toMatchObject({
      ...{ state: "asking", isLooking: false },
    });
    // No second order goes out beside it.
    order(it);
    expect(it.makeImages).not.toHaveBeenCalled();
    await pass(10_000);
    expect(it.keptAnswer.mock.calls).toEqual([
      [it.first],
      [it.first],
      [it.first],
    ]);
    expect(questions.view().images).toMatchObject({
      ...{ state: "there", value: IMAGES },
    });
    expect(it.onAnswer).toHaveBeenCalledExactlyOnceWith("images", true);
    expect(questions.mayStillRun("images")).toBe(false);
  });

  it("looks again after a look that failed", async () => {
    const it = reloaded(LOST, LOST, LOST, {
      ...{ ok: true, value: { is: "there", answers: { images: IMAGES } } },
    });
    await pass(1000);
    expect(it.questions.view().images?.state).toBe("asking");
    expect(it.store.all.size).toBe(1);
    await pass(60_000);
    expect(it.questions.view().images?.state).toBe("there");
  });

  it("can stop waiting, and go on after all", async () => {
    const it = reloaded(
      { ok: true, value: { is: "running" } },
      { ok: true, value: { is: "there", answers: { images: IMAGES } } },
    );
    await pass(0);
    it.questions.stop("images");
    expect(it.questions.view().images).toMatchObject({
      ...{ state: "stopped", why: { code: "CANCELLED" } },
    });
    await pass(60_000);
    expect(it.keptAnswer).toHaveBeenCalledTimes(1);
    expect(it.questions.mayStillRun("images")).toBe(true);
    it.questions.again("images");
    await pass(0);
    expect(it.questions.view().images?.state).toBe("there");
    expect(it.makeImages).not.toHaveBeenCalled();
  });

  it("says why it came to nothing", async () => {
    const why = { code: "REFUSED", message: "The model said no." } as const;
    const it = reloaded({ ok: true, value: { is: "failed", why } });
    await pass(0);
    expect(it.questions.view().images).toMatchObject({ state: "failed", why });
    expect(it.questions.mayStillRun("images")).toBe(false);
    expect(it.store.all.size).toBe(0);
  });

  it("forgets a request only once it is gone at a second look", async () => {
    // The first look can be faster than the order itself.
    const it = reloaded({ ok: true, value: { is: "gone" } });
    await pass(0);
    expect(it.questions.view().images?.state).toBe("asking");
    await pass(5000);
    expect(it.keptAnswer).toHaveBeenCalledTimes(2);
    expect(it.questions.view().images).toBeUndefined();
    expect(it.questions.mayStillRun("images")).toBe(false);
    expect(it.store.all.size).toBe(0);
  });

  it("finds a video that was being ordered, a prompt and a rewrite, too", async () => {
    const video = { id: "one", state: "RUNNING" } as AiVideo;
    const rewrite = { text: "Gulls.", gaps: [], newLinks: [], notes: [] };
    const prompt = { prompt: "A gull", notes: [] };
    for (const [kind, value] of Object.entries({ video, rewrite, prompt })) {
      const store = memoryStore();
      const kept = JSON.stringify({ kettle: { [kind]: "a-request" } });
      store.setItem(`${KEPT_IN}the-daily:bo`, kept);
      const answers = { [kind]: value };
      const it = open({ store, kept: { is: "there", answers } });
      await pass(0);
      expect(it.questions.view()[kind as Kind]?.value).toBe(value);
    }
  });
});

describe("whether an earlier order may still run", () => {
  const order = ({ questions }: ReturnType<typeof open>) =>
    questions.ask("images", { prompt: "", count: 1, acceptedMaxUsd: 1 }, {});
  const end = async (code: "UNHEARD" | "REFUSED" | null) => {
    const it = open();
    expect(it.questions.mayStillRun("images")).toBe(false);
    order(it);
    expect(it.questions.mayStillRun("images")).toBe(true);
    const value = { images: [], problem: null, notes: [] };
    it.made[0](code === null ? { ok: true, value } : refused(code));
    await settle();
    return it;
  };

  it("is known after an answer or a no", async () => {
    for (const code of [null, "REFUSED"] as const) {
      const { questions } = await end(code);
      expect(questions.mayStillRun("images")).toBe(false);
    }
  });

  it("isn't known if nobody heard, also once that is discarded", async () => {
    const { questions, store } = await end("UNHEARD");
    expect(questions.mayStillRun("images")).toBe(true);
    questions.discard("images");
    expect(questions.view().images).toBeUndefined();
    expect(questions.mayStillRun("images")).toBe(true);
    // They may be paid for, so another page finds them.
    expect(store.all.size).toBe(1);
  });
});
