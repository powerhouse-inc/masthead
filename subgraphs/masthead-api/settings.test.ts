import {
  createNewsroom,
  createTestApi,
  PEOPLE,
  refusal,
  SET_UP,
} from "./testing.js";

const { admin, stranger } = PEOPLE;

describe("settings", () => {
  it("change only where they are given", async () => {
    const { api, driveId } = await createNewsroom();
    const run = (name: string, args: object) =>
      api.run(name, { driveId, ...args }, admin);
    await run("mastheadUpdateSettings", {
      tagline: "All of it",
      slug: "daily",
      language: "pt-br",
      timezone: "Asia/Kolkata",
      styleGuide: "Short sentences.",
    });
    await run("mastheadSetReviewRules", {
      requiredApprovals: 2,
      allowSelfApproval: true,
    });
    await run("mastheadSetAiSettings", {
      textModel: "a/b",
      monthlyBudgetUsd: 7.5,
    });
    expect(api.publication(driveId)).toMatchObject({
      name: "The Daily",
      tagline: "All of it",
      slug: "daily",
      language: "pt-BR",
      timezone: "Asia/Kolkata",
      styleGuide: "Short sentences.",
      requiredApprovals: 2,
      allowSelfApproval: true,
      textModel: "a/b",
      imageModel: null,
      monthlyBudgetUsd: 7.5,
    });
  });

  it("from two people at once are both kept", async () => {
    const { api, driveId } = await createNewsroom();
    await Promise.all([
      api.run("mastheadUpdateSettings", { driveId, tagline: "New" }, admin),
      api.run("mastheadUpdateSettings", { driveId, name: "Newer" }, admin),
      api.run(
        "mastheadSaveSlot",
        { driveId, weekday: 1, time: "09:00" },
        admin,
      ),
    ]);
    expect(api.publication(driveId)).toMatchObject({
      name: "Newer",
      tagline: "New",
      slots: [{ weekday: 1 }],
    });
  });

  it("refuse a slug that another publication has", async () => {
    const { api, driveId } = await createNewsroom();
    const other = api.addDrive({ owner: stranger });
    await api.run(
      "mastheadSetUp",
      { ...SET_UP, driveId: other, name: "Other" },
      stranger,
    );
    const update = (slug: string) =>
      api.run("mastheadUpdateSettings", { driveId, slug }, admin);
    const before = api.snapshot();
    await expect(update("other")).rejects.toMatchObject(
      refusal("SLUG_TAKEN", /taken.*another/),
    );
    expect(api.snapshot()).toEqual(before);
    // Its own is fine.
    await update("the-daily");
  });

  it("don't give one slug to two publications at once", async () => {
    const api = createTestApi();
    const drives = await Promise.all(
      ["One", "Two"].map(async (name) => {
        const driveId = api.addDrive({ owner: admin });
        await api.run("mastheadSetUp", { ...SET_UP, driveId, name }, admin);
        return driveId;
      }),
    );
    const results = await Promise.allSettled(
      drives.map((driveId) =>
        api.run("mastheadUpdateSettings", { driveId, slug: "same" }, admin),
      ),
    );
    expect(results.map(({ status }) => status).toSorted()).toEqual([
      "fulfilled",
      "rejected",
    ]);
  });

  it.each([
    ["mastheadUpdateSettings", { timezone: "Mars/Base" }, "UNKNOWN_TIMEZONE"],
    ["mastheadUpdateSettings", { language: "x y" }, "UNKNOWN_LANGUAGE"],
    ["mastheadUpdateSettings", { name: " " }, "BLANK_NAME"],
    ["mastheadUpdateSettings", { slug: "Not A Slug" }, "INVALID_SLUG"],
    [
      "mastheadSetReviewRules",
      { requiredApprovals: 6, allowSelfApproval: true },
      "INVALID_RULES",
    ],
    ["mastheadSetAiSettings", { monthlyBudgetUsd: -1 }, "INVALID_BUDGET"],
  ])("%s refuses %o", async (name, args, code) => {
    const { api, driveId } = await createNewsroom();
    const before = api.snapshot();
    await expect(
      api.run(name, { driveId, ...args }, admin),
    ).rejects.toMatchObject({ extensions: { code } });
    expect(api.snapshot()).toEqual(before);
  });
});
