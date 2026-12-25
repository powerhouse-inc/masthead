import { describe, expect, it } from "vitest";
import { AlreadySetUp, InvalidRules, NotSetUp } from "../errors.js";
import {
  actions,
  apply,
  AT,
  expectRejected,
  setUp,
  setUpInput,
  utils,
} from "./helpers.js";

describe("Publication v1 settings", () => {
  it("sets up a publication with its owner as admin and the Blog channel", () => {
    const state = apply(actions.setUp(setUpInput)).state.global;
    expect(state).toMatchObject({
      name: "The Daily",
      slug: "the-daily",
      timezone: "Europe/Berlin",
      language: "en",
      requiredApprovals: 1,
      allowSelfApproval: false,
      monthlyBudgetUsd: 20,
    });
    expect(state.members).toStrictEqual([
      { id: "ada", name: "Ada", role: "ADMIN", addedAt: AT },
    ]);
    expect(state.channels).toStrictEqual([
      {
        id: "blog",
        moduleId: "blog",
        name: "Blog",
        enabled: true,
        connectionState: "CONNECTED",
        accountLabel: null,
        settings: [],
      },
    ]);
  });

  it("refuses to be set up twice", () => {
    expectRejected(setUp(), actions.setUp(setUpInput), AlreadySetUp);
  });

  it("refuses every other operation before it is set up", () => {
    const document = utils.createDocument();
    const id = "x";
    for (const action of [
      actions.updateSettings({ name: "New" }),
      actions.setReviewRules({
        requiredApprovals: 2,
        allowSelfApproval: true,
      }),
      actions.setAiSettings({ monthlyBudgetUsd: 1 }),
      actions.addMember({ id, name: "X", role: "ADMIN", at: AT }),
      actions.setMemberRole({ id, role: "ADMIN" }),
      actions.renameMember({ id, name: "Y" }),
      actions.removeMember({ id }),
      actions.saveSlot({ id, weekday: 1, time: "09:00" }),
      actions.removeSlot({ id }),
      actions.savePreset({ id, name: "P", destinations: [] }),
      actions.removePreset({ id }),
      actions.saveChannel({ id, moduleId: "x", name: "X" }),
      actions.setChannelEnabled({ id, enabled: true }),
      actions.setChannelConnection({ id, state: "CONNECTED" }),
      actions.removeChannel({ id }),
    ]) {
      expectRejected(document, action, NotSetUp);
    }
  });

  it("updates only the settings it is given", () => {
    const state = setUp(
      actions.updateSettings({
        tagline: "News",
        styleGuide: "Short sentences.",
      }),
      actions.updateSettings({
        name: "Weekly",
        slug: "weekly",
        language: "de",
        timezone: "UTC",
        tagline: "",
      }),
      actions.updateSettings({ name: "Weekly" }),
    ).state.global;
    expect(state).toMatchObject({
      name: "Weekly",
      slug: "weekly",
      language: "de",
      timezone: "UTC",
      tagline: "",
      styleGuide: "Short sentences.",
    });
  });

  it("sets the review rules", () => {
    for (const requiredApprovals of [1, 5]) {
      const state = setUp(
        actions.setReviewRules({ requiredApprovals, allowSelfApproval: true }),
      ).state.global;
      expect(state).toMatchObject({
        requiredApprovals,
        allowSelfApproval: true,
      });
    }
  });

  it("refuses fewer than 1 or more than 5 approvals", () => {
    for (const requiredApprovals of [0, 6, 1.5]) {
      expectRejected(
        setUp(),
        actions.setReviewRules({
          requiredApprovals,
          allowSelfApproval: false,
        }),
        InvalidRules,
      );
    }
  });

  it("sets and clears the AI models and the budget", () => {
    const chosen = actions.setAiSettings({
      textModel: "a/text",
      imageModel: "a/image",
      videoModel: "a/video",
      monthlyBudgetUsd: 0,
    });
    expect(setUp(chosen).state.global).toMatchObject({
      textModel: "a/text",
      imageModel: "a/image",
      videoModel: "a/video",
      monthlyBudgetUsd: 0,
    });
    const cleared = setUp(
      chosen,
      actions.setAiSettings({ textModel: "", imageModel: "", videoModel: "" }),
      actions.setAiSettings({}),
    );
    expect(cleared.state.global).toMatchObject({
      textModel: null,
      imageModel: null,
      videoModel: null,
      monthlyBudgetUsd: 0,
    });
  });
});
