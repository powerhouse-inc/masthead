import { describe, expect, it } from "vitest";
import type { Answering } from "./actions.js";
import type { AiIdeas } from "./newsroom.js";
import { createSlotIdeas } from "./slot-ideas.js";

const came = { ideas: [{ title: "Zips", brief: "", newLinks: [] }], notes: [] };
const yes = () =>
  Promise.resolve({ ok: true, value: came }) as Answering<AiIdeas>;
const no = (code: "UNHEARD" | "BAD_USER_INPUT") => () =>
  Promise.resolve({
    ok: false,
    error: { code, message: "No." },
  }) as Answering<AiIdeas>;

function asking(...answers: (() => Answering<AiIdeas>)[]) {
  const requests: string[] = [];
  const ask = (request: string) => {
    requests.push(request);
    return (answers.shift() ?? yes)();
  };
  return { requests, ask };
}

describe("the ideas for a slot", () => {
  it("asks again with the same request after a lost answer", async () => {
    const ideas = createSlotIdeas();
    const { requests, ask } = asking(no("UNHEARD"), yes);
    await ideas.find("a", ask);
    await ideas.find("a", ask);
    expect(requests[1]).toBe(requests[0]);
  });

  it("asks something new after a plain no", async () => {
    const ideas = createSlotIdeas();
    const { requests, ask } = asking(no("BAD_USER_INPUT"), yes);
    await ideas.find("a", ask);
    await ideas.find("a", ask);
    expect(requests[1]).not.toBe(requests[0]);
  });

  it("asks once while one is on its way, and keeps what came", async () => {
    const ideas = createSlotIdeas();
    const { requests, ask } = asking();
    await Promise.all([ideas.find("a", ask), ideas.find("a", ask)]);
    expect(requests).toHaveLength(1);
    expect(ideas.kept("a")).toEqual(came.ideas);
    ideas.keep("a", null);
    expect(ideas.kept("a")).toBeNull();
  });
});
