import { describe, expect, it } from "vitest";
import { Post } from "../../../document-models/post/index.js";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { roomFor } from "../dev/testing.js";
import { asDoc, type PostStep } from "./memory-posts.js";
import type { PostDoc, PostState } from "./newsroom.js";
import { newSays, readSays, whatIsNew, type NewPart } from "./what-is-new.js";

const { room, post } = roomFor("dario");
const { actions } = Post;
const AT = "2027-01-11T09:00:00.000Z";

const signedOff = (...changes: PostStep[]): PostDoc =>
  asDoc(
    buildPost(
      {
        id: "p",
        title: "A post",
        slug: "a-post",
        author: "mika",
        at: AT,
        body: "Some words.\n\nAnd a second line of them.",
        excerpt: "In short.",
        tags: ["one", "two"],
        image: "A press",
        destinations: [
          goesTo.main("blog"),
          goesTo.teaser("x", 30, "Read {link}"),
          goesTo.teaser("mastodon", 30, "Look here: {link}"),
          goesTo.teaser("discord", 120),
        ],
      },
      ...changes,
      steps.submitted("mika", AT),
      steps.approved("noor", AT, room.rules),
    ),
  );
const approved = signedOff();
const after = (change: Partial<PostState>): PostDoc => ({
  ...approved,
  state: { ...approved.state, status: "IN_REVIEW", ...change },
});
const places = approved.state.destinations;
const cover = approved.state.media[0];
const withPlace = (id: string, change: Partial<(typeof places)[number]>) =>
  places.map((one) => (one.channelId === id ? { ...one, ...change } : one));

const newIn = (change: Partial<PostState>) => whatIsNew(after(change), room);
const briefly = (change: Partial<PostState>) =>
  newIn(change).parts.map(({ key, channelId, newWords, what }) =>
    [key, channelId, what ?? newWords].join(" "),
  );

describe("what is new since the last approval", () => {
  it("is nothing where nothing has changed", () => {
    expect(newIn({})).toMatchObject({ parts: [], gone: [], onlySpace: false });
    expect(newSays(newIn({}))).toBe("Nothing is new since it was approved.");
  });

  it("names the place whose text has changed, and what was taken out", () => {
    const found = newIn({
      destinations: withPlace("mastodon", {
        text: "Look here, all five of you: {link}",
      }).filter(({ channelId }) => channelId !== "x"),
    });
    expect(found.parts).toHaveLength(1);
    expect(found.parts[0]).toMatchObject({
      key: "text:mastodon",
      channelId: "mastodon",
      name: "Mastodon",
      newWords: 5,
      gone: ["here:"],
    });
    expect([...found.places]).toEqual(["mastodon"]);
    expect(newSays(found)).toBe(
      "New: Mastodon, 5 new words, 1 taken out. X was taken out.",
    );
    expect(readSays(found.parts[0])).toBe(
      "Read Mastodon, 5 new words, 1 taken out",
    );
  });

  it("says beside the new words that others are gone, however few are new", () => {
    const found = newIn({ body: "Really.\n\nSome words." });
    expect(found.parts[0]).toMatchObject({
      newWords: 1,
      gone: ["And a second line of them."],
    });
    expect(newSays(found)).toBe("New: the text, 1 new word, 6 taken out.");
    expect(readSays(found.parts[0])).toBe(
      "Read the text, 1 new word, 6 taken out",
    );
    // Some of it has been read.
    const left = { newWords: 0, goneWords: 6 };
    expect(readSays(found.parts[0], left)).toBe(
      "Look at the text, 6 words taken out",
    );
  });

  it("says of a file what became of it, and of its description", () => {
    const media = [
      { ...cover, alt: "An old mill" },
      { ...cover, id: "new", alt: "A mill" },
    ];
    const now = newIn({ media, coverId: "new" });
    expect(newSays(now)).toBe(
      "New: the image “A mill”, new; the image “An old mill”’s description, 3 new words, 2 taken out.",
    );
  });

  it("names a new image at every place that gets it", () => {
    const media = [cover, { ...cover, id: "new", alt: "A mill" }];
    const destinations = places.map((one) =>
      one.channelId === "x" || one.channelId === "mastodon"
        ? { ...one, mediaId: "new" }
        : one,
    );
    expect(briefly({ media, destinations })).toEqual([
      "file:new x new",
      "place:mastodon mastodon another image now",
    ]);
  });

  it("names only the first ones where there is little room", () => {
    const found = newIn({
      title: "Another post",
      excerpt: "In very short.",
      tags: ["one", "three"],
      destinations: places.slice(0, 1),
    });
    expect(newSays(found, 2)).toBe(
      "New: the title, 1 new word, 1 taken out; the summary, 1 word; and 1 more. X, Mastodon and Discord were taken out.",
    );
  });

  it("says where each part of the post can be read", () => {
    expect(briefly({ title: "Another post" })).toEqual([
      "title  1",
      // Its teaser is made from the title.
      "made:discord discord 1",
    ]);
    expect(briefly({ body: "Some words.\n\nAnd a third line." })).toEqual([
      "body blog 2",
    ]);
    expect(briefly({ excerpt: "In very short." })).toEqual(["excerpt blog 1"]);
    expect(briefly({ slug: "other" })).toEqual(["slug blog 1"]);
    expect(briefly({ tags: ["one", "three"] })).toEqual(["tags blog 1"]);
    const media = [{ ...cover, alt: "An old press" }];
    expect(briefly({ media })).toEqual(["file:p-cover blog 2"]);
  });

  it("says what isn't about words: a new place, a role, an image", () => {
    const discord = { ...places[1], channelId: "bluesky", text: "Hey {link}" };
    expect(briefly({ destinations: [...places, discord] })).toEqual([
      "place:bluesky bluesky a new place",
      "text:bluesky bluesky 2",
    ]);
    expect(briefly({ destinations: withPlace("x", { role: "POST" }) })).toEqual(
      ["place:x x on its own now"],
    );
    expect(
      briefly({ destinations: withPlace("x", { withoutMedia: true }) }),
    ).toEqual(["place:x x without an image now"]);
    const other = { ...cover, id: "new", alt: "A mill" };
    const media = [cover, other];
    expect(
      briefly({ media, destinations: withPlace("x", { mediaId: "new" }) }),
    ).toEqual(["file:new x new"]);
    expect(briefly({ media, coverId: "new" })).toEqual([
      "file:new blog new",
      "file:p-cover  not used any more",
    ]);
  });

  it("says which of the files at hand a place or the post gets now", () => {
    const by = { id: "mika" };
    const { id: _, ...file } = { ...cover, alt: "A mill" };
    const before = signedOff(
      actions.addMedia({ ...file, id: "mill", seconds: undefined, by, at: AT }),
      actions.editDestination({
        channelId: "x",
        mediaId: "mill",
        by,
        at: AT,
      }),
    );
    const now = (change: Partial<PostState>) => {
      const state = {
        ...before.state,
        status: "IN_REVIEW" as const,
        ...change,
      };
      const { parts } = whatIsNew({ ...before, state }, room);
      return parts.map(({ key, what }) => `${key} ${what}`);
    };
    expect(now({})).toEqual([]);
    expect(now({ destinations: places })).toEqual([
      "place:x another image now",
      "file:mill not used any more",
    ]);
    expect(now({ coverId: "mill" })).toEqual([
      "file:mill the cover now",
      "file:p-cover not used any more",
    ]);
    expect(now({ coverId: null })).toEqual(["file:p-cover not used any more"]);
  });

  it("sees a place that uses the post's text instead of its own", () => {
    const text = "Only for the blog.";
    const own = { channelId: "blog", text, by: { id: "mika" }, at: AT };
    const before = signedOff(actions.editDestination(own));
    const state = { ...before.state, status: "IN_REVIEW" as const };
    const destinations = places;
    const found = whatIsNew(
      { ...before, state: { ...state, destinations } },
      room,
    );
    expect(found.parts.map(({ key, what }) => [key, what])).toEqual([
      ["place:blog", "the post’s text instead of its own"],
    ]);
    expect([...found.places]).toEqual(["blog"]);
  });

  it("marks what no tab shows, so that the review does", () => {
    const own = places.map((one) => ({
      ...one,
      text: one.text ?? "A text of its own {link}",
    }));
    const media = [cover, { ...cover, id: "spare", alt: "A mill" }];
    const { parts } = newIn({ destinations: own, body: "New.", media });
    const hidden = parts.filter(({ isHidden }) => isHidden);
    expect(hidden.map(({ key }) => key)).toEqual(["body", "file:spare"]);
  });

  it("says that only the space between words has changed", () => {
    const found = newIn({ body: approved.state.body.replace(" ", "  ") });
    expect(found).toMatchObject({ parts: [], gone: [], onlySpace: true });
    expect(newSays(found)).toBe("Only the space between words has changed.");
  });

  it("takes all of it as new before the first approval", () => {
    const found = whatIsNew(post("battery"), room);
    expect(found.isFirst).toBe(true);
    expect([...found.places].sort()).toEqual(["bluesky", "mastodon", "x"]);
    expect(found.parts.map(({ key, channelId }) => [key, channelId])).toEqual([
      ["title", null],
      ["text:x", "x"],
      ["file:battery-cover", "x"],
      ["tags", "x"],
      ["text:bluesky", "bluesky"],
      ["text:mastodon", "mastodon"],
    ]);
    expect(newSays(found)).toMatch(
      /^None of it is approved yet: the title and 3 texts, \d+ words\.$/,
    );
  });

  it("asks for a look at the image if only that is left to see", () => {
    const words = { newWords: 0, goneWords: 0 };
    const image = {
      ...{ key: "file:a", channelId: "blog", isHidden: false },
      ...{ name: "the image", text: "A mill", approved: null },
      ...{ newWords: 2, gone: [], what: null, fileId: null },
    } satisfies NewPart;
    expect(readSays(image)).toBe("Read the image’s description, 2 new words");
    expect(readSays(image, words)).toBe("Look at the image");
  });

  it("asks for a look where there are no words to read", () => {
    const [place] = newIn({
      destinations: withPlace("x", { withoutMedia: true }),
    }).parts;
    expect(readSays(place)).toBe("Look at X, without an image now");
    const [body] = newIn({ body: "Some words." }).parts;
    expect(body.gone).toEqual(["And a second line of them."]);
    expect(readSays(body)).toBe("Look at the text, 6 words taken out");
  });
});
