import type { GlobalStateOf } from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import {
  MAIN_LINK,
  randomPost,
} from "../../../editors/masthead/dev/random-post.js";
import { modules } from "../../../integrations/registry.js";
import { cleanLine } from "../../../lib/blog/escape.js";
import { publishInput } from "../../../lib/publish-input.js";
import {
  copyOf,
  inputOf,
  isComplete,
  LinkLeft,
  takesLink,
  withFiles,
  type Copy,
} from "./copies.js";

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
  channels: ["blog", "x", "webhook", "dev", "buttondown", "mastodon"].map(
    channel,
  ),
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
  images: [],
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
      const sealed = copyOf(
        state,
        { ...publication, channels } as unknown as PublicationState,
        own.channelId,
        APPROVED,
      );
      const { media: _, ...shown } = publishInput(
        state,
        own.channelId,
        module,
        { link: MAIN_LINK, addressOf, deliveryId: "d" },
      );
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

  it("never goes with a {link} left in it", () => {
    expect(() => inputOf(copy("x"), undefined, BASE)).toThrow(LinkLeft);
    expect(() =>
      inputOf(copy("blog", { title: "{link}" }), LINK, BASE),
    ).toThrow(LinkLeft);
  });
});

describe("the files of a copy", () => {
  const PHOTO = "https://a.example/p.png";
  const body = `Look: ![A cat](${PHOTO})`;
  const withCover = { media: [cover], coverId: "m1", body };
  const [ref, src] = [`ref:${cover.ref}`, `src:${PHOTO}`];

  it("are asked for, and then in it under their own names", () => {
    const first = copy("blog", withCover);
    expect(isComplete(first)).toBe(false);
    expect(() => inputOf(first, undefined, BASE)).toThrow(/lacks/);
    const asked = withFiles(first, [], LOOK);
    expect(asked).toEqual({ copy: first, needs: [ref, src], problems: [] });

    const files = [file(ref, { name: "one.png" }), file(src)];
    const { copy: whole, needs, problems } = withFiles(first, files, LOOK);
    expect([needs, problems, isComplete(whole)]).toEqual([[], [], true]);
    const input = inputOf(whole, undefined, BASE);
    expect(input.html).toBe(
      `<p>Look: <img src="${BASE}/abc.png" alt="A cat"></p>\n`,
    );
    expect(input.markdown).toBe(`Look: ![A cat](${BASE}/abc.png)`);
    expect(input.media).toEqual([
      {
        ...{ url: `${BASE}/one.png`, kind: "IMAGE", mimeType: "image/png" },
        ...{ bytes: 3, alt: "A cat", aiGenerated: true, width: 4, height: 5 },
      },
    ]);
  });

  it("are fetched anew after another approval, but for our own", () => {
    const at = "2026-01-05T07:59:59.999Z";
    const files = [file(ref, { at }), file(src, { at })];
    expect(withFiles(copy("blog", withCover), files, LOOK).needs).toEqual([
      src,
    ]);
  });

  it("are tried again after a failure, but once in each look", () => {
    const failed = (at: string) =>
      withFiles(
        copy("blog", { body }),
        [file(src, { problem: "No.", at })],
        LOOK,
      );
    expect(failed(LOOK)).toMatchObject({ needs: [], problems: ["No."] });
    expect(failed(APPROVED)).toMatchObject({ needs: [src], problems: [] });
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
    const { problems } = withFiles(
      copy("blog", { body: text }),
      [file(src)],
      LOOK,
    );
    expect(problems).toEqual([expect.stringContaining(PHOTO)]);
  });
});
