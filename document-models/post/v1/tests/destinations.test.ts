import { describe, expect, it } from "vitest";
import {
  DestinationNotFound,
  DuplicateDestination,
  InvalidDelay,
  MainPlaceNeeded,
  MediaNotFound,
  TwoMainPlaces,
} from "../errors.js";
import {
  actions,
  ada,
  addPhoto,
  applyTo,
  AT,
  blog,
  bo,
  edit,
  expectRejected,
  goTo,
  setUp,
  setUpInput,
  stateOf,
  teaser,
  utils,
} from "./helpers.js";

type Change = Omit<Parameters<typeof actions.editDestination>[0], "by" | "at">;
const editX = (change: Omit<Change, "channelId">) =>
  actions.editDestination({ channelId: "x", ...change, by: bo, at: AT });
const remove = (channelId: string) =>
  actions.removeDestination({ channelId, by: bo, at: AT });

/** The blog, and a teaser on X. Revision 1. */
const both = setUp(goTo(blog, teaser));
const xOf = (document: typeof both) =>
  stateOf(document).destinations.find((d) => d.channelId === "x");

describe("Post v1 destinations", () => {
  it("sets where the post goes, as one change", () => {
    expect(stateOf(both).destinations).toStrictEqual([
      { ...blog, text: null, mediaId: null, withoutMedia: false },
      { ...teaser, mediaId: null, withoutMedia: false },
    ]);
    expect(stateOf(both).contentRevision).toBe(1);
  });

  it("raises the revision for a new destination, role, text or media", () => {
    const withPhoto = applyTo(both, addPhoto);
    for (const next of [
      [blog, teaser, { ...teaser, channelId: "bluesky" }],
      [blog, { ...teaser, role: "COPY" }] as const,
      [blog, { ...teaser, text: "New: {link}" }],
      [blog, { ...teaser, text: null }],
      [blog, { ...teaser, mediaId: "m1" }],
    ]) {
      const { contentRevision, contributors } = stateOf(
        applyTo(
          withPhoto,
          actions.setDestinations({ destinations: [...next], by: bo, at: AT }),
        ),
      );
      expect(contentRevision).toBe(3);
      expect(contributors.map(({ id }) => id)).toStrictEqual(["ada", "bo"]);
    }
  });

  it("raises nothing for a removal, a delay, a new order or no change", () => {
    for (const next of [
      [blog],
      [],
      [blog, { ...teaser, delayMinutes: 60 }],
      [teaser, blog],
      [blog, teaser],
    ]) {
      const state = stateOf(applyTo(both, goTo(...next)));
      expect(state.contentRevision).toBe(1);
      expect(state.destinations).toMatchObject(next);
      expect(state.destinations).toHaveLength(next.length);
    }
  });

  it("keeps a destination's own text and media when they are left out", () => {
    const chosen = applyTo(both, addPhoto, editX({ mediaId: "m1" }));
    const state = stateOf(
      applyTo(
        chosen,
        goTo(blog, { channelId: "x", role: "TEASER", delayMinutes: 5 }),
      ),
    );
    expect(state.destinations[1]).toStrictEqual({
      ...teaser,
      mediaId: "m1",
      withoutMedia: false,
      delayMinutes: 5,
    });
    expect(state.contentRevision).toBe(3);
  });

  it("changes one destination", () => {
    const withPhoto = applyTo(both, addPhoto);
    const changed = applyTo(
      withPhoto,
      editX({ text: "Look: {link}", mediaId: "m1" }),
    );
    expect(xOf(changed)).toMatchObject({ text: "Look: {link}", mediaId: "m1" });
    expect(stateOf(changed).contentRevision).toBe(3);
    // Null goes back to the post's own body and cover.
    const cleared = applyTo(changed, editX({ text: null, mediaId: null }));
    expect(xOf(cleared)).toMatchObject({ text: null, mediaId: null });
    expect(stateOf(cleared).contentRevision).toBe(4);
  });

  it("raises nothing when only the delay changes, or nothing", () => {
    const delayed = applyTo(both, editX({ delayMinutes: 90 }));
    expect(xOf(delayed)?.delayMinutes).toBe(90);
    expect(stateOf(delayed).contentRevision).toBe(1);
    expect(
      stateOf(applyTo(both, editX({ text: teaser.text, delayMinutes: 30 }))),
    ).toStrictEqual(stateOf(both));
    expect(stateOf(applyTo(both, editX({})))).toStrictEqual(stateOf(both));
  });

  it("stores a blank text as no own text", () => {
    expect(xOf(applyTo(both, editX({ text: " " })))?.text).toBeNull();
  });

  it("removes a destination and leaves the revision", () => {
    const state = stateOf(applyTo(both, remove("x")));
    expect(state.destinations.map((d) => d.channelId)).toStrictEqual(["blog"]);
    expect(state.contentRevision).toBe(1);
    expect(state.contributors.map(({ id }) => id)).toStrictEqual(["ada"]);
  });

  it("keeps the main place while others point to it", () => {
    expectRejected(both, remove("blog"), MainPlaceNeeded);
    expectRejected(both, goTo(teaser), MainPlaceNeeded);
    const copy = { ...teaser, role: "COPY" } as const;
    expectRejected(
      applyTo(both, goTo(blog, copy)),
      remove("blog"),
      MainPlaceNeeded,
    );
    expectRejected(setUp(), goTo(copy), MainPlaceNeeded);
    expect(
      stateOf(applyTo(both, remove("x"), remove("blog"))).destinations,
    ).toStrictEqual([]);
  });

  it("needs no main place for posts that stand on their own", () => {
    const post = { ...teaser, role: "POST", text: "Hello" } as const;
    const other = { ...post, channelId: "bluesky" };
    expect(stateOf(setUp(goTo(post, other))).destinations).toHaveLength(2);
    const beside = setUp(goTo(blog, post));
    expect(stateOf(applyTo(beside, remove("blog"))).destinations).toMatchObject(
      [post],
    );
    // It is no main place either.
    expectRejected(
      beside,
      goTo(post, { ...teaser, channelId: "bluesky" }),
      MainPlaceNeeded,
    );
  });

  it("refuses two main places, a channel twice and a delay out of range", () => {
    expectRejected(
      setUp(),
      goTo(blog, { ...teaser, role: "MAIN" }),
      TwoMainPlaces,
    );
    expectRejected(both, goTo(blog, teaser, teaser), DuplicateDestination);
    for (const delayMinutes of [-1, 1.5, 10081]) {
      expectRejected(
        both,
        goTo(blog, { ...teaser, delayMinutes }),
        InvalidDelay,
      );
      expectRejected(both, editX({ text: "New", delayMinutes }), InvalidDelay);
    }
    expect(xOf(applyTo(both, editX({ delayMinutes: 10080 })))).toMatchObject({
      delayMinutes: 10080,
    });
  });

  it("refuses a channel or media the post doesn't have", () => {
    expectRejected(setUp(), editX({ text: "New" }), DestinationNotFound);
    expectRejected(both, remove("no"), DestinationNotFound);
    expectRejected(
      both,
      goTo(blog, { ...teaser, mediaId: "no" }),
      MediaNotFound,
    );
    expectRejected(both, editX({ text: "New", mediaId: "no" }), MediaNotFound);
  });

  it("clears removed media from the destinations, as one change", () => {
    const state = stateOf(
      applyTo(
        both,
        addPhoto,
        editX({ mediaId: "m1" }),
        actions.removeMedia({ id: "m1", by: ada, at: AT }),
      ),
    );
    expect(state.destinations[1]?.mediaId).toBeNull();
    expect(state.contentRevision).toBe(4);
  });

  it("turns an idea into a draft when a destination's text is first filled", () => {
    const idea = applyTo(
      utils.createDocument(),
      actions.setUp({ ...setUpInput, status: "IDEA" }),
      goTo(blog, { ...teaser, text: null }),
      edit({ title: "Hi" }),
    );
    expect(stateOf(idea).status).toBe("IDEA");
    expect(stateOf(applyTo(idea, editX({ text: "New" }))).status).toBe("DRAFT");
    expect(stateOf(applyTo(idea, goTo(blog, teaser))).status).toBe("DRAFT");
  });
});
