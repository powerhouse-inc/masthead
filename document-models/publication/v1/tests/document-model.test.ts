import { describe, expect, it } from "vitest";
import { PublicationV1 } from "../../index.js";

describe("Publication v1", () => {
  it("creates an empty publication with the default rules", () => {
    const document = PublicationV1.utils.createDocument();
    expect(document.header.documentType).toBe("masthead/publication");
    expect(document.state.global).toStrictEqual({
      driveId: null,
      name: null,
      tagline: null,
      slug: null,
      language: null,
      timezone: null,
      styleGuide: null,
      requiredApprovals: 1,
      allowSelfApproval: false,
      textModel: null,
      imageModel: null,
      videoModel: null,
      monthlyBudgetUsd: 20,
      members: [],
      formerMembers: [],
      slots: [],
      presets: [],
      channels: [],
    });
  });
});
