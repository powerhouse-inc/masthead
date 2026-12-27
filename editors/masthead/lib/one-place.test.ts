import { describe, expect, it } from "vitest";
import { sampleNewsroom } from "../dev/sample.js";
import { onePlaceOf } from "./one-place.js";
import { versionOf } from "./approved.js";
import type { Destination, PostDoc, PostState } from "./newsroom.js";
import { roomOf } from "./room.js";

const ready = sampleNewsroom().snapshot();
const room = roomOf(ready);
const sample = ready.posts.find(({ id }) => id === "sewing")!;
const [first] = sample.state.media;
const [mill, press]: PostState["media"] = [
  { ...first, id: "mill", ref: "attachment://v1:mill", alt: "A mill" },
  { ...first, id: "press", ref: "attachment://v1:press", alt: " " },
];
const FAR = "https://far.example/a.png";

const place = (more: Partial<Destination>): Destination => ({
  ...sample.state.destinations[0],
  ...{ channelId: "x", role: "TEASER", delayMinutes: 0 },
  ...{ text: "Look", mediaId: null, withoutMedia: false },
  ...more,
});

/** One place of a post that is on its way, as it was approved and as it is. */
function changed(was: Partial<Destination>, now: Partial<Destination>) {
  const before = {
    ...sample.state,
    ...{ body: "", media: [mill, { ...press, aiGenerated: true }] },
    ...{ coverId: null, publishingStartedAt: sample.state.createdAt },
  };
  const at = (change: Partial<Destination>) => ({
    ...before,
    destinations: [place(change)],
  });
  const post: PostDoc = {
    ...{ ...sample, state: at(now), approved: versionOf(at(was)) },
    outside: [{ url: FAR, state: "COPIED", why: null }],
  };
  return onePlaceOf(post, now.channelId ?? "x", room);
}

describe("what one changed place gets beside its text", () => {
  it("is another file, although that was approved for the post", () => {
    expect(changed({ mediaId: "mill" }, { mediaId: "press" })).toMatchObject({
      file: { id: "press" },
      news: "Another image now: without a description, made with AI",
    });
    expect(changed({}, { mediaId: "mill" }).news).toBe(
      "With an image now: “A mill”",
    );
    const without = changed({ mediaId: "mill" }, { withoutMedia: true });
    expect(without).toMatchObject({
      file: null,
      news: "Without an image now",
    });
  });

  it("is no news as long as the file is the same", () => {
    const same = changed({ mediaId: "mill" }, { mediaId: "mill", text: "Hey" });
    expect(same).toMatchObject({ file: { id: "mill" }, news: null });
    expect(changed({}, { text: "Hey" })).toMatchObject({
      file: null,
      news: null,
    });
  });

  it("is Masthead’s copy of an image that its text shows, and of no other", () => {
    const text = `Look\n\n![A lamp](${FAR})`;
    const blog = { channelId: "blog", role: "MAIN" as const };
    expect(changed(blog, { ...blog, text }).outside).toHaveLength(1);
    expect(changed(blog, { ...blog, text: "Look" }).outside).toEqual([]);
    // A short text shows no images of its own.
    expect(changed({}, { text }).outside).toEqual([]);
  });
});
