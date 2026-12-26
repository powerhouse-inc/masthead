import type { GlobalStateOf } from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import {
  MAIN_LINK,
  randomPost,
} from "../../../editors/masthead/dev/random-post.js";
import { modules } from "../../../integrations/registry.js";
import { cleanLine } from "../../../lib/blog/escape.js";
import { withImages } from "../../../lib/markdown.js";
import { publishInput } from "../../../lib/publish-input.js";
import {
  copyOf,
  ForeignImage,
  inputOf,
  isComplete,
  LinkLeft,
  takesLink,
  withFiles,
  withImagesOf,
  type Copy,
} from "./copies.js";
import { keyOf, type ImageRow } from "./ledger.js";

type PostState = GlobalStateOf<typeof Post>;
type PublicationState = GlobalStateOf<typeof Publication>;

const APPROVED = "2026-01-05T08:00:00.000Z";
const LOOK = "2026-01-05T09:00:00.000Z";
const LINK = "https://daily.example/a_(b)?x=1&utm_source=2";
const BASE = "https://switchboard.example/media";

const channel = (id: string) => ({
  ...{ id, moduleId: id, name: id, enabled: true, settings: [] },
  ...{ connectionState: "CONNECTED" as const, accountLabel: null },
});

const publication = {
  ...Publication.utils.createDocument().state.global,
  ...{ name: "The\nDaily", slug: "the-daily", language: "en" },
  members: [{ id: "ada", name: "Ada", role: "ADMIN" }],
  channels: [
    ...["blog", "x", "webhook", "dev", "buttondown", "mastodon", "ghost"],
  ].map(channel),
} as unknown as PublicationState;

const place = (channelId: string, role: string, text?: string) => ({
  ...{ channelId, role, text: text ?? null, mediaId: null },
  ...{ withoutMedia: false, delayMinutes: 0 },
});

const cover = {
  ...{ id: "m1", ref: "attachment://v1:abc", kind: "IMAGE", alt: "A cat" },
  ...{ mimeType: "image/png", bytes: 3, width: 4, height: 5, seconds: null },
  aiGenerated: true,
};

const post = (rest: object = {}): PostState =>
  ({
    ...Post.utils.createDocument().state.global,
    ...{ title: "Hello\u0007 you", slug: "hello", body: "Some *text*." },
    ...{ author: { id: "ada" }, tags: ["a", "b"], excerpt: "Short" },
    destinations: [
      place("blog", "MAIN"),
      place("x", "TEASER", "Read {link}"),
      place("dev", "COPY"),
      place("webhook", "POST", "Own words"),
    ],
    ...rest,
  }) as unknown as PostState;

const copy = (channelId: string, rest: object = {}) =>
  copyOf(post(rest), publication, channelId, APPROVED);

const file = (source: string, rest: object = {}) => ({
  ...{ name: "abc.png", post_id: "p", source, mime_type: "image/png" },
  ...{ bytes: 3, width: null, height: null, problem: null, at: LOOK },
  ...rest,
});

/** As if its files had been looked at. */
const withNames = (one: Copy): Copy => ({
  ...one,
  media: one.media.map((file) => ({ ...file, name: "one.png" })),
});

const nameFor = (address: string) => `${keyOf(address).slice(0, 8)}.png`;
/** The row of an image that was copied in time. */
const copied = (address: string): ImageRow => ({
  ...{ post_id: "p", key: keyOf(address), address, shown: address },
  ...{ state: "copied", name: nameFor(address), problem: null, tries: 0 },
  ...{ next_at: APPROVED, at: APPROVED, unused_since: null },
});

describe("a copy", () => {
  it("holds what the place gets, and what a reader sees beside it", () => {
    expect(copy("blog")).toEqual({
      ...{ moduleId: "blog", role: "MAIN", title: "Hello you" },
      ...{ text: "Some text.", markdown: "Some *text*." },
      html: "<p>Some <em>text</em>.</p>\n",
      ...{ excerpt: "Short", tags: ["a", "b"], isCanonical: false },
      ...{ media: [], images: [], approvedAt: APPROVED },
      facts: {
        publication: expect.objectContaining({ slug: "the-daily" }) as object,
        ...{ slug: "hello", author: "Ada" },
      },
    });
    expect(copy("dev").isCanonical).toBe(true);
    expect(copy("webhook")).toMatchObject({ text: "Own words" });
    expect(() => copy("gone")).toThrow("Nothing goes to gone");
  });

  it("is a piece's input once its link is filled in", () => {
    const teaser = copy("x");
    expect(takesLink(teaser)).toBe(true);
    const { text, html, link, canonicalUrl } = inputOf(teaser, LINK, BASE);
    expect({ text, link, canonicalUrl }).toEqual({
      ...{ text: `Read ${LINK}`, link: LINK, canonicalUrl: undefined },
    });
    expect(html).toBe(`<p>Read ${LINK.replace("&", "&amp;")}</p>\n`);
    expect(inputOf(copy("dev"), LINK, BASE)).toMatchObject({
      ...{ canonicalUrl: LINK, role: "COPY" },
    });
    expect(inputOf(copy("webhook"), undefined, BASE)).not.toHaveProperty(
      "link",
    );
  });

  it("has a link that can be clicked wherever its text names it", () => {
    const text = "First published at [our blog]({link}). Also: {link}";
    const destinations = [place("blog", "MAIN"), place("dev", "COPY", text)];
    const input = inputOf(copy("dev", { destinations }), LINK, BASE);
    const encoded = "https://daily.example/a%5F%28b%29?x=1&utm_source=2";
    const href = encoded.replace("&", "&amp;");
    expect(input.markdown).toBe(
      `First published at [our blog](${encoded}). Also: ${encoded}`,
    );
    expect(input.html).toContain(`<a href="${href}"`);
    expect(input.html).toContain(">our blog</a>");
    expect(input.html.match(/<a /g)).toHaveLength(2);
    expect(input.text).toContain("our blog (https://daily.example/a");
  });

  it("has a link inside another address as a part of that", () => {
    const text = "Share: https://a.example/?to={link}&t=1";
    const destinations = [place("blog", "MAIN"), place("dev", "COPY", text)];
    const { markdown, html } = inputOf(
      copy("dev", { destinations }),
      "https://daily.example/a?x=1&y=2#z",
      BASE,
    );
    const inside = "https%3A%2F%2Fdaily.example%2Fa%3Fx%3D1%26y%3D2%23z";
    expect(markdown).toBe(`Share: https://a.example/?to=${inside}&t=1`);
    expect(html).toContain(`href="https://a.example/?to=${inside}&amp;t=1"`);
  });

  it("takes its text from the post's body with the link in that", () => {
    const destinations = [place("blog", "MAIN"), place("mastodon", "COPY")];
    const body = "By *us*, first at [our blog]({link}).";
    const made = copy("mastodon", { body, destinations });
    expect(takesLink(made)).toBe(true);
    const { text } = inputOf(made, "https://daily.example/a", BASE);
    expect(text).toBe("By us, first at our blog (https://daily.example/a).");
  });

  it("is what the preview shows, for random posts and every place", () => {
    const addressOf = ({ ref }: { ref: string }) => ref;
    for (const [seed, module] of modules.flatMap((one) =>
      Array.from({ length: 12 }, (_, seed) => [seed, one] as const),
    )) {
      const { state, place: own } = randomPost(seed, module);
      const channels = [{ ...channel(module.id), id: own.channelId }];
      const made = copyOf(
        state,
        { ...publication, channels },
        own.channelId,
        APPROVED,
      );
      const { copy: sealed, problems } = withImagesOf(
        made,
        made.images.map(({ source }) => copied(source.slice(4))),
      );
      expect(problems).toEqual([]);
      // People see Masthead's copies in the preview, too.
      const withOwn = (text: string) =>
        made.images.length === 0
          ? text
          : withImages(text, (src) => `${BASE}/${nameFor(src)}`).markdown;
      const seen = {
        ...{ ...state, body: withOwn(state.body) },
        destinations: state.destinations.map((one) =>
          one.channelId === own.channelId && one.text != null
            ? { ...one, text: withOwn(one.text) }
            : one,
        ),
      };
      const { media: _, ...shown } = publishInput(seen, own.channelId, module, {
        link: MAIN_LINK,
        addressOf,
        deliveryId: "d",
      });
      const { media: __, ...sent } = inputOf(
        withNames(sealed),
        MAIN_LINK,
        BASE,
      );
      expect({ ...sent, deliveryId: "d" }).toEqual({
        ...shown,
        title: cleanLine(shown.title),
        tags: shown.tags.map(cleanLine),
      });
    }
  });

  describe("with a {link} that a reference is named by", () => {
    const EVIL = "https://evil.example/login";
    const REAL = "https://daily.example/our-day";
    const body = `Read [our blog][{link}].\n\n[${REAL}]: ${EVIL}`;
    const to = (channelId: string) => [
      place("blog", "MAIN"),
      place(channelId, "COPY"),
    ];

    it.each(["ghost", "mastodon"])(
      "never means what nobody saw: %s",
      (channelId) => {
        const made = copy(channelId, { body, destinations: to(channelId) });
        const input = inputOf(made, REAL, BASE);
        expect(input.html + input.text).not.toContain("evil.example");
        // As it is without that address.
        const other = inputOf(made, "https://daily.example/b", BASE);
        for (const name of ["html", "text"] as const) {
          expect(other[name].replaceAll("example/b", "example/our-day")).toBe(
            input[name],
          );
        }
      },
    );
  });

  it("doesn't go if the channel itself would read an image into it", () => {
    const real = "https://daily.example/our-day";
    const body = `![a][{link}]\n\n[${real}]: https://evil.example/x.png`;
    const destinations = [place("blog", "MAIN"), place("ghost", "COPY")];
    const made = copy("ghost", { body, destinations });
    expect(() => inputOf(made, real, BASE)).toThrow(ForeignImage);
  });

  it("never goes with another server's image, however it got there", () => {
    const image = "![a](https://evil.example/x.png)";
    const made = copy("dev", { body: "Hi" });
    for (const rest of [
      { markdown: image },
      { html: '<p><img src="https://evil.example/x.png" alt=""></p>' },
      { source: undefined, markdown: `${image} {link}` },
    ]) {
      expect(() => inputOf({ ...made, ...rest }, LINK, BASE)).toThrow(
        ForeignImage,
      );
    }
  });

  it("never goes with a {link} left in it", () => {
    expect(() => inputOf(copy("x"), undefined, BASE)).toThrow(LinkLeft);
    expect(() =>
      inputOf(copy("blog", { title: "{link}" }), LINK, BASE),
    ).toThrow(LinkLeft);
  });
});

describe("the files of a copy", () => {
  const media = [cover];
  const withCover = { media, coverId: "m1" };
  const ref = `ref:${cover.ref}`;

  it("are asked for, and then in it under their own names", () => {
    const first = copy("blog", withCover);
    expect(isComplete(first)).toBe(false);
    expect(() => inputOf(first, undefined, BASE)).toThrow(/lacks/);
    const asked = withFiles(first, [], LOOK);
    expect(asked).toMatchObject({ copy: first, problems: [] });
    expect(asked.needs).toMatchObject([
      { source: ref, media: { mimeType: "image/png", bytes: 3 } },
    ]);

    // The content of our own files never changes.
    const at = "2026-01-05T07:00:00.000Z";
    const files = [file(ref, { name: "one.png", at })];
    const { copy: whole, needs, problems } = withFiles(first, files, LOOK);
    expect([needs, problems, isComplete(whole)]).toEqual([[], [], true]);
    expect(inputOf(whole, undefined, BASE).media).toEqual([
      {
        ...{ url: `${BASE}/one.png`, kind: "IMAGE", mimeType: "image/png" },
        ...{ bytes: 3, alt: "A cat", aiGenerated: true, width: 4, height: 5 },
      },
    ]);
    expect(withFiles(whole, [], LOOK).needs).toEqual([]);
  });

  it("are tried again after a failure, but once in each look", () => {
    const failed = (at: string) =>
      withFiles(
        copy("blog", withCover),
        [file(ref, { problem: "No.", at })],
        LOOK,
      );
    expect(failed(LOOK)).toMatchObject({ needs: [], problems: ["No."] });
    expect(failed(APPROVED).problems).toEqual([]);
    expect(failed(APPROVED).needs).toHaveLength(1);
  });
});

describe("the images in a copy's text", () => {
  const PHOTO = "https://a.example/p.png";
  const body = `Look: ![A cat](${PHOTO})`;
  const row = (rest: Partial<ImageRow> = {}): ImageRow => ({
    ...{ post_id: "p", key: keyOf(PHOTO), address: PHOTO, shown: PHOTO },
    ...{ state: "copied", name: "abc.png", problem: null, tries: 0 },
    ...{ next_at: APPROVED, at: APPROVED, unused_since: null, ...rest },
  });

  it("are Masthead's own copies", () => {
    const { copy: own, problems } = withImagesOf(copy("blog", { body }), [
      row(),
    ]);
    expect([problems, isComplete(own)]).toEqual([[], true]);
    const input = inputOf(own, undefined, BASE);
    expect(input.html).toBe(
      `<p>Look: <img src="${BASE}/abc.png" alt="A cat"></p>\n`,
    );
    expect(input.markdown).toBe(`Look: ![A cat](${BASE}/abc.png)`);
  });

  it.each([
    ["there is none", []],
    ["it isn't copied yet", [row({ state: "wanted", name: null })]],
    ["it came after the approval", [row({ at: LOOK })]],
  ])("have to be what people approved: %s", (_, rows) => {
    const { copy: own, problems } = withImagesOf(copy("blog", { body }), rows);
    expect(isComplete(own)).toBe(false);
    expect(problems).toEqual([expect.stringContaining(PHOTO)]);
  });

  it("stay out where the place takes no images in its text", () => {
    expect(
      copy("buttondown", {
        body,
        destinations: [place("buttondown", "MAIN")],
      }).images,
    ).toEqual([]);
  });

  it("can't be left at the other server", () => {
    const text = `> ![A\n> cat](${PHOTO})`;
    const { problems } = withImagesOf(copy("blog", { body: text }), [row()]);
    expect(problems).toEqual([expect.stringContaining(PHOTO)]);
  });
});
