import type { SourceOf } from "document-model";
import type { PostState } from "../document-models/post/v1/definition.js";
import { fingerprint } from "../document-models/post/fingerprint.js";
import { blog } from "../integrations/blog/module.js";
import { substack } from "../integrations/substack/module.js";
import type { IntegrationModule, MediaRule } from "../integrations/types.js";
import { blocking, compose, problems, type ChannelOf } from "./compose.js";
import type { ModuleOf } from "./deliveries.js";
import { countX } from "./text.js";

/** The state, open to the changes that the tests make to it. */
type Mutable<T> = T extends object
  ? { -readonly [K in keyof T]: Mutable<T[K]> }
  : T;
type State = Mutable<SourceOf<typeof PostState>>;
type Destination = State["destinations"][number];
type Media = State["media"][number];

/** A short place with clickable links, like X. */
const x: IntegrationModule = {
  ...blog,
  id: "x",
  name: "X",
  // The address on the blog is no business of others.
  delivery: substack.delivery,
  content: {
    ...blog.content,
    shape: "short",
    roles: ["TEASER", "POST"],
    maxLength: 280,
    count: countX,
    canonical: false,
  },
};

/** A short place with plain links that needs a tall or square image. */
const insta: IntegrationModule = {
  ...x,
  id: "insta",
  name: "Instagram",
  content: {
    ...x.content,
    links: "plain",
    returnsLink: "never",
    image: {
      use: "required",
      types: ["image/jpeg"],
      maxBytes: 1000,
      aspectRatio: { min: 0.8, max: 1 },
    },
    video: {
      use: "optional",
      types: ["video/mp4"],
      maxBytes: 1000,
      minSeconds: 3,
      maxSeconds: 90,
    },
  },
};

/** A short main place that never returns a link, like Slack. */
const slack: IntegrationModule = {
  ...x,
  id: "slack",
  name: "Slack",
  content: {
    ...x.content,
    roles: ["MAIN", "POST"],
    returnsLink: "never",
    maxLength: undefined,
    image: { use: "none" },
    video: { use: "none" },
  },
};

const MODULES: Record<string, IntegrationModule> = {
  blog,
  substack,
  x,
  insta,
  slack,
};
const moduleOf: ModuleOf = (id) => MODULES[id];
const allOn: ChannelOf = () => ({ enabled: true, connected: true });

const destination = (
  channelId: string,
  role: Destination["role"],
  rest: Partial<Destination> = {},
): Destination => ({
  channelId,
  role,
  text: null,
  mediaId: null,
  withoutMedia: false,
  delayMinutes: 0,
  ...rest,
});
const main = destination("blog", "MAIN");
const teaser = destination("x", "TEASER");

const image = (id: string, rest: Partial<Media> = {}): Media => ({
  id,
  ref: `attachment://v1:${id}`,
  kind: "IMAGE",
  alt: "A press",
  mimeType: "image/jpeg",
  bytes: 500,
  width: 800,
  height: 1000,
  seconds: null,
  aiGenerated: false,
  ...rest,
});
const video = (id: string, rest: Partial<Media> = {}) =>
  image(id, {
    kind: "VIDEO",
    mimeType: "video/mp4",
    seconds: 30,
    ...rest,
  });

const post = (rest: Partial<State> = {}): State => ({
  publicationId: "publication-1",
  driveId: "drive-1",
  author: { id: "ada" },
  createdAt: null,
  updatedAt: null,
  status: "DRAFT",
  title: "Hello",
  slug: "hello",
  excerpt: "Short",
  body: "Some **bold** [news](https://a.de/n).",
  tags: ["a", "b"],
  brief: "",
  aiAssisted: false,
  media: [],
  removedMediaIds: [],
  coverId: null,
  destinations: [main],
  contentRevision: 1,
  contributors: [],
  reviews: [],
  approvedAt: null,
  returnReason: null,
  schedule: null,
  missedAt: null,
  missedReason: null,
  publishingStartedAt: null,
  publishRound: 0,
  deliveries: [],
  publishedAt: null,
  offBlogAt: null,
  comments: [],
  ...rest,
});

const BODY_TEXT = "Some bold news (https://a.de/n).";
const BODY_HTML =
  '<p>Some <strong>bold</strong> <a href="https://a.de/n" rel="noopener noreferrer">news</a>.</p>\n';

/** What one destination of a post gets. */
const get = (
  destinations: Destination[],
  channelId: string,
  rest: Partial<State> = {},
) => compose(post({ destinations, ...rest }), channelId, moduleOf(channelId)!);

describe("compose for an article", () => {
  it.each(["MAIN", "COPY", "TEASER", "POST"] as const)(
    "gives a %s the body as Markdown, HTML and plain text",
    (role) => {
      expect(get([destination("blog", role)], "blog")).toStrictEqual({
        title: "Hello",
        text: BODY_TEXT,
        markdown: "Some **bold** [news](https://a.de/n).",
        html: BODY_HTML,
        excerpt: "Short",
        tags: ["a", "b"],
        media: null,
      });
    },
  );

  it("takes the destination's own text before the body", () => {
    const own = destination("substack", "COPY", { text: "## Own {link}" });
    expect(get([main, own], "substack")).toMatchObject({
      text: "Own {link}",
      markdown: "## Own {link}",
      html: "<h2>Own {link}</h2>\n",
    });
  });
});

describe("compose for a short place", () => {
  it("drafts a teaser from the title and the link", () => {
    expect(get([main, teaser], "x")).toStrictEqual({
      title: "Hello",
      text: "Hello\n\n{link}",
      markdown: "Hello\n\n{link}",
      html: "<p>Hello</p>\n<p>{link}</p>\n",
      excerpt: "Short",
      tags: ["a", "b"],
      media: null,
    });
  });

  it("leaves {link} out where links are plain", () => {
    const there = destination("insta", "TEASER");
    expect(get([main, there], "insta").text).toBe("Hello");
  });

  it("drafts only the link without a title", () => {
    expect(get([main, teaser], "x", { title: " " }).text).toBe("{link}");
  });

  it.each(["MAIN", "COPY", "POST"] as const)(
    "gives a %s the body as plain text",
    (role) => {
      const result = get([destination("x", role)], "x");
      expect(result.text).toBe(BODY_TEXT);
      expect(result.markdown).toBe(BODY_TEXT);
    },
  );

  it.each(["MAIN", "TEASER", "COPY", "POST"] as const)(
    "gives a %s its own text as it is",
    (role) => {
      const own = destination("x", role, { text: "*A* <b> & {link}\nnext" });
      expect(get([own], "x")).toMatchObject({
        text: "*A* <b> & {link}\nnext",
        markdown: "*A* <b> & {link}\nnext",
        html: "<p>*A* &lt;b&gt; &amp; {link}<br>\nnext</p>\n",
      });
    },
  );

  it("never shortens", () => {
    const long = destination("x", "POST", { text: "word ".repeat(200) });
    expect(get([long], "x").text).toBe("word ".repeat(200));
  });
});

describe("compose and media", () => {
  const media = [image("cover"), image("own")];
  const state = { media, coverId: "cover" };

  it("takes the destination's choice, else the cover, else none", () => {
    const own = destination("blog", "MAIN", { mediaId: "own" });
    expect(get([own], "blog", state).media?.id).toBe("own");
    expect(get([main], "blog", state).media?.id).toBe("cover");
    expect(get([main], "blog", { media }).media).toBeNull();
  });

  it.each([
    ["a kind the place doesn’t take", "substack", video("m")],
    ["the wrong shape", "insta", image("m", { width: 2000 })],
    ["an unknown shape", "insta", image("m", { height: null })],
    ["too short", "insta", video("m", { seconds: 2 })],
    ["too long", "insta", video("m", { seconds: 91 })],
    ["a type it doesn’t take", "insta", image("m", { mimeType: "image/png" })],
    ["too many bytes", "insta", image("m", { bytes: 1001 })],
    ["an unknown length", "insta", video("m", { seconds: null })],
  ])("leaves out media of %s", (_, channelId, file) => {
    const to = destination(channelId, "COPY");
    expect(
      get([main, to], channelId, { media: [file], coverId: "m" }).media,
    ).toBeNull();
  });

  it("refuses a channel the post doesn't go to", () => {
    expect(() => get([main], "x")).toThrow("The post doesn't go to x.");
  });
});

const check = (rest: Partial<State>, channelOf = allOn) =>
  problems(post(rest), moduleOf, channelOf);
const one = (channelId: string | null, code: string, message: string) => [
  { channelId, level: "stop", code, message },
];

describe("a place without media", () => {
  const state = { media: [image("m")], coverId: "m" };
  const without = (channelId: string, role: Destination["role"]) =>
    destination(channelId, role, { withoutMedia: true });

  it("gets no image, although the post has a cover", () => {
    const to = without("x", "POST");
    expect(get([to], "x", state).media).toBeNull();
    expect(check({ destinations: [to], ...state })).toStrictEqual([]);
  });

  it.each([
    ["with a cover", state, "let it use the cover"],
    ["without one", {}, "set a cover and let this channel use it"],
  ])("can't do without it where one is needed, %s", (_, rest, or) => {
    const to = without("insta", "POST");
    expect(check({ destinations: [main, to], ...rest })).toStrictEqual(
      one(
        "insta",
        "media-missing",
        `Instagram needs an image, and this channel is set to go without one. Choose one for this channel, or ${or}.`,
      ),
    );
  });
});

describe("problems", () => {
  it("finds none in a complete post", () => {
    expect(
      check({
        destinations: [main, teaser, destination("insta", "TEASER")],
        media: [image("m")],
        coverId: "m",
      }),
    ).toStrictEqual([]);
  });

  it("wants a destination", () => {
    expect(check({ destinations: [] })).toStrictEqual(
      one(null, "no-destination", "Choose where the post goes."),
    );
  });

  it.each([
    ["an article without a body", [main], "blog"],
    ["a short post without a body", [destination("x", "POST")], "x"],
    [
      "a teaser that is only the link",
      [main, destination("x", "TEASER", { text: " {link} " })],
      "x",
    ],
  ])("wants something to say: %s", (_, destinations, channelId) => {
    const body = channelId === "blog" ? " " : "";
    expect(check({ destinations, body })).toContainEqual({
      channelId,
      level: "stop",
      code: "no-text",
      message: "No text yet. Write the post, or a text just for this channel.",
    });
  });

  it.each([
    ["an article", [main], "blog"],
    ["a short main place", [destination("slack", "MAIN")], "slack"],
  ])("wants a title for %s", (_, destinations, channelId) => {
    expect(check({ destinations, title: " " })).toStrictEqual(
      one(channelId, "title-missing", "Add a title."),
    );
  });

  it("wants an address where the blog is among the places, and only there", () => {
    const missing = one("blog", "address-missing", "Give the post an address.");
    expect(check({ destinations: [main, teaser], slug: null })).toStrictEqual(
      missing,
    );
    const copy = destination("blog", "COPY");
    const letter = destination("substack", "MAIN");
    const both = check({ destinations: [letter, copy], slug: "" });
    expect(both).toContainEqual(missing[0]);
    expect(check({ destinations: [letter], slug: null })).toStrictEqual([]);
  });

  it("needs no title for a short post of its own", () => {
    const destinations = [destination("x", "POST")];
    expect(check({ destinations, title: "" })).toStrictEqual([]);
  });

  it("counts the text as the place does, with {link} as a link", () => {
    const at = (length: number) =>
      check({
        destinations: [
          main,
          destination("x", "TEASER", {
            text: `${"a".repeat(length)} {link}`,
          }),
        ],
      });
    expect(at(256)).toStrictEqual([]);
    expect(at(257)).toStrictEqual(
      one(
        "x",
        "too-long",
        "X takes up to 280 characters, and this text has 281. Shorten it.",
      ),
    );
  });

  describe("a shorter limit with media", () => {
    /** Takes a quarter as much with an image or a video, like Telegram. */
    const telegram: IntegrationModule = {
      ...x,
      id: "telegram",
      name: "Telegram",
      content: {
        ...x.content,
        maxLength: 4096,
        maxLengthWithMedia: 1024,
        count: (text) => text.length,
      },
    };
    const found = (
      length: number,
      rest: Partial<State>,
      own: Partial<Destination> = {},
      module = telegram,
    ) =>
      problems(
        post({
          destinations: [
            destination("telegram", "POST", {
              text: "a".repeat(length),
              ...own,
            }),
          ],
          ...rest,
        }),
        () => module,
        allOn,
      );
    const cover = { media: [image("m")], coverId: "m" };
    const says = (message: string) => one("telegram", "too-long", message);

    const start = (noun: string, length = "1,025") =>
      `Telegram takes 1,024 characters with ${noun}, and this text has ${length}.`;

    it("holds when the channel gets an image", () => {
      expect(found(1024, cover)).toStrictEqual([]);
      expect(found(1025, cover)).toStrictEqual(
        says(
          `${start("an image")} Shorten the text, or leave the image out for this channel.`,
        ),
      );
      expect(found(1025, cover, { withoutMedia: true })).toStrictEqual([]);
    });

    it("offers the same for a file that is the channel's own", () => {
      const rest = { media: [video("v"), image("m")], coverId: "m" };
      expect(found(1025, rest, { mediaId: "v" })).toStrictEqual(
        says(
          `${start("a video")} Shorten the text, or leave the video out for this channel.`,
        ),
      );
    });

    it("doesn't offer to remove media if that wouldn't be enough", () => {
      expect(found(4097, cover)).toStrictEqual(
        says(`${start("an image", "4,097")} Shorten the text.`),
      );
    });

    it("doesn't hold without media", () => {
      expect(found(4096, {})).toStrictEqual([]);
      expect(found(4097, {})).toStrictEqual(
        says(
          "Telegram takes up to 4,096 characters, and this text has 4,097. Shorten it.",
        ),
      );
    });

    it("doesn't hold when the cover is left out", () => {
      const rest = { media: [image("m", { bytes: 10 ** 9 })], coverId: "m" };
      expect(found(1025, rest).map(({ code }) => code)).toStrictEqual([
        "cover-left-out",
      ]);
    });

    it("doesn't apply to a place without one", () => {
      expect(found(1025, cover, {}, x)).toStrictEqual(
        says(
          "X takes up to 280 characters, and this text has 1,025. Shorten it.",
        ),
      );
    });
  });

  it("holds alt text to what the place takes", () => {
    const module: IntegrationModule = {
      ...x,
      name: "Chat",
      content: {
        ...x.content,
        image: {
          use: "optional",
          types: ["image/jpeg"],
          maxBytes: 1000,
          maxAlt: 1000,
        },
      },
    };
    const found = (length: number) =>
      problems(
        post({
          destinations: [destination("chat", "POST")],
          media: [image("m", { alt: "a".repeat(length) })],
          coverId: "m",
        }),
        () => module,
        allOn,
      );
    expect(found(1000)).toStrictEqual([]);
    expect(found(1001)).toStrictEqual(
      one(
        "chat",
        "alt-too-long",
        "Chat takes alt text of up to 1,000 characters, and this has 1,001. Shorten the alt text.",
      ),
    );
  });

  it("wants {link} in a teaser where links can be clicked", () => {
    const own = destination("x", "TEASER", { text: "Read it" });
    expect(check({ destinations: [main, own] })).toStrictEqual(
      one(
        "x",
        "link-missing",
        "Add {link} to the text, where the main post’s link goes.",
      ),
    );
  });

  it.each([
    ["MAIN", "slack"],
    ["POST", "x"],
  ] as const)("refuses {link} in a %s, as the post does", (role, channelId) => {
    const destinations = [destination(channelId, role, { text: "See {link}" })];
    expect(check({ destinations })).toStrictEqual(
      one(
        channelId,
        "link-not-filled",
        "There is no link to put in place of {link}. Take {link} out of the text.",
      ),
    );
  });

  it.each([
    [
      "[our blog][{link}]\n\n[https://a.example/b]: https://c.example",
      "link-not-filled",
      /name of a reference.*\[our blog\]\(\{link\}\)/,
    ],
    ["![a]({link})", "image-address", /the address of a post and not/],
  ])(
    "refuses a {link} that changes what a text means: %s",
    (text, code, why) => {
      for (const to of [
        { channelId: "blog", text, body: "" },
        // A short place that takes its text from the body.
        { channelId: "slack", text: null, body: text },
      ]) {
        const { channelId, body } = to;
        const own = destination(channelId, "COPY", { text: to.text });
        const main = destination("substack", "MAIN");
        const found = check({ destinations: [main, own], body }).filter(
          (one) => one.channelId === channelId && one.code === code,
        );
        expect(found).toEqual([
          expect.objectContaining({
            level: "stop",
            message: expect.stringMatching(why) as string,
          }),
        ]);
      }
    },
  );

  it("needs no {link} anywhere else, since nothing fills it there", () => {
    const cover = image("cover", { alt: "See {link}" });
    for (const [where, rest] of [
      ["title", { title: "Read {link}" }],
      ["summary", { excerpt: "At {link}" }],
      ["tags", { tags: ["a", "{link}"] }],
      ["description of the image", { media: [cover], coverId: "cover" }],
    ] as const) {
      expect(check(rest as Partial<State>)).toContainEqual(
        expect.objectContaining({
          level: "stop",
          code: "link-not-filled",
          message: expect.stringContaining(where) as string,
        }),
      );
    }
  });

  const toInsta = (rest: Partial<Destination> = {}) => [
    main,
    destination("insta", "TEASER", rest),
  ];

  it("wants media where it is required", () => {
    expect(check({ destinations: toInsta() })).toStrictEqual(
      one(
        "insta",
        "media-missing",
        "Instagram needs an image. Set a cover, or choose one for this channel.",
      ),
    );
  });

  it("names both kinds where either will do", () => {
    const both: IntegrationModule = {
      ...insta,
      content: {
        ...insta.content,
        video: { ...insta.content.video, use: "required" } as MediaRule,
      },
    };
    const state = post({ destinations: toInsta() });
    const found = problems(
      state,
      (id) => (id === "insta" ? both : moduleOf(id)),
      allOn,
    );
    expect(found[0].message).toBe(
      "Instagram needs an image or video. Set a cover, or choose one for this channel.",
    );
  });

  it("doesn't take optional media for required", () => {
    expect(
      check({
        destinations: toInsta(),
        media: [video("v")],
        coverId: "v",
      }),
    ).toStrictEqual(
      one(
        "insta",
        "media-missing",
        "Instagram needs an image. Set a cover, or choose one for this channel.",
      ),
    );
  });

  it.each([
    [
      "media-type",
      "substack",
      video("m"),
      "Substack takes no videos. Choose another file for this channel.",
    ],
    [
      "media-shape",
      "insta",
      image("m", { width: 2000 }),
      "Instagram takes images with a width of 0.8 to 1 times the height. Crop this one or choose another.",
    ],
    [
      "media-shape",
      "insta",
      image("m", { width: null }),
      "The size of this image isn’t known, so it can’t be checked for Instagram. Upload it again or choose another.",
    ],
    [
      "media-length",
      "insta",
      video("m", { seconds: 100 }),
      "Instagram takes videos of 3 to 90 seconds. Trim this one or choose another.",
    ],
    [
      "media-length",
      "insta",
      video("m", { seconds: null }),
      "The length of this video isn’t known, so it can’t be checked for Instagram. Upload it again or choose another.",
    ],
  ])("reports %s for chosen media", (code, channelId, file, message) => {
    const to = destination(channelId, "COPY", { mediaId: "m" });
    expect(
      check({ destinations: [main, to], media: [file] }).filter(
        (problem) => problem.code.startsWith("media-") && problem.code === code,
      ),
    ).toStrictEqual(one(channelId, code, message));
  });

  it.each([
    [{ minSeconds: 3 }, 2, "at least 3 seconds"],
    [{ maxSeconds: 90 }, 91, "up to 90 seconds"],
  ])("names a length with one limit: %o", (limit, seconds, words) => {
    const limited: IntegrationModule = {
      ...x,
      content: {
        ...x.content,
        video: {
          use: "optional",
          types: ["video/mp4"],
          maxBytes: 1000,
          ...limit,
        },
      },
    };
    const state = post({
      destinations: [destination("x", "POST", { mediaId: "v" })],
      media: [video("v", { seconds })],
    });
    expect(
      problems(state, () => limited, allOn).map(({ message }) => message),
    ).toStrictEqual([
      `X takes videos of ${words}. Trim this one or choose another.`,
    ]);
  });

  /** A place with these limits for images. */
  const limited = (types: string[], maxBytes: number): IntegrationModule => ({
    ...x,
    name: "Bluesky",
    content: { ...x.content, image: { use: "optional", types, maxBytes } },
  });
  const fileProblems = (module: IntegrationModule, file: Media) =>
    problems(
      post({
        destinations: [destination("x", "POST", { mediaId: "m" })],
        media: [file],
      }),
      () => module,
      allOn,
    ).map(({ code, message }) => [code, message]);
  const MB = 1024 * 1024;

  it.each([
    [["image/jpeg"], "JPEG"],
    [["image/jpeg", "image/png"], "JPEG or PNG"],
    [
      ["image/jpeg", "image/png", "image/webp", "image/gif"],
      "JPEG, PNG, WebP or GIF",
    ],
  ])("names the types a place takes: %s", (types, words) => {
    const file = image("m", { mimeType: "image/heic" });
    expect(fileProblems(limited(types, MB), file)).toStrictEqual([
      [
        "media-type",
        `Bluesky takes ${words} images, and this one is HEIC. Convert it or choose another.`,
      ],
    ]);
  });

  it.each([
    [3.2 * MB, MB, "3.2 MB", "1 MB"],
    // Never shown as equal to the limit that it is over.
    [8 * MB + 1, 8 * MB, "8.1 MB", "8 MB"],
    [976_600, 1_000_000 - 24_000, "953.8 KB", "953.1 KB"],
    [5_100_000, 5_000_000, "4.9 MB", "4.7 MB"],
    [901, 900, "901 bytes", "900 bytes"],
  ])("reports %d bytes over a limit of %d", (bytes, max, size, limit) => {
    const file = image("m", { bytes: Math.round(bytes) });
    expect(fileProblems(limited(["image/jpeg"], max), file)).toStrictEqual([
      [
        "media-size",
        `This image is ${size}. Bluesky takes ${limit} at most. Make it smaller or choose another.`,
      ],
    ]);
  });

  it("takes a file of exactly the largest size", () => {
    const file = image("m", { bytes: MB });
    expect(fileProblems(limited(["image/jpeg"], MB), file)).toStrictEqual([]);
  });

  it("says why the cover won't do where media is required", () => {
    const found = check({
      destinations: toInsta(),
      media: [image("m", { width: 2000 })],
      coverId: "m",
    });
    expect(found.map(({ code }) => code)).toStrictEqual(["media-shape"]);
  });

  it("asks for an image, not a shorter video, where only an image will do", () => {
    const found = check({
      destinations: toInsta(),
      media: [video("v", { seconds: 100 })],
      coverId: "v",
    });
    expect(found.map(({ code }) => code)).toStrictEqual(["media-missing"]);
  });

  it("reports missing alt text and missing media together", () => {
    const found = check({
      destinations: toInsta(),
      media: [video("v", { alt: "" })],
      coverId: "v",
    }).filter(({ channelId }) => channelId === "insta");
    expect(found.map(({ code }) => code)).toStrictEqual([
      "alt-missing",
      "media-missing",
    ]);
  });

  const leftOut = (module: IntegrationModule, file: Media) =>
    problems(
      post({
        destinations: [destination("x", "POST")],
        media: [file],
        coverId: "m",
      }),
      () => module,
      allOn,
    );
  const tall: IntegrationModule = {
    ...x,
    name: "Bluesky",
    content: {
      ...x.content,
      image: {
        use: "optional",
        types: ["image/jpeg", "image/png"],
        maxBytes: MB,
        aspectRatio: { min: 0.8, max: 1 },
      },
      video: {
        use: "optional",
        types: ["video/mp4"],
        maxBytes: MB,
        maxSeconds: 90,
      },
    },
  };

  it.each([
    [
      image("m", { bytes: 3.2 * MB }),
      "Bluesky goes out without the image: it is 3.2 MB, and Bluesky takes 1 MB at most. Choose a smaller one for this channel, or leave it.",
    ],
    [
      image("m", { mimeType: "image/gif" }),
      "Bluesky goes out without the image: it is GIF, and Bluesky takes JPEG or PNG images. Choose another one for this channel, or leave it.",
    ],
    [
      image("m", { width: 2000 }),
      "Bluesky goes out without the image: Bluesky takes images with a width of 0.8 to 1 times the height. Choose another one for this channel, or leave it.",
    ],
    [
      image("m", { height: null }),
      "Bluesky goes out without the image: its size isn’t known, so it can’t be checked. Upload it again, or leave it.",
    ],
    [
      video("m", { seconds: 100 }),
      "Bluesky goes out without the video: Bluesky takes videos of up to 90 seconds. Choose another one for this channel, or leave it.",
    ],
    [
      video("m", { seconds: null }),
      "Bluesky goes out without the video: its length isn’t known, so it can’t be checked. Upload it again, or leave it.",
    ],
  ])("notes a cover that is left out", (file, message) => {
    const found = leftOut(tall, file);
    expect(found).toStrictEqual([
      { channelId: "x", level: "note", code: "cover-left-out", message },
    ]);
    expect(blocking(found)).toStrictEqual([]);
  });

  it.each([
    ["substack", video("m"), "Substack takes no videos", "an image"],
    ["x", image("m"), "X takes no images", "a video"],
  ])("notes a cover of a kind %s doesn't take", (_, file, why, other) => {
    const only: IntegrationModule = {
      ...x,
      content: { ...x.content, image: { use: "none" } },
    };
    const module = file.kind === "VIDEO" ? substack : only;
    expect(leftOut(module, file).map((problem) => problem.message)).toContain(
      `${module.name} goes out without the ${file.kind.toLowerCase()}: ${why}. Choose ${other} for this channel, or leave it.`,
    );
  });

  it("says nothing of the cover where a place takes no media", () => {
    expect(leftOut(slack, image("m"))).toStrictEqual([]);
  });

  it("keeps stops apart from notes", () => {
    const found = check({
      destinations: [main, destination("substack", "COPY")],
      title: "",
      media: [video("m")],
      coverId: "m",
    });
    expect(found.map(({ level }) => level)).toStrictEqual([
      "stop",
      "stop",
      "note",
    ]);
    expect(blocking(found)).toStrictEqual(found.slice(0, 2));
  });

  /** A place that needs a video and takes images. */
  const reel: IntegrationModule = {
    ...insta,
    name: "Reels",
    content: {
      ...insta.content,
      image: { ...insta.content.image, use: "optional" } as MediaRule,
      video: { ...insta.content.video, use: "required" } as MediaRule,
    },
  };
  const mediaMessages = (module: IntegrationModule, mediaId: string | null) =>
    problems(
      post({
        destinations: [destination("x", "POST", { mediaId })],
        media: [image("m")],
      }),
      () => module,
      allOn,
    ).map(({ message }) => message);

  it("says a video, not an video", () => {
    expect(mediaMessages(reel, null)).toStrictEqual([
      "Reels needs a video. Set a cover, or choose one for this channel.",
    ]);
  });

  it.each([
    [reel, "Reels needs a video. Choose a video for this channel."],
    [
      { ...insta, content: { ...insta.content, image: reel.content.video } },
      "Instagram needs an image. Choose an image for this channel.",
    ],
  ])("doesn't send to the cover past a chosen file", (module, message) => {
    const file = module === reel ? image("m") : video("m");
    const state = post({
      destinations: [destination("x", "POST", { mediaId: "m" })],
      media: [file],
    });
    expect(
      problems(state, () => module, allOn).map((problem) => problem.message),
    ).toStrictEqual([message]);
  });

  it("says to remove the file where a place takes no media", () => {
    expect(mediaMessages(slack, "m")).toStrictEqual([
      "Slack takes no images or videos. Remove the file chosen for this channel.",
    ]);
  });

  it("refuses {link} in a teaser where links are plain", () => {
    const own = destination("insta", "TEASER", { text: "Read {link}" });
    expect(
      check({ destinations: [main, own], media: [image("m")], coverId: "m" }),
    ).toStrictEqual(
      one(
        "insta",
        "link-not-clickable",
        'A link can’t be clicked on Instagram. Take {link} out of the text and say "link in bio", as is usual there.',
      ),
    );
  });

  it.each(["x", "insta"])(
    "wants a title or a text for a teaser on %s",
    (channelId) => {
      const found = check({
        destinations: [main, destination(channelId, "TEASER")],
        title: " ",
        media: [image("m")],
        coverId: "m",
      });
      expect(
        found.filter((problem) => problem.channelId === channelId),
      ).toStrictEqual(
        one(
          channelId,
          "no-text",
          "Add a title, or write a text for this channel.",
        ),
      );
    },
  );

  it.each([
    [image("m", { alt: " " }), "image"],
    [video("m", { alt: "" }), "video"],
  ])("wants alt text", (file, noun) => {
    expect(
      check({ destinations: [main], media: [file], coverId: "m" }),
    ).toStrictEqual(
      one("blog", "alt-missing", `Add alt text that describes the ${noun}.`),
    );
  });

  it.each([
    [
      "channel-gone",
      undefined,
      "This channel no longer exists. Take it out of the post, or choose another one.",
    ],
    [
      "channel-off",
      { enabled: false, connected: true },
      "This channel is switched off. Switch it on under Integrations, or take it out of the post.",
    ],
    [
      "channel-disconnected",
      { enabled: true, connected: false },
      "This channel isn’t connected. Connect it under Integrations, or take it out of the post.",
    ],
  ])("reports %s", (code, channel, message) => {
    expect(check({}, () => channel)).toStrictEqual(one("blog", code, message));
  });

  it("takes a channel without a known module for gone", () => {
    const found = check({
      destinations: [main, destination("fax", "COPY")],
    });
    expect(found.map(({ channelId, code }) => [channelId, code])).toStrictEqual(
      [["fax", "channel-gone"]],
    );
  });

  it.each([
    ["MAIN", "as the main place"],
    ["TEASER", "for a teaser"],
    ["COPY", "for a copy"],
    ["POST", "for a post of its own"],
  ] as const)("refuses a role the module doesn’t offer: %s", (role, as) => {
    const narrow: IntegrationModule = {
      ...x,
      content: { ...x.content, roles: [] },
    };
    const state = post({
      destinations: [destination("x", role, { text: "Hi" })],
    });
    expect(
      problems(state, () => narrow, allOn).filter(
        ({ code }) => code === "role-not-offered",
      ),
    ).toStrictEqual(
      one(
        "x",
        "role-not-offered",
        `X can’t be used ${as}. Choose another role or remove it.`,
      ),
    );
  });

  const noLink = one(
    "slack",
    "main-without-link",
    "Slack gives no link back, so teasers and copies can’t point to it. Choose another main place or remove them.",
  );
  const toSlack = destination("slack", "MAIN");

  it.each([
    ["a teaser", destination("x", "TEASER")],
    ["a copy that waits", destination("blog", "COPY")],
  ])("refuses a main place without a link for %s", (_, other) => {
    expect(check({ destinations: [toSlack, other] })).toStrictEqual(noLink);
  });

  it("takes a main place without a link for copies that don't wait", () => {
    const other = destination("substack", "COPY");
    expect(check({ destinations: [toSlack, other] })).toStrictEqual([]);
  });
});

/**
 * The preview shows what `compose` gives, and an approval names the
 * fingerprint, so the two must not drift apart. Random posts, fixed seed.
 */
describe("compose and the fingerprint", () => {
  let seed = 20261225;
  /** A whole number below `n`, from a linear congruential generator. */
  const below = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const pick = <T>(list: readonly T[]) => list[below(list.length)];
  const word = () => pick(["press", "ink", "type", "galley", "proof"]);
  const maybe = <T>(value: T) => (below(2) ? value : null);

  const file = (id: string) =>
    (below(3) ? image : video)(id, {
      alt: word(),
      width: pick([800, 900, 2000]),
      bytes: pick([500, 1000, 5000]),
      seconds: pick([2, 30, 100]),
    });

  const randomPost = (): State => {
    const media = Array.from({ length: below(4) }, (_, i) => file(`m${i}`));
    const someMedia = () =>
      media.length ? maybe(pick(media).id) : (null as string | null);
    const places = ["blog", "substack", "x", "insta", "slack"].filter(() =>
      below(2),
    );
    const destinations = (places.length ? places : ["blog"]).map((id) =>
      destination(id, pick(MODULES[id].content.roles), {
        text: maybe(`${word()} {link}`),
        mediaId: someMedia(),
        delayMinutes: below(60),
      }),
    );
    return post({
      title: word(),
      excerpt: word(),
      body: `**${word()}** ${word()}`,
      tags: [word()],
      media,
      coverId: someMedia(),
      destinations,
    });
  };

  const composed = (state: State) =>
    Object.fromEntries(
      state.destinations.map(({ channelId }) => [
        channelId,
        compose(state, channelId, MODULES[channelId]),
      ]),
    );

  /** Some file that some channel gets, if any. */
  const sentId = (state: State) => {
    const ids = Object.values(composed(state)).flatMap(
      ({ media }) => media?.id ?? [],
    );
    return ids.length ? pick(ids) : undefined;
  };
  const onFile = (state: State, change: (media: Media) => void) => {
    const id = sentId(state);
    if (id === undefined) return false;
    change(state.media.find((media) => media.id === id)!);
    return true;
  };
  /** Whether some channel's text is made from the body. */
  const usesBody = (state: State) =>
    state.destinations.some(
      ({ channelId, role, text }) =>
        text === null &&
        (MODULES[channelId].content.shape === "article" || role !== "TEASER"),
    );

  /** Changes of what is published. False if it can't be made to this post. */
  const PUBLISHED: Record<string, (state: State) => boolean> = {
    title: (state) => Boolean((state.title += " again")),
    excerpt: (state) => Boolean((state.excerpt += " again")),
    tags: (state) => Boolean(state.tags.push("more")),
    body: (state) => usesBody(state) && Boolean((state.body += " again")),
    "a place’s text": (state) => {
      const to = pick(state.destinations);
      to.text = `${to.text ?? ""} again`;
      return true;
    },
    "a new file for a place": (state) => {
      const to = pick(state.destinations);
      // One that every module takes.
      state.media.push(image("new", { width: 900 }));
      if (MODULES[to.channelId].content.image.use === "none") return false;
      to.mediaId = "new";
      return true;
    },
    mimeType: (state) => onFile(state, (media) => (media.mimeType += "2")),
    bytes: (state) => onFile(state, (media) => (media.bytes += 1)),
    ref: (state) => onFile(state, (media) => (media.ref += "0")),
    alt: (state) => onFile(state, (media) => (media.alt += " again")),
    "width and height": (state) =>
      onFile(state, (media) => {
        // Twice as large, in the same shape.
        media.width = media.width! * 2;
        media.height = media.height! * 2;
      }),
    seconds: (state) =>
      onFile(state, (media) => (media.seconds = (media.seconds ?? 0) + 1)),
    aiGenerated: (state) =>
      onFile(state, (media) => (media.aiGenerated = !media.aiGenerated)),
    "no media at a place that got some": (state) => {
      const all = composed(state);
      const places = state.destinations.filter(
        ({ channelId }) => all[channelId].media,
      );
      if (places.length === 0) return false;
      pick(places).withoutMedia = true;
      return true;
    },
    "a place less": (state) => Boolean(state.destinations.pop()),
  };

  /** Changes of what isn't published. */
  const PRIVATE: Record<string, (state: State) => void> = {
    brief: (state) => (state.brief += " again"),
    status: (state) => (state.status = "IN_REVIEW"),
    author: (state) => (state.author = { id: "bo" }),
    delay: (state) => (pick(state.destinations).delayMinutes += 5),
    "order of places": (state) => state.destinations.reverse(),
    comment: (state) =>
      state.comments.push({
        id: "c",
        author: { id: "bo" },
        text: "Hm",
        at: "2026-12-25T09:00:00.000Z",
      }),
    schedule: (state) =>
      (state.schedule = {
        slotAt: "2027-01-04T09:00:00.000Z",
        slotId: null,
      }),
  };

  const posts = Array.from({ length: 300 }, randomPost);

  it.each(Object.keys(PUBLISHED))(
    "changes what some channel gets with %s",
    (name) => {
      let tried = 0;
      for (const before of posts) {
        const after = structuredClone(before);
        if (!PUBLISHED[name](after)) continue;
        tried++;
        expect(fingerprint(after)).not.toBe(fingerprint(before));
        expect(composed(after)).not.toStrictEqual(composed(before));
      }
      expect(tried).toBeGreaterThan(20);
    },
  );

  it.each(Object.keys(PRIVATE))(
    "gives every channel the same after a change of %s",
    (name) => {
      for (const before of posts) {
        const after = structuredClone(before);
        PRIVATE[name](after);
        expect(fingerprint(after)).toBe(fingerprint(before));
        expect(composed(after)).toStrictEqual(composed(before));
      }
    },
  );

  // `compose` gives no slug, and nothing of a file that no channel gets.
  it.each<[string, (state: State) => void]>([
    ["the slug", (state) => (state.slug = "goodbye")],
    ["a file that nothing uses", (state) => state.media.push(image("spare"))],
  ])("counts %s, which no channel is given here", (_, change) => {
    const before = post({ media: [image("m")], coverId: "m" });
    const after = structuredClone(before);
    change(after);
    expect(fingerprint(after)).not.toBe(fingerprint(before));
    expect(composed(after)).toStrictEqual(composed(before));
  });
});
