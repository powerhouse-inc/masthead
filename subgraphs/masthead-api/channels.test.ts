import { Post } from "../../document-models/post/index.js";
import { checkedSettings } from "./channels.js";
import { createNewsroom, furnished, PEOPLE, refusal } from "./testing.js";

const { admin, editor } = PEOPLE;

describe("channels", () => {
  const add = async (args: object) => {
    const { api, driveId } = await createNewsroom();
    const before = api.snapshot();
    const call = api.run<string>(
      "mastheadAddChannel",
      { driveId, name: "Letter", ...args },
      admin,
    );
    return { api, driveId, before, call };
  };

  it("that hand off are connected at once, with their address", async () => {
    const { api, driveId, call } = await add({
      moduleId: "substack",
      address: " https://Daily.substack.com/?utm_source=x#top ",
    });
    const id = await call;
    expect(api.publication(driveId).channels.at(-1)).toEqual({
      id,
      moduleId: "substack",
      name: "Letter",
      enabled: true,
      connectionState: "CONNECTED",
      accountLabel: null,
      settings: [{ key: "address", value: "https://daily.substack.com" }],
    });
  });

  it.each([
    [{ moduleId: " " }, "UNKNOWN_MODULE", /Choose/],
    [{ moduleId: "nope" }, "UNKNOWN_MODULE", /Choose/],
    [{ moduleId: "blog" }, "BUILT_IN_CHANNEL", /blog/],
    [{ moduleId: "substack" }, "INVALID_ADDRESS", /https:\/\//],
    [
      { moduleId: "substack", address: "http://daily.substack.com" },
      "INVALID_ADDRESS",
      /https:\/\//,
    ],
    [
      { moduleId: "substack", address: "daily" },
      "INVALID_ADDRESS",
      /https:\/\//,
    ],
    [
      { moduleId: "substack", address: "https://ada:hunter2@substack.com" },
      "INVALID_ADDRESS",
      /password/,
    ],
    [
      { moduleId: "blog", address: "https://example.com" },
      "ADDRESS_NOT_USED",
      /address/,
    ],
  ])("refuse %o", async (args, code, message) => {
    const { api, before, call } = await add(args);
    const error = await call.catch((thrown: unknown) => thrown);
    expect(error).toMatchObject(refusal(code, message));
    expect(JSON.stringify(error)).not.toContain("hunter2");
    expect(api.snapshot()).toEqual(before);
  });

  it("refuse a setting that is given twice or has no name", () => {
    expect(checkedSettings([{ key: " a ", value: "1" }])).toEqual([
      { key: "a", value: "1" },
    ]);
    const refused = (keys: string[]) => () =>
      checkedSettings(keys.map((key) => ({ key, value: "s3cret" })));
    expect(refused(["a", "b", "a "])).toThrow(/"a" is given twice/);
    expect(refused([" "])).toThrow(/needs a name/);
  });

  it("are renamed, switched off and removed", async () => {
    const { api, driveId, channelId, presetId } = await furnished();
    const run = (name: string, args: object) =>
      api.run(name, { driveId, id: channelId, ...args }, admin);
    await run("mastheadRenameChannel", { name: "Weekly" });
    await run("mastheadSetChannelEnabled", { enabled: false });
    expect(api.publication(driveId).channels.at(-1)).toMatchObject({
      name: "Weekly",
      enabled: false,
      connectionState: "CONNECTED",
      settings: [{ key: "address", value: "https://daily.substack.com" }],
    });
    await run("mastheadRemoveChannel", {});
    expect(api.publication(driveId)).toMatchObject({
      channels: [{ id: "blog" }],
      presets: [{ id: presetId, destinations: [{ channelId: "blog" }] }],
    });
  });

  it("say which presets need them", async () => {
    const { api, driveId, channelId, presetId } = await furnished();
    const soloId = await api.run(
      "mastheadSavePreset",
      {
        driveId,
        name: "Letter only",
        destinations: [{ channelId, role: "MAIN", delayMinutes: 0 }],
      },
      admin,
    );
    const use = (person: string, id = channelId) =>
      api.run("mastheadChannelUse", { driveId, channelId: id }, person);
    const before = api.snapshot();
    await expect(use(admin)).resolves.toEqual({
      presets: [
        { id: presetId, name: "Everywhere", disappears: false },
        { id: soloId, name: "Letter only", disappears: true },
      ],
      postIds: [],
    });
    expect(api.snapshot()).toEqual(before);
    await expect(use(editor)).rejects.toMatchObject(
      refusal("FORBIDDEN", /admin/),
    );
    await expect(use(admin, "gone")).rejects.toMatchObject({
      extensions: { code: "CHANNEL_NOT_FOUND" },
    });
  });

  it("say which posts go there and aren't finished", async () => {
    const { api, driveId, channelId } = await furnished();
    const newPost = async (places: string[]) => {
      const destinations = places.map((id, index) => ({
        channelId: id,
        role: index === 0 ? "MAIN" : "COPY",
        delayMinutes: 0,
      }));
      const args = { driveId, title: "News", status: "DRAFT", destinations };
      const { postId } = await api.run<{ postId: string }>(
        "mastheadCreatePost",
        { ...args, origin: crypto.randomUUID() },
        editor,
      );
      return postId;
    };
    const ids = [
      await newPost(["blog", channelId]),
      await newPost(["blog"]),
      await newPost([channelId]),
      await newPost([channelId]),
    ];
    const who = { by: { id: editor }, at: new Date().toISOString() };
    await api.write(ids[3], Post.actions.archive(who));
    const use = (id: string) =>
      api.run<{ postIds: string[] }>(
        "mastheadChannelUse",
        { driveId, channelId: id },
        admin,
      );
    await expect(use(channelId)).resolves.toMatchObject({
      postIds: [ids[0], ids[2]],
    });
    await expect(use("blog")).rejects.toMatchObject({
      extensions: { code: "BUILT_IN_CHANNEL" },
    });
  });
});
