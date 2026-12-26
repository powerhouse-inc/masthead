/**
 * Posts with everything in them that a platform may take differently: signs that
 * format, templates, addresses, names, tags and spaces. For comparing what the
 * previews show with what the pieces send. The same seed gives the same post.
 */
import type { IntegrationModule } from "../../../integrations/types.js";
import type { Destination, PostState } from "../lib/newsroom.js";
import { dice, type Dice } from "./random-newsroom.js";
import { sampleNewsroom } from "./sample.js";

const BLANK = sampleNewsroom().snapshot().posts[0].state;
export const MAIN_LINK = "https://putright.example/the-post?a=1&b=2";

const WORDS = [
  "kettle",
  "Ünter",
  "it’s",
  "42",
  "50%",
  "漢字の",
  "🔧",
  "👩‍🔧",
  "don't",
  "a*b*c",
  "snake_case_word",
  "C#",
  "#repair",
  "#zweiWörter,",
  "#42",
  "@anna",
  "@anna@social.example",
  "anna@example.com",
  "https://example.com/a_b_(c).",
  "https://example.com/?q=1&x=<y>",
  "www.example.com.",
  "example.com",
  "<b>bold</b>",
  "&amp;",
  "{{ name }}",
  "{% if x %}",
  "*|FNAME|*",
  "[gallery]",
  "\\*",
  "~~old~~",
  "||hush||",
  "`x|y`",
  "1. one",
  "->",
  "…",
  '"quoted"',
];
const TAGS = [
  "repair",
  "C#",
  "C++",
  "#kettle",
  "zwei Wörter",
  "Repair",
  "a very long tag that no platform can take as it is written here",
  "🔧",
  "  kitchen ",
  "design",
  "tools",
];

const inWords = ({ pick, upTo, chance }: Dice, most: number, link = false) => {
  const words = Array.from({ length: 1 + upTo(most) }, () => pick(WORDS));
  if (link) words.splice(upTo(words.length), 0, "{link}");
  return words.reduce(
    (text, word) => `${text}${chance(0.08) ? "  " : " "}${word}`,
  );
};

/** The Markdown of an article, block by block. */
function article(random: Dice, link: boolean): string {
  const { pick, upTo } = random;
  const line = (most = 14) => inWords(random, most, link && random.chance(0.3));
  const block = () =>
    pick([
      () => line(),
      () => line(),
      () => `${"#".repeat(1 + upTo(4))} ${line(5)}`,
      () => `- ${line(6)}\n- ${line(6)}\n  - ${line(4)}`,
      () => `1. ${line(6)}\n2. ${line(6)}`,
      () => `> ${line()}`,
      () => `\`\`\`\n${line()}\n  ${line()}\n\`\`\``,
      () => `| a | b |\n| --- | --- |\n| ${upTo(9)} | kettle |`,
      () => `![A press, from the side](https://example.com/${upTo(99)}.png)`,
      () => `Look ![](https://example.com/x.png) here`,
      () =>
        `[the ${pick(["post", "shop"])}](https://example.com/shop) ${line()}`,
      () => (link ? "[the post]({link}) and more" : "**All** _of_ it"),
      () => "---",
      () => "https://example.com/alone",
    ])();
  return Array.from({ length: 1 + upTo(6) }, block).join("\n\n");
}

export interface RandomPost {
  state: PostState;
  place: Destination;
}

/** A post that goes to this place, among others. */
export function randomPost(
  seed: number,
  { id, content }: IntegrationModule,
): RandomPost {
  const random = dice(seed);
  const { pick, chance, upTo, some } = random;
  const role = pick(content.roles);
  const points = role === "TEASER" || role === "COPY";
  const isShort = content.shape === "short" || role === "TEASER";
  const kinds = [
    ...(content.image.use === "none" ? [] : ["IMAGE" as const]),
    ...(content.video.use === "none" ? [] : ["VIDEO" as const]),
  ];
  const kind = chance(0.7) && kinds.length > 0 ? pick(kinds) : null;
  const media: PostState["media"] =
    kind === null
      ? []
      : [
          {
            id: "file",
            ref: "attachment://v1:file",
            kind,
            alt: pick(["A press", 'A "quoted" <press> & more', "漢字"]),
            mimeType: kind === "IMAGE" ? "image/png" : "video/mp4",
            bytes: 28,
            width: 1200,
            height: 900,
            seconds: kind === "VIDEO" ? 20 : null,
            aiGenerated: chance(0.4),
          },
        ];
  const text = () => {
    // Some are longer than what a place shows at first.
    const most = chance(0.3) ? 60 : 6;
    return Array.from({ length: 1 + upTo(3) }, (_, index) =>
      inWords(random, most, points && index === 0),
    ).join(pick(["\n", "\n\n", "\n\n\n"]));
  };
  const place: Destination = {
    channelId: id,
    role,
    delayMinutes: 0,
    text: isShort
      ? role === "TEASER" && chance(0.2)
        ? null
        : text()
      : chance(0.4)
        ? article(random, points)
        : null,
    mediaId: null,
    withoutMedia: chance(0.15),
  };
  const main: Destination = {
    ...place,
    channelId: "main",
    role: "MAIN",
    text: null,
  };
  const state: PostState = {
    ...BLANK,
    title: pick([
      "Why your kettle has no screws",
      '  Spaces   and "quotes" & <signs>  ',
      "Zwei Wörter, 漢字 and more",
      "A long title that goes on and on, ".repeat(8),
    ]),
    slug: "the-post",
    excerpt: pick([
      "",
      "In short: glue.",
      "  Two\nlines & <signs>  ",
      "A long summary that goes on. ".repeat(12),
    ]),
    body: article(random, points),
    tags: some(TAGS, 0.45),
    media,
    coverId: media.length > 0 ? "file" : null,
    destinations: points ? [main, place] : [place],
    deliveries: [],
  };
  return { state, place };
}
