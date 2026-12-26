import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyNewsroom, sampleNewsroom } from "../dev/sample.js";
import { atDesk, value } from "../dev/testing.js";
import { firstSteps } from "./first-steps.js";
import type { MemoryNewsroom } from "./memory-newsroom.js";
import { roomOf } from "./room.js";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-25T12:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

const stepsIn = (newsroom: MemoryNewsroom) => {
  const ready = newsroom.snapshot();
  return firstSteps(ready.posts, roomOf(ready));
};
const open = (newsroom: MemoryNewsroom) =>
  stepsIn(newsroom)
    .filter(({ isDone }) => !isDone)
    .map(({ id }) => id);

describe("what to do first", () => {
  it("is four things in a new publication, and each goes once it is done", async () => {
    const newsroom = emptyNewsroom();
    const { actions } = atDesk(newsroom);
    expect(open(newsroom)).toEqual(["channel", "slot", "colleague", "post"]);

    const id = await value(actions.addChannel("discord", "Discord"));
    // There is a channel, and it gets nothing yet.
    expect(open(newsroom)).toContain("channel");
    const keys = { webhookUrl: "https://discord.example/1" };
    await value(actions.connectChannel(id, keys));
    expect(open(newsroom)).toEqual(["slot", "colleague", "post"]);

    await value(actions.saveSlot({ weekday: 2, time: "10:00" }));
    const address = `0x${"ab".repeat(20)}`;
    const ada = { address, name: "Ada", role: "EDITOR" } as const;
    await value(actions.addMember(ada));
    expect(open(newsroom)).toEqual(["post"]);

    const post = { title: "Hello", status: "IDEA", destinations: [] } as const;
    await value(actions.createPost(post));
    // Nothing is left to say.
    expect(stepsIn(newsroom)).toEqual([]);
  });

  it("doesn't come back for a channel that has been connected", async () => {
    const newsroom = emptyNewsroom();
    const { actions } = atDesk(newsroom);
    const id = await value(actions.addChannel("discord", "Discord"));
    const keys = { webhookUrl: "https://discord.example/1" };
    await value(actions.connectChannel(id, keys));
    await value(actions.setChannelEnabled(id, false));
    expect(open(newsroom)).not.toContain("channel");
    await value(actions.setChannelEnabled(id, true));
    newsroom.breakChannel(id, "key");
    expect(open(newsroom)).not.toContain("channel");
  });

  it("doesn't count a sign-in that nobody has finished", async () => {
    const newsroom = emptyNewsroom();
    const { actions } = atDesk(newsroom);
    const id = await value(actions.addChannel("x", "X"));
    const keys = { client_id: "a", client_secret: "b" };
    await value(actions.connectChannel(id, keys));
    expect(open(newsroom)).toContain("channel");
  });

  it("stays away once something has gone out there", async () => {
    const newsroom = sampleNewsroom();
    const { actions } = atDesk(newsroom);
    const { publication } = newsroom.snapshot();
    for (const { id } of publication.state.channels) {
      if (id !== "blog") await value(actions.disconnectChannel(id));
    }
    expect(stepsIn(newsroom)).toEqual([]);
  });

  it("is nothing for a publication at work", () => {
    expect(stepsIn(sampleNewsroom())).toEqual([]);
  });

  it("is for admins, who can do all of it", async () => {
    const newsroom = emptyNewsroom();
    const { actions } = atDesk(newsroom);
    const id = `0x${"cd".repeat(20)}`;
    const ben = { address: id, name: "Ben", role: "EDITOR" } as const;
    await value(actions.addMember(ben));
    newsroom.become(id);
    expect(stepsIn(newsroom)).toEqual([]);
  });
});
