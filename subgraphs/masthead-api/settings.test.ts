import { createNewsroom, createTestApi, PEOPLE, refusal } from "./testing.js";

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

  it.each([
    ["mastheadUpdateSettings", { name: "x".repeat(101) }, /name .*Shorten/],
    ["mastheadUpdateSettings", { tagline: "x".repeat(301) }, /tagline .*300/],
    [
      "mastheadUpdateSettings",
      { styleGuide: "x".repeat(20_001) },
      /style guide .*20,000/,
    ],
    ["mastheadSetAiSettings", { textModel: "x".repeat(201) }, /200/],
    [
      "mastheadSaveSlot",
      { weekday: 1, time: "09:00", label: "x".repeat(101) },
      /slot's name .*100/,
    ],
    [
      "mastheadSavePreset",
      { name: "x".repeat(101), destinations: [] },
      /name .*Shorten/,
    ],
    [
      "mastheadSavePreset",
      {
        name: "All",
        destinations: Array.from({ length: 31 }, () => ({
          ...{ channelId: "blog", role: "MAIN", delayMinutes: 0 },
        })),
      },
      /30 at most/,
    ],
    [
      "mastheadAddChannel",
      { moduleId: "mastodon", name: "x".repeat(101) },
      /name .*Shorten/,
    ],
    [
      "mastheadAddChannel",
      {
        moduleId: "substack",
        name: "Letter",
        address: `https://a.example/${"x".repeat(2000)}`,
      },
      /channel .*2,000/,
    ],
    ["mastheadRenameChannel", { id: "blog", name: "x".repeat(101) }, /name/],
  ])("can only be so long: %s", async (name, args, message) => {
    const { api, driveId } = await createNewsroom();
    const before = api.snapshot();
    await expect(
      api.run(name, { driveId, ...args }, admin),
    ).rejects.toMatchObject(refusal("TOO_MUCH", message));
    expect(api.snapshot()).toEqual(before);
  });

  it("are told how long an address can be, however long it is", async () => {
    const { api, driveId } = await createNewsroom();
    for (const length of [61, 201]) {
      const slug = "x".repeat(length);
      await expect(
        api.run("mastheadUpdateSettings", { driveId, slug }, admin),
      ).rejects.toMatchObject(refusal("INVALID_SLUG", /up to 60 lowercase/));
    }
  });

  it("can't have a character that can't be stored", async () => {
    const { api, driveId } = await createNewsroom();
    for (const args of [{ styleGuide: "A\0" }, { tagline: "\ud83d" }]) {
      await expect(
        api.run("mastheadUpdateSettings", { driveId, ...args }, admin),
      ).rejects.toMatchObject(refusal("INVALID", /Paste it again/));
    }
  });

  it("give the drive the publication's new name, too", async () => {
    const { api, driveId } = await createNewsroom();
    const update = (args: object) =>
      api.run("mastheadUpdateSettings", { driveId, ...args }, admin);
    const nameInConnect = () =>
      (
        api.documents("powerhouse/document-drive")[0].state as {
          global?: { name?: string };
        }
      ).global?.name;
    await update({ tagline: "New" });
    expect(nameInConnect()).toBe("The Daily");
    await update({ name: " The Weekly " });
    expect(nameInConnect()).toBe("The Weekly");
  });

  it("refuse a slug that another publication has", async () => {
    const { api, driveId } = await createNewsroom();
    await api.create(stranger, { name: "Other" });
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
        const { driveId } = await api.create(admin, { name });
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
