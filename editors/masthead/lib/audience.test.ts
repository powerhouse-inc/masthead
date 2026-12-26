import { describe, expect, it } from "vitest";
import { roomFor, withChannel } from "../dev/testing.js";
import { audienceSays, audiencesOf } from "./audience.js";
import type { PostState } from "./newsroom.js";

const noor = roomFor("noor");
const kettle = noor.post("kettle").state;

describe("a newsletter", () => {
  it("names how many people get it", () => {
    const room = withChannel(noor.room, "substack", {
      moduleId: "mailchimp",
      name: "Letters",
      accountLabel: "1,204 people",
    });
    const state: PostState = {
      ...kettle,
      destinations: [{ ...kettle.destinations[0], channelId: "substack" }],
    };
    expect(audienceSays(audiencesOf(state, room))).toBe(
      "Letters sends it by email to 1,204 people.",
    );
    expect(audiencesOf(kettle, room)).toEqual([]);
  });
});
