import { channelsOf, modulesOf, rulesOf } from "./publication.js";

const channel = (id: string, moduleId: string, more: object = {}) => ({
  id,
  moduleId,
  name: id,
  enabled: true,
  accountLabel: null,
  connectionState: "CONNECTED" as const,
  settings: [],
  ...more,
});

it("lets editors and admins review, and nobody else", () => {
  const members = (["ADMIN", "AUTHOR", "EDITOR"] as const).map((role) => ({
    id: role.toLowerCase(),
    name: role,
    role,
    addedAt: "2026-12-25T00:00:00.000Z",
  }));
  const rules = { requiredApprovals: 2, allowSelfApproval: true };
  expect(rulesOf({ ...rules, members })).toEqual({
    ...rules,
    reviewers: ["admin", "editor"],
  });
});

describe("the channels of a publication", () => {
  const channels = [
    channel("blog", "blog"),
    channel("off", "x", { enabled: false }),
    channel("lost", "x", { connectionState: "NEEDS_RECONNECT" }),
    channel("odd", "a module that isn't there"),
  ];

  it("have a module, unless one of the two is gone", () => {
    const moduleOf = modulesOf({ channels });
    expect(moduleOf("blog")?.name).toBe("Blog");
    expect(moduleOf("off")?.id).toBe("x");
    expect(moduleOf("odd")).toBeUndefined();
    expect(moduleOf("gone")).toBeUndefined();
  });

  it("are on or off, and connected or not", () => {
    const channelOf = channelsOf({ channels });
    expect(channelOf("blog")).toMatchObject({ enabled: true, connected: true });
    expect(channelOf("off")).toMatchObject({ enabled: false, connected: true });
    expect(channelOf("lost")).toMatchObject({
      enabled: true,
      connected: false,
    });
    expect(channelOf("gone")).toBeUndefined();
  });

  it("have settings, by which some take longer texts", () => {
    const settings = [{ key: "longPosts", value: "yes" }];
    const channelOf = channelsOf({
      channels: [channel("x", "x", { settings })],
    });
    expect(channelOf("x")).toMatchObject({ settings });
  });
});
