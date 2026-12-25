import { describe, expect, it } from "vitest";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { sampleNewsroom } from "../dev/sample.js";
import { coverageOf, hasNews, seesNews } from "./coverage.js";
import { asDoc } from "./memory-posts.js";
import type { PostDoc, PostState } from "./newsroom.js";
import { roomOf } from "./room.js";

const ready = sampleNewsroom().snapshot();
const room = roomOf(ready);
const sample = (id: string) => ready.posts.find((one) => one.id === id)!;
const AT = "2027-01-11T09:00:00.000Z";

const media = (id: string, alt: string): PostState["media"][number] => ({
  id,
  ref: `attachment://v1:${id}`,
  kind: "IMAGE",
  alt,
  mimeType: "image/png",
  bytes: 1000,
  width: 1200,
  height: 900,
  seconds: null,
  aiGenerated: false,
});

const approved = asDoc(
  buildPost(
    {
      id: "p",
      title: "A post",
      slug: "a-post",
      author: "mika",
      at: AT,
      body: "Some words.",
      excerpt: "In short.",
      tags: ["one", "two"],
      image: "A press",
      destinations: [
        goesTo.main("blog"),
        goesTo.teaser("x", 30, "Read {link}"),
        goesTo.teaser("mastodon", 30),
      ],
    },
    steps.submitted("mika", AT),
    steps.approved("noor", AT, room.rules),
  ),
);
/** The approved post after a change. Only its text matters here. */
const after = (change: Partial<PostState>): PostDoc => ({
  ...approved,
  state: { ...approved.state, status: "IN_REVIEW", ...change },
});
const places = approved.state.destinations;
const cover = approved.state.media[0];
const withPlace = (index: number, change: Partial<(typeof places)[number]>) =>
  places.map((place, at) => (at === index ? { ...place, ...change } : place));

/** One change for each part of what an approval covers. */
const CHANGES: Record<string, Partial<PostState>> = {
  title: { title: "Another post" },
  address: { slug: "another-post" },
  "no address": { slug: null },
  summary: { excerpt: "In very short." },
  "no summary": { excerpt: "" },
  body: { body: "Some other words." },
  "a line break": { body: "Some\n\nwords." },
  tags: { tags: ["one", "three"] },
  "no tags": { tags: [] },
  "a new place": {
    destinations: [...places, { ...places[1], channelId: "discord" }],
  },
  "a place less": { destinations: places.slice(0, 2) },
  "a place that is gone": {
    destinations: [...places, { ...places[1], channelId: "gone" }],
  },
  "another role": { destinations: withPlace(1, { role: "COPY" }) },
  "a teaser's text": { destinations: withPlace(1, { text: "Look {link}" }) },
  "a text of its own": { destinations: withPlace(2, { text: "Hey {link}" }) },
  "an image of its own": { destinations: withPlace(1, { mediaId: cover.id }) },
  "a place without an image": {
    destinations: withPlace(1, { withoutMedia: true }),
  },
  "no cover": { coverId: null },
  "another cover": {
    media: [cover, media("new", "A mill")],
    coverId: "new",
  },
  "the same words for another file": {
    media: [media("new", cover.alt)],
    coverId: "new",
  },
  "an unused image": { media: [cover, media("new", "A mill")] },
  "another description": { media: [{ ...cover, alt: "An old press" }] },
  "no image": { media: [], coverId: null },
};

describe("what an approval covers", () => {
  it("has no news while nothing has changed", () => {
    expect(hasNews(coverageOf(after({}), room))).toBe(false);
    const later = withPlace(1, { delayMinutes: 60 });
    expect(hasNews(coverageOf(after({ destinations: later }), room))).toBe(
      false,
    );
  });

  it.each(Object.entries(CHANGES))("shows %s", (_, change) => {
    const post = after(change);
    expect(fingerprint(post.state)).not.toBe(fingerprint(approved.state));
    expect(hasNews(coverageOf(post, room))).toBe(true);
  });

  it("names what is gone", () => {
    const { gone } = coverageOf(
      after({ destinations: places.slice(0, 2), media: [], coverId: null }),
      room,
    );
    expect(gone).toEqual(["Mastodon", "the image “A press”"]);
  });

  it("says what each image is for", () => {
    const detailOf = (change: Partial<PostState>) =>
      coverageOf(after(change), room).details.find(
        ({ name }) => name === "Image",
      );
    expect(detailOf({})).toMatchObject({
      text: "A press (cover)",
      approved: "A press (cover)",
    });
    expect(
      detailOf({ destinations: withPlace(1, { mediaId: cover.id }) })?.text,
    ).toBe("A press (cover, for X)");
    expect(detailOf({ coverId: null })?.text).toBe("A press (not used)");
  });
});

describe("the post's own text", () => {
  /** Every place has a text of its own. */
  const OWN = [
    { ...places[0], text: "For the blog" },
    { ...places[1], text: "For X {link}" },
    { ...places[2], text: "For Mastodon {link}" },
  ];
  const own = asDoc(
    buildPost(
      {
        id: "own",
        title: "A post",
        slug: "a-post",
        author: "mika",
        at: AT,
        body: "Some words.",
        destinations: OWN,
      },
      steps.submitted("mika", AT),
      steps.approved("noor", AT, room.rules),
    ),
  );
  const changed = (change: Partial<PostState>): PostDoc => ({
    ...own,
    state: { ...own.state, status: "IN_REVIEW", ...change },
  });
  const bodyOf = (post: PostDoc) => coverageOf(post, room).body;

  it("is shown by itself if no place gets it", () => {
    expect(bodyOf(own)).toEqual({
      text: "Some words.",
      approved: "Some words.",
    });
    const other = changed({ body: "Some other words." });
    expect(bodyOf(other)?.text).toBe("Some other words.");
    expect(hasNews(coverageOf(other, room))).toBe(true);
    expect(seesNews(coverageOf(other, room))).toBe(true);
  });

  it("isn't shown twice", () => {
    expect(bodyOf(approved)).toBeNull();
    expect(bodyOf(after({ body: "Some other words." }))).toBeNull();
    expect(bodyOf(changed({ body: "" }))?.approved).toBe("Some words.");
    const never = asDoc(
      buildPost({ id: "p", title: "T", author: "mika", at: AT }),
    );
    expect(bodyOf(never)).toBeNull();
  });

  it("is shown if a place shows it without what has changed in it", () => {
    const post = asDoc(
      buildPost(
        {
          id: "social",
          title: "",
          author: "mika",
          at: AT,
          body: "Read *it* now.",
          destinations: [goesTo.alone("x")],
        },
        steps.submitted("mika", AT),
        steps.approved("noor", AT, room.rules),
        steps.edited("mika", AT, { body: "Read **it** now." }),
      ),
    );
    const { places: shown, body } = coverageOf(post, room);
    expect(shown[0].text).toBe(shown[0].approved);
    expect(body?.text).toContain("**it**");
    expect(bodyOf({ ...post, approved: null })).toBeNull();
  });
});

describe("news that nobody can see", () => {
  const news = (body: string) => {
    const coverage = coverageOf(after({ body }), room);
    return [hasNews(coverage), seesNews(coverage)];
  };

  it("is told apart from none", () => {
    expect(news("Some words.")).toEqual([false, false]);
    expect(news("Some  words.")).toEqual([true, false]);
    expect(news("Some words. ")).toEqual([true, false]);
    expect(news("Some\nwords.")).toEqual([true, true]);
    expect(news("Some.")).toEqual([true, true]);
  });
});

describe("the texts of a post", () => {
  it("are those that go out, the main place first", () => {
    const { places } = coverageOf(sample("kettle"), room);
    expect(places.map(({ name, isLong }) => [name, isLong])).toEqual([
      ["Blog", true],
      ["X", false],
      ["Mastodon", false],
      ["Discord", false],
    ]);
    expect(places[0].text).toContain("We asked six makers why.");
    expect(places[0].approved).toContain("We asked four makers why.");
    expect(places[1].approved).toBe(places[1].text);
  });

  it("are made from the title where a teaser has none of its own", () => {
    const { places } = coverageOf(sample("radio"), room);
    expect(places[1].text).toBe("The radio shop with no internet\n\n{link}");
  });

  it("are shown, too, for a place whose channel is gone", () => {
    const { places } = coverageOf(after(CHANGES["a place that is gone"]), room);
    expect(places.at(-1)).toMatchObject({
      name: "a place that is gone",
      text: "Read {link}",
      approved: null,
    });
  });

  it("have nothing approved once the approval doesn't count any more", () => {
    const stricter = {
      ...room,
      rules: { ...room.rules, requiredApprovals: 2 },
    };
    const { places, version } = coverageOf(sample("kettle"), stricter);
    expect(version).toBeNull();
    expect(places.every((place) => place.approved === null)).toBe(true);
  });
});
