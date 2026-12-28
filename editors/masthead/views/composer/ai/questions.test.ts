import { expect, it, vi } from "vitest";
import type { Actions, AiDraft, Answer, Kept } from "../../../lib/newsroom.js";
import { createQuestions, KEPT_IN } from "./questions.js";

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
}: { store?: ReturnType<typeof memoryStore>; kept?: Kept } = {}) {
  const ends: ((answer: Answer<AiDraft>) => void)[] = [];
  const writeDraft = vi.fn<Actions["writeDraft"]>(
    () => new Promise((resolve) => ends.push(resolve)),
  );
  const keptAnswer = vi.fn<Actions["keptAnswer"]>(() =>
    Promise.resolve({ ok: true, value: kept }),
  );
  const onAnswer = vi.fn();
  const questions = createQuestions({
    ...{ postId: "kettle", key: "the-daily:bo", store, onAnswer },
    actions: () => ({ writeDraft, keptAnswer }) as unknown as Actions,
  });
  return { questions, writeDraft, keptAnswer, onAnswer, ends, store };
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

it("forgets a request whose answer is gone", async () => {
  const before = open();
  ask(before);
  const next = open({ store: before.store });
  await settle();
  expect(next.questions.view().draft).toBeUndefined();
  expect(before.store.all.size).toBe(0);
});
