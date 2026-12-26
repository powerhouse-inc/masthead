import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleNewsroom } from "../dev/sample.js";
import { atDesk, done, roomFor, value } from "../dev/testing.js";
import { whyNotNow } from "./now.js";
import { roomOf } from "./room.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("whether a post can go out at once", () => {
  it("names the channel that is in the way", () => {
    const { room, post } = roomFor("noor");
    expect(whyNotNow(post("tram").state, room)).toBe(
      "LinkedIn needs a new sign-in. Sign in again under Integrations, or take it out of the post.",
    );
    expect(whyNotNow(post("kettle").state, room)).toBe(
      "Only an approved post can go out now.",
    );
    expect(whyNotNow(post("bulb").state, room)).toBeNull();
  });

  it("is what the newsroom decides afterwards, for every post", async () => {
    const all = sampleNewsroom().snapshot().posts;
    const changes = [
      () => Promise.resolve(),
      (desk: ReturnType<typeof atDesk>) =>
        value(desk.actions.setChannelEnabled("x", false)),
      (desk: ReturnType<typeof atDesk>) =>
        value(desk.actions.disconnectChannel("mastodon")),
      (desk: ReturnType<typeof atDesk>) =>
        value(
          desk.actions.setReviewRules({
            requiredApprovals: 2,
            allowSelfApproval: false,
          }),
        ),
      (desk: ReturnType<typeof atDesk>) =>
        value(desk.actions.removeChannel("discord")),
    ];
    let [yes, no] = [0, 0];
    for (const change of changes) {
      for (const { id } of all) {
        const newsroom = sampleNewsroom();
        const desk = atDesk(newsroom);
        await change(desk);
        const { state } = desk.post(id);
        // What is on its way, or put away, has no button for it.
        if (/PUBLISH|ARCHIVED/.test(state.status)) continue;
        const why = whyNotNow(state, roomOf(newsroom.snapshot()));
        const answer = await done(atDesk(newsroom).actions.publishNow(id));
        expect(answer.ok ? null : answer.error.message, id).toBe(why);
        if (answer.ok) yes++;
        else no++;
      }
    }
    expect(Math.min(yes, no)).toBeGreaterThan(3);
  });
});
