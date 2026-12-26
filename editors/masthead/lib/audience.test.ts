import { describe, expect, it } from "vitest";
import { roomFor, withChannel } from "../dev/testing.js";
import { SAMPLE_NOW } from "../dev/sample.js";
import { audienceSays, audiencesOf, inboxQuestion } from "./audience.js";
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

  it("asks before the last step that a person takes, and only then", () => {
    const room = withChannel(noor.room, "substack", {
      moduleId: "mailchimp",
      name: "Letters",
      accountLabel: "1,204 people",
    });
    const letter = (state: PostState): PostState => ({
      ...state,
      destinations: [{ ...kettle.destinations[0], channelId: "substack" }],
    });
    const now = SAMPLE_NOW;
    const at = now + 86_400_000;
    const plan = { is: "plan", at } as const;
    const approve = { is: "approve" } as const;
    expect(inboxQuestion(letter(kettle), room, now, approve)?.says).toEqual([
      "Letters sends it by email to 1,204 people. An email can’t be taken back.",
      "Once everybody it takes has approved it, it goes out tomorrow at 12:00.",
    ]);
    // It isn't approved, so the slot alone sends nothing.
    expect(inboxQuestion(letter(kettle), room, now, plan)).toBeNull();
    const bulb = noor.post("bulb").state;
    const main = withChannel(noor.room, bulb.destinations[0].channelId, {
      moduleId: "mailchimp",
    });
    expect(inboxQuestion(bulb, main, now, plan)?.says[1]).toMatch(
      /^“.*” is approved, so it goes out tomorrow at .* by itself\.$/,
    );
    // Without a slot, an approval sends nothing.
    expect(
      inboxQuestion({ ...letter(kettle), schedule: null }, room, now, approve),
    ).toBeNull();
    expect(inboxQuestion(kettle, room, now, approve)).toBeNull();
  });
});
