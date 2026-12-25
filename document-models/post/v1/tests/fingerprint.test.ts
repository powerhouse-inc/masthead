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
  it("is the SHA-256 of what gets published", () => {
    const m1 = [photo.ref, "IMAGE", "A press", 1200, 800, null, true];
    const m2 = ["attachment://v1:def", ...m1.slice(1)];
    const shared = ["Hello", "hello", "Short", "Text", ["a", "b"], m1];
    const x = ["x", "TEASER", "Read this: {link}", m2];
    const sha256 = (parts: unknown[]) =>
      createHash("sha256").update(JSON.stringify(parts)).digest("hex");
    const places = [["blog", "MAIN", "Text", m1], x];
    expect(HASH).toBe(sha256([...shared, [m1, m2], places]));
    expect(X_HASH).toBe(sha256([...shared, x]));
  });

  it("stays the same for ever, or signed approvals would stop counting", () => {
    expect(HASH).toBe(
      "da08626033d3adee144401615ae4c3ffe1c03f766aff7345faf131c97d67efa3",
    );
    expect(X_HASH).toBe(
      "f705777269514d78157d37571ec09e1fd79c19f6311a9920a4986516b850c677",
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

  it("stays the same when a place names the body or the cover as its own", () => {
    const shared = applyTo(post, editX({ text: null, mediaId: null }));
    const own = applyTo(shared, editX({ text: "Text", mediaId: "m1" }));
    expect(hashOf(own)).toBe(hashOf(shared));
    expect(xHashOf(own)).toBe(xHashOf(shared));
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
