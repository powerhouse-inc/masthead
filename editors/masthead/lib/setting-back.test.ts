import { afterEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { atDesk, done, value } from "../dev/testing.js";
import { changes } from "./after.js";
import type { Line } from "./consequences.js";
import { seenIn } from "./revision.js";
import { samePreset, rulesBack, settingBack } from "./setting-back.js";

const ready = sampleNewsroom().snapshot();
const { state } = ready.publication;
const rules = (requiredApprovals: number, allowSelfApproval: boolean) => ({
  requiredApprovals,
  allowSelfApproval,
});

describe("an Undo in the settings", () => {
  it("goes only as long as it is what one has set oneself", async () => {
    const back = vi.fn(() =>
      Promise.resolve({ ok: true, value: null } as const),
    );
    let budget = 20;
    const undo = settingBack({
      latest: () => ({
        ...ready,
        publication: {
          ...ready.publication,
          state: { ...state, monthlyBudgetUsd: budget },
        },
      }),
      isMine: (now) => now.monthlyBudgetUsd === 20,
      stays: "Somebody has changed the budget since, so it stays.",
      back,
    });
    expect(await undo()).toMatchObject({ ok: true });
    budget = 50;
    expect(await undo()).toMatchObject({
      ok: false,
      error: { message: expect.stringMatching(/budget/) as string },
    });
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("does nothing once nobody is signed in any more", async () => {
    const back = vi.fn(() =>
      Promise.resolve({ ok: true, value: null } as const),
    );
    const undo = settingBack({
      latest: () => ({ status: "loading" }),
      isMine: () => true,
      stays: "",
      back,
    });
    expect(await undo()).toMatchObject({ error: { code: "SIGNED_OUT" } });
    expect(back).not.toHaveBeenCalled();
  });
});

describe("an Undo of the review rules", () => {
  it("takes back only the rule that one has changed", () => {
    const back = rulesBack(rules(1, false), rules(2, false));
    expect(back(rules(2, false))).toEqual(rules(1, false));
    // Another admin has changed the other rule since. That stays.
    expect(back(rules(2, true))).toEqual(rules(1, true));
  });

  it("leaves a rule alone that somebody has changed again", () => {
    expect(rulesBack(rules(1, false), rules(2, false))(rules(3, false))).toBe(
      null,
    );
    expect(rulesBack(rules(1, false), rules(2, true))(rules(2, false))).toBe(
      null,
    );
  });
});

describe("an Undo of a new preset", () => {
  it("doesn’t go once somebody has changed it, or a slot starts with it", () => {
    const [preset] = state.presets;
    const free = { ...state, slots: [] };
    expect(samePreset(free, preset)).toBe(true);
    const slots = [{ ...state.slots[0], presetId: preset.id }];
    expect(samePreset({ ...state, slots }, preset)).toBe(false);
    const other = { ...preset, name: "Another" };
    expect(samePreset({ ...free, presets: [other] }, preset)).toBe(false);
    expect(samePreset({ ...free, presets: [] }, preset)).toBe(false);
    const less = { ...preset, destinations: preset.destinations.slice(1) };
    expect(samePreset({ ...free, presets: [less] }, preset)).toBe(false);
  });
});

describe("an Undo that touches approvals", () => {
  afterEach(() => void vi.useRealTimers());

  /** People may approve their own words, and Noor goes back on it. */
  async function rulesOnce(required = 1) {
    vi.useFakeTimers({ now: SAMPLE_NOW });
    const newsroom = sampleNewsroom();
    const { actions } = atDesk(newsroom);
    const now = () => newsroom.snapshot();
    const [was, made] = [rules(required, false), rules(required, true)];
    await value(actions.setReviewRules(made));
    const asked: Line[][] = [];
    const undo = (answer: () => Promise<boolean>) =>
      settingBack({
        latest: now,
        isMine: ({ allowSelfApproval }) => allowSelfApproval,
        stays: "",
        step: () => changes.setReviewRules(was),
        isWanted(lines) {
          asked.push([...lines]);
          return answer();
        },
        back: () => actions.setReviewRules(was),
      })();
    /** Noor writes something, and approves it alone. */
    const approve = async (id: string) => {
      const { state: old } = now().posts.find((one) => one.id === id)!;
      const change = { excerpt: "By Noor" };
      await value(actions.editPost(id, change, seenIn(old)));
      const next = () => now().posts.find((one) => one.id === id)!;
      if (old.status !== "IN_REVIEW") {
        await value(actions.submit(id, seenIn(next().state)));
      }
      const post = next();
      await value(actions.approve(post));
    };
    const isAllowed = () => now().rules.allowSelfApproval;
    return { asked, undo, approve, isAllowed, now };
  }

  it("goes straight on if only other people can approve a post then", async () => {
    const { asked, undo, isAllowed, now } = await rulesOnce();
    expect(now().posts.some((one) => one.state.status === "IN_REVIEW")).toBe(
      true,
    );
    expect(await done(undo(() => Promise.resolve(false)))).toMatchObject({
      ok: true,
    });
    expect(asked).toEqual([]);
    expect(isAllowed()).toBe(false);
  });

  it("names a post that would need one more person, though it isn’t approved", async () => {
    const { asked, undo, approve, isAllowed, now } = await rulesOnce(2);
    // There are others who can approve it, too.
    await value(now().actions.setMemberRole("wren", "EDITOR"));
    await approve("kettle");
    const answer = await done(undo(() => Promise.resolve(false)));
    expect(answer).toMatchObject({ error: { code: "CANCELLED" } });
    expect(asked).toHaveLength(1);
    expect(asked[0].map(({ post }) => post.id)).toEqual(["kettle"]);
    expect(isAllowed()).toBe(true);
  });

  it("names the posts that got theirs since, and stays after a no", async () => {
    const { asked, undo, approve, isAllowed } = await rulesOnce();
    await approve("kettle");
    const answer = await done(undo(() => Promise.resolve(false)));
    expect(answer).toMatchObject({ error: { code: "CANCELLED" } });
    expect(isAllowed()).toBe(true);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject([
      {
        post: { id: "kettle" },
        text: expect.stringMatching(/^Isn’t approved/) as string,
      },
    ]);
    await done(undo(() => Promise.resolve(true)));
    expect(isAllowed()).toBe(false);
  });

  it("asks again if another one is approved while somebody thinks", async () => {
    const { asked, undo, approve, isAllowed } = await rulesOnce();
    await approve("kettle");
    const answers: ((isWanted: boolean) => void)[] = [];
    const undone = undo(() => new Promise((resolve) => answers.push(resolve)));
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    await approve("battery");
    answers[0](true);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    expect(isAllowed()).toBe(true);
    answers[1](true);
    const answer = await done(undone);
    expect(answer.ok).toBe(true);
    expect(asked.map((lines) => lines.length)).toEqual([1, 2]);
    expect(isAllowed()).toBe(false);
  });
});
