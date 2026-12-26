import { describe, expect, it } from "vitest";
import { roomFor, withChannel } from "../dev/testing.js";
import { helpAfterRefusal, toConnect } from "./after-refusal.js";
import type { PostState } from "./newsroom.js";

const { room, post } = roomFor("noor");
const kettle = post("kettle").state;

const withX = (change: Partial<PostState["destinations"][number]>) => ({
  ...kettle,
  destinations: kettle.destinations.map((one) =>
    one.channelId === "x" ? { ...one, ...change } : one,
  ),
});

describe("the button that makes a channel ready", () => {
  it("says what to do, not what is wrong", () => {
    const x = (change: Parameters<typeof withChannel>[2]) =>
      toConnect("x", withChannel(room, "x", change));
    expect(x({ enabled: false })).toBe("Switch X on");
    expect(x({ connectionState: "NEEDS_RECONNECT" })).toBe("Sign in to X");
    expect(x({ connectionState: "DISCONNECTED" })).toBe("Connect X");
    expect(x({ moduleId: "gone" })).toBe("Look at X");
    expect(toConnect("gone", room)).toBe("Look at the integrations");
  });
});

describe("after a channel has refused a post", () => {
  it("changing the text comes before sending the same again", () => {
    expect(helpAfterRefusal(kettle, "x", room)).toEqual([
      "text",
      "again",
      "leave-out",
    ]);
  });

  it("nothing is offered that would only fail again", () => {
    const long = withX({ text: `${"a".repeat(400)} {link}` });
    expect(helpAfterRefusal(long, "x", room)).toEqual(["text", "leave-out"]);
    const blind: PostState = {
      ...kettle,
      media: kettle.media.map((file) => ({ ...file, alt: "" })),
    };
    expect(helpAfterRefusal(blind, "x", room)).toEqual(["file", "leave-out"]);
    expect(
      helpAfterRefusal(
        { ...blind, ...withX({ withoutMedia: true }) },
        "x",
        room,
      ),
    ).toContain("again");
    // The title can't be changed any more, and the blog needs one.
    expect(helpAfterRefusal({ ...kettle, title: "" }, "blog", room)).toEqual([
      "leave-out",
    ]);
    const off = withChannel(room, "x", { enabled: false });
    expect(helpAfterRefusal(kettle, "x", off)).toEqual([
      "connect",
      "leave-out",
    ]);
  });
});
