import { describe, expect, it } from "vitest";
import {
  BuiltInChannel,
  ChannelModuleFixed,
  ChannelNotFound,
} from "../errors.js";
import { actions, expectRejected, setUp } from "./helpers.js";

const add = actions.saveChannel({
  id: "t1",
  moduleId: "telegram",
  name: "Readers",
  settings: [{ key: "chatId", value: "42" }],
});
const connect = actions.setChannelConnection({
  id: "t1",
  state: "CONNECTED",
  accountLabel: "@readers",
});
const channel = (document: ReturnType<typeof setUp>) =>
  document.state.global.channels.find((c) => c.id === "t1");

describe("Publication v1 channels", () => {
  it("creates a channel enabled and disconnected", () => {
    expect(channel(setUp(add))).toStrictEqual({
      id: "t1",
      moduleId: "telegram",
      name: "Readers",
      enabled: true,
      connectionState: "DISCONNECTED",
      accountLabel: null,
      settings: [{ key: "chatId", value: "42" }],
    });
  });

  it("keeps the connection and the switch when it replaces a channel", () => {
    const document = setUp(
      add,
      connect,
      actions.setChannelEnabled({ id: "t1", enabled: false }),
      actions.saveChannel({ id: "t1", moduleId: "telegram", name: "Fans" }),
    );
    expect(channel(document)).toStrictEqual({
      id: "t1",
      moduleId: "telegram",
      name: "Fans",
      enabled: false,
      connectionState: "CONNECTED",
      accountLabel: "@readers",
      settings: [{ key: "chatId", value: "42" }],
    });
  });

  it("clears the settings only for an empty list", () => {
    const document = setUp(
      add,
      actions.saveChannel({
        id: "t1",
        moduleId: "telegram",
        name: "Readers",
        settings: [],
      }),
    );
    expect(channel(document)?.settings).toStrictEqual([]);
  });

  it("refuses to change a channel's module", () => {
    expectRejected(
      setUp(add),
      actions.saveChannel({ id: "t1", moduleId: "slack", name: "Readers" }),
      ChannelModuleFixed,
    );
  });

  it("keeps the account label until it is disconnected", () => {
    const reconnect = actions.setChannelConnection({
      id: "t1",
      state: "NEEDS_RECONNECT",
    });
    expect(channel(setUp(add, connect, reconnect))).toMatchObject({
      connectionState: "NEEDS_RECONNECT",
      accountLabel: "@readers",
    });
    const disconnect = actions.setChannelConnection({
      id: "t1",
      state: "DISCONNECTED",
    });
    expect(channel(setUp(add, connect, disconnect))).toMatchObject({
      connectionState: "DISCONNECTED",
      accountLabel: null,
    });
  });

  it("disables the Blog channel but does not remove it", () => {
    const document = setUp(
      actions.setChannelEnabled({ id: "blog", enabled: false }),
    );
    expect(document.state.global.channels[0]?.enabled).toBe(false);
    expectRejected(
      document,
      actions.removeChannel({ id: "blog" }),
      BuiltInChannel,
    );
  });

  it("removing a channel removes it from presets", () => {
    const main = { channelId: "blog", role: "MAIN", delayMinutes: 0 } as const;
    const state = setUp(
      add,
      actions.savePreset({
        id: "p1",
        name: "Both",
        destinations: [
          main,
          { channelId: "t1", role: "TEASER", delayMinutes: 5 },
        ],
      }),
      actions.removeChannel({ id: "t1" }),
    ).state.global;
    expect(state.channels.map((c) => c.id)).toStrictEqual(["blog"]);
    expect(state.presets[0]?.destinations).toStrictEqual([main]);
  });

  it("refuses to change a channel that does not exist", () => {
    for (const action of [
      actions.setChannelEnabled({ id: "no", enabled: true }),
      actions.setChannelConnection({ id: "no", state: "CONNECTED" }),
      actions.removeChannel({ id: "no" }),
    ]) {
      expectRejected(setUp(), action, ChannelNotFound);
    }
  });
});
