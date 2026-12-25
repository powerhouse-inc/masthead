import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { destinationFingerprint, fingerprint } from "../../fingerprint.js";
import {
  actions,
  ada,
  addPhoto,
  applyTo,
  AT,
  blog,
  bo,
  edit,
  goTo,
  photo,
  requestChanges,
  review,
  schedule,
  setUp,
  stateOf,
  submit,
  teaser,
} from "./helpers.js";

const editX = (change: { text?: string | null; mediaId?: string | null }) =>
  actions.editDestination({ channelId: "x", ...change, by: bo, at: AT });
const cover = (mediaId: string | null) =>
  actions.setCover({ mediaId, by: bo, at: AT });
const secondPhoto = actions.addMedia({
  ...photo,
  id: "m2",
  ref: "attachment://v1:def",
  by: ada,
  at: AT,
});

/** The blog with the cover and the body, X with a text and media of its own. */
const post = setUp(
  addPhoto,
  secondPhoto,
  cover("m1"),
  goTo(blog, { ...teaser, mediaId: "m2" }),
  edit({ body: "Text", excerpt: "Short", slug: "hello", tags: ["a", "b"] }),
);
const hashOf = (document: typeof post) => fingerprint(stateOf(document));
const xHashOf = (document: typeof post) =>
  destinationFingerprint(stateOf(document), "x");
const HASH = hashOf(post);
const X_HASH = xHashOf(post);

/** The same post, with one property of an image changed. */
const withMedia = (id: string, change: object) => {
  const state = structuredClone(stateOf(post));
  Object.assign(
    state.media.find((media) => media.id === id)!,
    change,
  );
  return state;
};

describe("fingerprint", () => {
  it("is the SHA-256 of the post's parts, and of what one place gets", () => {
    const sha256 = (...parts: unknown[]) =>
      createHash("sha256").update(JSON.stringify(parts)).digest("hex");
    const own = ["Hello", "hello", "Short", "Text", ["a", "b"]];
    const m1 = [
      photo.ref,
      "IMAGE",
      "image/jpeg",
      250_000,
      "A press",
      1200,
      800,
      null,
      true,
    ];
    const m2 = ["attachment://v1:def", ...m1.slice(1)];
    const x = ["x", "TEASER", "Read this: {link}"];
    const media = [
      ["m1", ...m1],
      ["m2", ...m2],
    ];
    const places = [
      ["blog", "MAIN", null, null],
      [...x, "m2"],
    ];
    expect(HASH).toBe(sha256(...own, "m1", media, places));
    expect(X_HASH).toBe(sha256(...own, m1, [...x, m2]));
  });

  it("stays the same for ever, or signed approvals would stop counting", () => {
    expect(HASH).toBe(
      "59a4e10f37f5c1ed030f8138ee532e850ef1555687b61f4d1f8ebbae9a758c51",
    );
    expect(X_HASH).toBe(
      "956f55ce170b7b60e8f20ea569a6b437e5197c99153ad05cd5a76bfb3072f769",
    );
  });

  it.each([
    ["the title", edit({ title: "Hi" })],
    ["the slug", edit({ slug: "hi" })],
    ["no slug", edit({ slug: null })],
    ["the excerpt", edit({ excerpt: "Shorter" })],
    ["the body", edit({ body: "New" })],
    ["a tag", edit({ tags: ["a", "c"] })],
    ["fewer tags", edit({ tags: ["a"] })],
    // Places that take only a few tags use the first ones.
    ["the order of the tags", edit({ tags: ["b", "a"] })],
    ["the cover", cover("m2")],
    ["no cover", cover(null)],
    ["the cover's alt text", altOf("m1")],
  ])("changes with %s, also for one destination", (_, change) => {
    const changed = applyTo(post, change);
    expect(hashOf(changed)).not.toBe(HASH);
    expect(xHashOf(changed)).not.toBe(X_HASH);
  });

  it.each([
    ["its text", editX({ text: "New: {link}" })],
    ["its media", editX({ mediaId: null })],
    ["its media's alt text", altOf("m2")],
    ["its role", goTo(blog, { ...teaser, role: "COPY" })],
  ])("changes with %s, for the post and the destination", (_, change) => {
    const changed = applyTo(post, change);
    expect(hashOf(changed)).not.toBe(HASH);
    expect(xHashOf(changed)).not.toBe(X_HASH);
  });

  it("changes with everything that is known of an image that is used", () => {
    for (const change of [
      { ref: "attachment://v1:other" },
      { kind: "VIDEO" },
      { mimeType: "image/png" },
      { bytes: 1 },
      { alt: "Other" },
      { width: 1 },
      { height: null },
      { seconds: 1.5 },
      { aiGenerated: false },
    ]) {
      expect(fingerprint(withMedia("m1", change))).not.toBe(HASH);
      expect(fingerprint(withMedia("m2", change))).not.toBe(HASH);
      expect(destinationFingerprint(withMedia("m2", change), "x")).not.toBe(
        X_HASH,
      );
    }
  });

  it("changes when a place comes or goes, or gets another text", () => {
    const bluesky = { ...teaser, channelId: "bluesky" };
    const more = applyTo(post, goTo(blog, teaser, bluesky));
    const less = applyTo(
      post,
      actions.removeDestination({ channelId: "x", by: ada, at: AT }),
    );
    const other = applyTo(
      post,
      actions.editDestination({
        channelId: "blog",
        text: "Full",
        by: ada,
        at: AT,
      }),
    );
    for (const changed of [more, less, other]) {
      expect(hashOf(changed)).not.toBe(HASH);
    }
    // X gets what it got before.
    for (const changed of [more, other]) {
      expect(xHashOf(changed)).toBe(X_HASH);
    }
  });

  it("changes with an image that nothing uses yet, but not for a place", () => {
    const more = applyTo(
      post,
      actions.addMedia({ ...photo, id: "m3", by: bo, at: AT }),
    );
    expect(hashOf(more)).not.toBe(HASH);
    expect(xHashOf(more)).toBe(X_HASH);
    expect(hashOf(applyTo(more, altOf("m3")))).not.toBe(hashOf(more));
  });

  it("stays the same for whatever doesn't go out", () => {
    const inReview = applyTo(post, submit());
    for (const same of [
      applyTo(
        post,
        actions.editBrief({ brief: "New", by: bo, at: AT }),
        actions.addComment({ id: "c1", text: "Nice", by: bo, at: AT }),
        schedule(),
        edit({ aiAssisted: true }),
      ),
      applyTo(inReview, review(bo)),
      applyTo(inReview, requestChanges(bo)),
      // The order of the places, and when a teaser goes, are no words.
      applyTo(post, goTo({ ...teaser, delayMinutes: 90 }, blog)),
    ]) {
      expect(hashOf(same)).toBe(HASH);
      expect(xHashOf(same)).toBe(X_HASH);
    }
  });

  // The next change of the body or the cover would tell them apart.
  it("changes when a place names the body or the cover as its own", () => {
    const shared = applyTo(post, editX({ text: null, mediaId: null }));
    for (const own of [{ text: "Text" }, { mediaId: "m1" }]) {
      const changed = applyTo(shared, editX(own));
      expect(hashOf(changed)).not.toBe(hashOf(shared));
      // X gets the same for now.
      expect(xHashOf(changed)).toBe(xHashOf(shared));
    }
  });

  it("changes when a place goes without media, also without a cover", () => {
    const shared = applyTo(post, editX({ mediaId: null }), cover(null));
    const without = applyTo(
      shared,
      actions.editDestination({
        channelId: "x",
        withoutMedia: true,
        by: bo,
        at: AT,
      }),
    );
    expect(hashOf(without)).not.toBe(hashOf(shared));
    // X gets the same for now.
    expect(xHashOf(without)).toBe(xHashOf(shared));
  });

  // Signed actions name an image by its id.
  it("changes when two images swap their ids, whoever uses them", () => {
    const state = structuredClone(stateOf(post));
    const [m1, m2] = state.media;
    state.media = [
      { ...m1, id: "m2" },
      { ...m2, id: "m1" },
    ];
    expect(fingerprint(state)).not.toBe(HASH);
    // Also if the places are changed along, so that the same goes out.
    state.coverId = "m2";
    state.destinations[1].mediaId = "m1";
    expect(fingerprint(state)).not.toBe(HASH);
    expect(destinationFingerprint(state, "x")).toBe(X_HASH);
  });

  it("tells texts apart that only look alike", () => {
    const hashes = [
      edit({ title: "ab", excerpt: "c" }),
      edit({ title: "a", excerpt: "bc" }),
      edit({ tags: ["a,b"] }),
      edit({ tags: ['a","b'] }),
      edit({ title: "\u00e9" }),
      edit({ title: "e\u0301" }),
      // Halves of an emoji, which UTF-8 can't write.
      edit({ title: "\ud83d" }),
      edit({ title: "\ud83e" }),
      edit({ title: "\ufffd" }),
    ].map((change) => hashOf(applyTo(post, change)));
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it("knows only the places the post goes to", () => {
    expect(() => destinationFingerprint(stateOf(post), "no")).toThrow(
      "The post doesn't go to no.",
    );
  });
});

function altOf(id: string) {
  return actions.updateMedia({ id, alt: "New", by: bo, at: AT });
}
