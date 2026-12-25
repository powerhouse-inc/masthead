import { createNewsroom, furnished, PEOPLE } from "./testing.js";

const { admin } = PEOPLE;

describe("slots and presets", () => {
  it("are added, changed and removed", async () => {
    const { api, driveId, presetId, slotId } = await furnished();
    const run = (name: string, args: object) =>
      api.run(name, { driveId, ...args }, admin);
    await expect(
      run("mastheadSaveSlot", {
        id: slotId,
        weekday: 5,
        time: "17:30",
        label: "Weekend",
        presetId,
      }),
    ).resolves.toBe(slotId);
    await run("mastheadSavePreset", {
      id: presetId,
      name: "Blog",
      destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
    });
    const { slots, presets } = api.publication(driveId);
    expect(slots).toEqual([
      { id: slotId, weekday: 5, time: "17:30", label: "Weekend", presetId },
    ]);
    expect(presets).toMatchObject([{ id: presetId, name: "Blog" }]);

    await run("mastheadRemovePreset", { id: presetId });
    expect(api.publication(driveId)).toMatchObject({
      presets: [],
      slots: [{ presetId: null }],
    });
    await run("mastheadRemoveSlot", { id: slotId });
    expect(api.publication(driveId).slots).toEqual([]);
  });

  const TEASER = { channelId: "blog", role: "TEASER", delayMinutes: 0 };
  it.each([
    [
      "mastheadSaveSlot",
      { id: "gone", weekday: 1, time: "09:00" },
      "SLOT_NOT_FOUND",
    ],
    ["mastheadSaveSlot", { weekday: 8, time: "09:00" }, "INVALID_TIME"],
    ["mastheadRemoveSlot", { id: "gone" }, "SLOT_NOT_FOUND"],
    [
      "mastheadSavePreset",
      { id: "gone", name: "P", destinations: [] },
      "PRESET_NOT_FOUND",
    ],
    [
      "mastheadSavePreset",
      { name: "P", destinations: [TEASER] },
      "MAIN_PLACE_NEEDED",
    ],
    ["mastheadRemovePreset", { id: "gone" }, "PRESET_NOT_FOUND"],
    ["mastheadRenameChannel", { id: "gone", name: "N" }, "CHANNEL_NOT_FOUND"],
    [
      "mastheadSetChannelEnabled",
      { id: "gone", enabled: true },
      "CHANNEL_NOT_FOUND",
    ],
    ["mastheadRemoveChannel", { id: "gone" }, "CHANNEL_NOT_FOUND"],
    ["mastheadRemoveChannel", { id: "blog" }, "BUILT_IN_CHANNEL"],
  ])("%s refuses %o in plain words", async (name, args, code) => {
    const { api, driveId } = await createNewsroom();
    const before = api.snapshot();
    const error = await api
      .run(name, { driveId, ...args }, admin)
      .catch((thrown: unknown) => thrown as Error);
    expect(error).toMatchObject({ extensions: { code } });
    expect((error as Error).message).not.toMatch(/gone|\bid\b/);
    expect(api.snapshot()).toEqual(before);
  });
});
