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

  it("removing a preset's main place removes the preset if others need it", () => {
    const addX = actions.saveChannel({ id: "x1", moduleId: "x", name: "X" });
    const on = (channelId: string, role: "MAIN" | "TEASER" | "COPY" | "POST") =>
      ({ channelId, role, delayMinutes: 0 }) as const;
    const presets = {
      teaser: [on("t1", "MAIN"), on("blog", "TEASER")],
      copy: [on("blog", "POST"), on("t1", "MAIN"), on("x1", "COPY")],
      alone: [on("t1", "POST")],
      beside: [on("t1", "MAIN"), on("blog", "POST")],
      other: [on("blog", "MAIN"), on("x1", "TEASER")],
      empty: [],
    };
    const names = Object.keys(presets) as (keyof typeof presets)[];
    const state = setUp(
      add,
      addX,
      ...names.flatMap((id, index) => [
        actions.savePreset({ id, name: id, destinations: presets[id] }),
        actions.saveSlot({
          id: `slot-${id}`,
          weekday: index + 1,
          time: "09:00",
          presetId: id,
        }),
      ]),
      actions.removeChannel({ id: "t1" }),
    ).state.global;
    expect(state.presets).toStrictEqual([
      { id: "beside", name: "beside", destinations: [on("blog", "POST")] },
      { id: "other", name: "other", destinations: presets.other },
      // It was empty before, so it isn't this removal's to delete.
      { id: "empty", name: "empty", destinations: [] },
    ]);
    // The slots stay, without a preset that is gone.
    expect(state.slots.map((slot) => slot.presetId)).toStrictEqual([
      null,
      null,
      null,
      "beside",
      "other",
      "empty",
    ]);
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
