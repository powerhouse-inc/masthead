import type { SourceOf } from "document-model";
import type { PostState } from "../document-models/post/v1/definition.js";
import { moduleById, modules } from "../integrations/registry.js";
import { problems, type ChannelOf } from "./compose.js";
import { renderMarkdown } from "./markdown.js";

type State = SourceOf<typeof PostState>;
type Destination = State["destinations"][number];
type Media = State["media"][number];

const allOn: ChannelOf = () => ({ enabled: true, connected: true });

const file: Media = {
  id: "m",
  ref: "attachment://v1:m",
  kind: "IMAGE",
  alt: "A press",
  mimeType: "image/jpeg",
  bytes: 500,
  width: 800,
  height: 1000,
  seconds: null,
  aiGenerated: false,
};

const post = (
  destinations: Destination[],
  rest: Partial<State> = {},
): State => ({
  publicationId: "publication-1",
  driveId: "drive-1",
  author: { id: "ada" },
  createdAt: null,
  updatedAt: null,
  status: "DRAFT",
  title: "Hello",
  slug: "hello",
  excerpt: "Short",
  body: "Some news.",
  tags: [],
  brief: "",
  aiAssisted: false,
  media: [],
  removedMediaIds: [],
  coverId: null,
  destinations,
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

/** A post to one module, whose channel has the module's id. */
function found(
  id: string,
  rest: Partial<State> = {},
  role: Destination["role"] = moduleById(id)!.content.roles[0],
) {
  const to: Destination = {
    channelId: id,
    role,
    text: null,
    mediaId: null,
    withoutMedia: false,
    delayMinutes: 0,
  };
  return problems(post([to], rest), moduleById, allOn).map(
    ({ level, code, message }) => [level, code, message],
  );
}

const a = (length: number) => "a".repeat(length);

describe("a title over a place's limit", () => {
  it.each([
    ["dev", 128, "DEV"],
    ["ghost", 255, "Ghost"],
    ["mailchimp", 150, "Mailchimp"],
    ["buttondown", 2000, "Buttondown"],
  ])("stops %s after %d", (id, max, name) => {
    const n = (value: number) => value.toLocaleString("en-US");
    expect(found(id, { title: a(max) })).toStrictEqual([]);
    expect(found(id, { title: a(max + 1) })).toStrictEqual([
      [
        "stop",
        "title-too-long",
        `${name} takes titles of up to ${n(max)} characters, and this one has ${n(max + 1)}. Shorten the title.`,
      ],
    ]);
  });

  it("is counted as the place counts it", () => {
    const emoji = "👋".repeat(150);
    // Code points at Ghost, and UTF-16 units at Mailchimp.
    expect(found("ghost", { title: emoji })).toStrictEqual([]);
    expect(found("mailchimp", { title: emoji })[0]?.[1]).toBe("title-too-long");
    // Mailchimp and Buttondown tidy the spaces first.
    const spaced = `  ${a(75)}   ${a(74)}  `;
    expect(found("mailchimp", { title: spaced })).toStrictEqual([]);
  });

  it("is only noted where the place puts its own in", () => {
    expect(found("medium", { title: a(100) })).toStrictEqual([]);
    expect(found("medium", { title: a(101) })).toStrictEqual([
      [
        "note",
        "title-cut",
        "Medium shows a title of its own in lists for one over 100 characters, and this one has 101. Shorten it, if yours should show.",
      ],
    ]);
  });

  it("is only noted where the place shortens it", () => {
    expect(found("linkedin", { title: a(399) }, "TEASER")).not.toContainEqual(
      expect.arrayContaining(["title-cut"]),
    );
    expect(found("linkedin", { title: a(400) }, "TEASER")).toContainEqual([
      "note",
      "title-cut",
      "LinkedIn shortens the title to 399 characters, and this one has 400. Shorten it, if it should arrive whole.",
    ]);
    // A post of its own has no card, and so no title.
    expect(found("linkedin", { title: a(400) }, "POST")).toStrictEqual([]);
  });
});

describe("signs that a title can't have", () => {
  it("are said in one sentence", () => {
    expect(found("dev", { title: "A ½ and ⅓" })).toStrictEqual([
      [
        "stop",
        "title-signs",
        "DEV can’t take ½ ⅓ in a title. Take them out of the title.",
      ],
    ]);
    expect(found("dev", { title: "A ½" })[0]?.[2]).toBe(
      "DEV can’t take ½ in a title. Take it out of the title.",
    );
    expect(
      found("buttondown", { title: "{{ name }} {% x %} {# {{" }),
    ).toStrictEqual([
      [
        "stop",
        "title-signs",
        "Buttondown can’t take {{ {% {# in a title. Take them out of the title.",
      ],
    ]);
  });
});

describe("a summary over a place's limit", () => {
  it("stops Ghost", () => {
    expect(found("ghost", { excerpt: a(300) })).toStrictEqual([]);
    expect(found("ghost", { excerpt: a(301) })).toStrictEqual([
      [
        "stop",
        "summary-too-long",
        "Ghost takes summaries of up to 300 characters, and this one has 301. Shorten the summary.",
      ],
    ]);
  });

  it("is noted where it is shortened", () => {
    expect(found("mailchimp", { excerpt: a(150) })).toStrictEqual([]);
    expect(found("mailchimp", { excerpt: a(151) })).toStrictEqual([
      [
        "note",
        "summary-cut",
        "Mailchimp shortens the summary to 150 characters, and this one has 151. Shorten it, if it should arrive whole.",
      ],
    ]);
    expect(found("linkedin", { excerpt: a(4086) }, "TEASER")).toContainEqual([
      "note",
      "summary-cut",
      "LinkedIn shortens the summary to 4,085 characters, and this one has 4,086. Shorten it, if it should arrive whole.",
    ]);
  });
});

it("counts Ghost's alt text as Ghost does", () => {
  const with_ = (alt: string) =>
    found("ghost", { media: [{ ...file, alt }], coverId: "m" });
  expect(with_("👋".repeat(191))).toStrictEqual([]);
  expect(with_(a(192))).toStrictEqual([
    [
      "stop",
      "alt-too-long",
      "Ghost takes alt text of up to 191 characters, and this has 192. Shorten the alt text.",
    ],
  ]);
});

describe("tags that won't arrive", () => {
  it.each([
    [
      "dev",
      ["a", "b", "c", "d", "five", "!!", "A", " "],
      [
        "DEV won’t get this tag: five. It takes up to 4 tags. Put the ones that matter first.",
        "DEV won’t get this tag: !!. A tag there needs letters or digits. Change it, or leave it.",
      ],
    ],
    [
      "hashnode",
      Array.from({ length: 16 }, (_, at) => `t${at}`),
      [
        "Hashnode won’t get this tag: t15. It takes up to 15 tags. Put the ones that matter first.",
      ],
    ],
    [
      "medium",
      ["one", a(26), "three", "four"],
      [
        "Medium won’t get this tag: four. It takes up to 3 tags. Put the ones that matter first.",
        `Medium won’t get this tag: ${a(26)}. A tag there has up to 25 characters. Shorten it, or leave it.`,
      ],
    ],
    [
      "bluesky",
      [a(65), "b", "c", "d", "e", "f", "g", "h", "i", "j"],
      [
        "Bluesky won’t get this tag: j. It takes up to 8 tags. Put the ones that matter first.",
        `Bluesky won’t get this tag: ${a(65)}. A tag there has up to 64 characters. Shorten it, or leave it.`,
      ],
    ],
  ])("are named for %s", (id, tags, messages) => {
    expect(found(id, { tags })).toStrictEqual(
      messages.map((message) => ["note", "tags-left-out", message]),
    );
  });

  it.each(["dev", "hashnode"])("say what %s needs of a tag", (id) => {
    expect(found(id, { tags: ["🚀", "--"] })[0]?.[2]).toMatch(
      /these tags: 🚀, --\. A tag there needs letters or digits\. Change them, or leave them\./,
    );
  });

  it("don't name what Bluesky gets in another case", () => {
    const tags = ["News", "b", "c", "d", "e", "f", "g", "h", "news", "i"];
    expect(found("bluesky", { tags })[0]?.[2]).toMatch(/this tag: i\./);
  });

  it("aren't those that Bluesky has in the text already", () => {
    const tags = ["news", "b", "c", "d", "e", "f", "g", "h", "i"];
    expect(
      found("bluesky", { tags, body: "Some #News." }, "POST"),
    ).toStrictEqual([]);
  });

  it("are noted when they are only shortened", () => {
    expect(found("dev", { tags: [a(30)] })).toStrictEqual([]);
    expect(found("dev", { tags: [a(31)] })).toStrictEqual([
      [
        "note",
        "tags-shortened",
        `DEV shortens tags to 30 characters: ${a(31)}. Choose shorter ones, or leave it.`,
      ],
    ]);
  });

  it("says nothing where all arrive, or there are no tags", () => {
    const tags = Array.from({ length: 20 }, (_, at) => `t${at}`);
    for (const id of ["wordpress", "ghost", "webhook", "mailchimp", "x"]) {
      expect(found(id, { tags })).toStrictEqual([]);
    }
  });
});

it("counts a Hashnode article as the Markdown that is sent", () => {
  // 90,000 bytes of Markdown, of which the plain text has fewer.
  const body = `**${a(89_996)}**`;
  expect(found("hashnode", { body })).toStrictEqual([]);
  expect(found("hashnode", { body: `${body}.` })).toStrictEqual([
    [
      "stop",
      "too-long",
      "Hashnode takes up to 90,000 bytes, and this text has 90,001. Most letters take one, ü two and 漢 three. Shorten it.",
    ],
  ]);
});

describe("a limit that depends on the connection", () => {
  const body = a(281);
  const withSettings = (settings?: { key: string; value: string }[]) => {
    const to: Destination = {
      channelId: "x",
      role: "POST",
      text: null,
      mediaId: null,
      withoutMedia: false,
      delayMinutes: 0,
    };
    return problems(post([to], { body }), moduleById, () => ({
      enabled: true,
      connected: true,
      settings,
    })).map(({ code, message }) => [code, message]);
  };

  it("is the short one unless the channel says longer", () => {
    for (const settings of [
      undefined,
      [],
      [{ key: "longPosts", value: "no" }],
    ]) {
      expect(withSettings(settings)).toStrictEqual([
        [
          "too-long",
          "X takes up to 280 characters, and this text has 281. Shorten it.",
        ],
      ]);
    }
  });

  it("is the long one where the channel was connected for it", () => {
    const settings = [{ key: "longPosts", value: "yes" }];
    expect(withSettings(settings)).toStrictEqual([]);
  });
});

describe("images in the text", () => {
  const copied = (list: string) => [
    "note",
    "image-copied",
    `The text has images from other servers: ${list}. Masthead copies each once the post is sent for review, and the copies go out.`,
  ];

  it("are noted, each once, as copies will be used", () => {
    const body =
      "![a](https://a.de/1.png)\n\n[![b][two]](https://a.de)\n\n![a](https://a.de/1.png)\n\n[two]: https://b.de/2.png";
    expect(found("blog", { body })).toStrictEqual([
      copied("https://a.de/1.png, https://b.de/2.png"),
    ]);
  });

  it("are noted in a place's own text too", () => {
    const to: Destination = {
      channelId: "blog",
      role: "MAIN",
      text: "![a](https://own.de/x.png)",
      mediaId: null,
      withoutMedia: false,
      delayMinutes: 0,
    };
    expect(
      problems(post([to]), moduleById, allOn).map(({ code }) => code),
    ).toStrictEqual(["image-copied"]);
  });

  it.each([
    "http://a.de/1.png",
    "/pictures/1.png",
    "1.png",
    "//a.de/1.png",
    "https://",
    "data:image/png;base64,AAAA",
    "attachment://v1:abc",
    "javascript:alert",
  ])("stop for %s", (address) => {
    expect(found("blog", { body: `![a](${address})` })).toStrictEqual([
      [
        "stop",
        "image-address",
        `An image in the text has no https address: ${address}. Use one that starts with https://, or take the image out.`,
      ],
    ]);
  });

  it("stop if there are more than Masthead copies", () => {
    const images = (count: number) =>
      Array.from({ length: count }, (_, n) => `![a](https://a.de/${n}.png)`);
    const stops = (count: number) =>
      found("blog", { body: images(count).join(" ") }).filter(
        ([level]) => level === "stop",
      );
    expect(stops(100)).toStrictEqual([]);
    expect(stops(101)).toStrictEqual([
      [
        "stop",
        "image-address",
        "The text has 101 images from other servers, and Masthead copies up to 100. Take some out.",
      ],
    ]);
  });

  it("stop if the places have more than that together", () => {
    const text = (from: number, count: number) =>
      Array.from(
        { length: count },
        (_, n) => `![a](https://a.de/${from + n}.png)`,
      ).join(" ");
    const place = (channelId: string, own: string): Destination => ({
      ...{ channelId, role: channelId === "blog" ? "MAIN" : "COPY" },
      ...{ text: own, mediaId: null, withoutMedia: false, delayMinutes: 0 },
    });
    const stops = (from: number) => {
      const both = [place("blog", text(0, 60)), place("dev", text(from, 60))];
      return problems(post(both), moduleById, allOn).filter(
        ({ level, code }) => level === "stop" && code === "image-address",
      );
    };
    // The same address is one image.
    expect(stops(40)).toEqual([]);
    expect(stops(41)).toEqual([
      {
        ...{ channelId: null, level: "stop", code: "image-address" },
        message:
          "The texts of this post have 101 images from other servers together, and Masthead copies up to 100 for each post. Take some out.",
      },
    ]);
  });

  it("stop if a copy can't take their place", () => {
    const body = "> ![a\n> cat](https://a.de/1.png)";
    expect(found("blog", { body })[0]).toStrictEqual([
      "stop",
      "image-address",
      "An image in the text can't be replaced by a copy: https://a.de/1.png. Write it in one line, and take it out of code blocks.",
    ]);
  });

  it("show a long address only in part", () => {
    const body = `![a](data:${a(500)})`;
    expect(found("blog", { body })[0]?.[2]).toContain(
      `data:${a(75)}…. Use one`,
    );
  });

  it.each([
    ["mailchimp", "Mailchimp"],
    ["buttondown", "Buttondown"],
  ])("are left out of an email by %s", (id, name) => {
    const body = "![a](https://a.de/1.png)";
    expect(found(id, { body })).toStrictEqual([
      [
        "note",
        "image-left-out",
        `${name} leaves images in the text out of the email and sends their descriptions: https://a.de/1.png. Write the descriptions so that they are enough.`,
      ],
    ]);
  });

  it.each([
    "`![a](http://a.de/1.png)`",
    "```\n![a](1.png)\n```",
    "\\![a](1.png)",
  ])("aren't what only looks like one: %j", (body) => {
    expect(found("blog", { body })).toStrictEqual([]);
  });

  it.each(["mailchimp", "buttondown"])(
    "never stop %s, which leaves them out anyway",
    (id) => {
      const body = "![a](http://a.de/1.png) ![b](2.png)";
      const codes = found(id, { body }).map(([level, code]) => [level, code]);
      expect(codes).toStrictEqual([["note", "image-left-out"]]);
    },
  );

  it("aren't what the page shows as part of an address", () => {
    for (const body of [
      "https://o.de/![a](https://a.de/1.png)",
      "https://o.de/![a](1.png)",
    ]) {
      expect(found("blog", { body })).toStrictEqual([]);
    }
  });

  it("don't matter to a short place", () => {
    expect(found("x", { body: "![a](1.png)" }, "POST")).toStrictEqual([]);
  });

  it("don't change how the text is shown afterwards", () => {
    found("blog", { body: "![a](javascript:x)" });
    expect(renderMarkdown("[a](javascript:x)").html).not.toContain("<a");
  });
});

it("checks a text of 100,000 characters for 15 channels fast", () => {
  const paragraph =
    "Some **bold** news of the #harbour, with a [link](https://a.de/n) and ![a](https://a.de/1.png).\n\n";
  const long = paragraph.repeat(1100).slice(0, 100_000);
  const ids = modules.map(({ id }) => id).slice(0, 15);
  const destinations = ids.map((id): Destination => ({
    channelId: id,
    role: id === "medium-import" ? "COPY" : moduleById(id)!.content.roles[0],
    text: null,
    mediaId: null,
    withoutMedia: false,
    delayMinutes: 0,
  }));
  let best = Infinity;
  for (let run = 0; run < 5; run++) {
    // Another text each time, so nothing is known from the run before.
    const state = post(destinations, {
      body: `${run} ${long}`,
      tags: ["harbour", "sunrise"],
    });
    const from = performance.now();
    problems(state, moduleById, allOn);
    best = Math.min(best, performance.now() - from);
  }
  // Well under 100 ms on an idle computer; the rest is room for a busy one.
  expect(best).toBeLessThan(300);
});

it("counts a Hashnode article as its piece writes it", () => {
  const { count } = moduleById("hashnode")!.content;
  expect(count("<b>")).toBe(6);
  expect(count("`<b>` and\r\n\r\n```\r\n<i>\r\n```")).toBe(26);
});
