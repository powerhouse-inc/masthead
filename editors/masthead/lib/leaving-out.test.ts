import { describe, expect, it } from "vitest";
import { roomFor } from "../dev/testing.js";
import { leaveOutSays, leftOutSays } from "./leaving-out.js";
import type { Delivery, PostDoc } from "./newsroom.js";

const { room, post } = roomFor("noor");
const glue = post("glue");
/** Only the blog and Bluesky, in these states. */
const as = (
  blog: Delivery["status"],
  bluesky: Delivery["status"],
): PostDoc => ({
  ...glue,
  state: {
    ...glue.state,
    deliveries: glue.state.deliveries.flatMap((one) =>
      one.channelId === "x"
        ? []
        : [{ ...one, status: one.channelId === "blog" ? blog : bluesky }],
    ),
  },
});
const before = (doc: PostDoc, id: string, followers: string[] = []) =>
  leaveOutSays(doc, id, followers, room).join(" ");

describe("leaving a place out", () => {
  it("says of a place on its way that nothing goes there", () => {
    expect(before(as("SENT", "QUEUED"), "bluesky")).toBe(
      "Nothing goes to Bluesky then.",
    );
  });

  it("never says that it isn't out where nobody knows", () => {
    for (const status of ["UNCLEAR", "SENDING"] as const) {
      const says = before(as("SENT", status), "bluesky");
      expect(says).toMatch(/^It may be out on Bluesky all the same/);
      expect(says).toMatch(/Masthead asks before it sends anything to Bluesky/);
    }
    expect(before(as("SENDING", "WAITING"), "blog", ["bluesky"])).toBe(
      "The article is taken off the blog then, and its link leads nowhere. Bluesky waits for its link, so it is left out, too. No other place is left, so the post is a draft again afterwards.",
    );
  });

  it("asks nothing for what has certainly failed", () => {
    expect(before(as("SENT", "FAILED"), "bluesky")).toBe("");
  });

  it("says afterwards what the post is by then", () => {
    const says = (doc: PostDoc) => leftOutSays(doc, "bluesky", [], room);
    const title = "“Three glues, one broken mug”";
    expect(says(as("SENT", "SKIPPED"))).toBe(`Left Bluesky out of ${title}.`);
    expect(says(as("SENT", "SENT"))).toBe(
      `${title} is out on Bluesky already, so it counts as that.`,
    );
    const draft = as("SKIPPED", "SKIPPED");
    draft.state = { ...draft.state, status: "DRAFT", deliveries: [] };
    expect(says(draft)).toBe(
      `Left Bluesky out of ${title}. It is a draft again.`,
    );
  });
});
