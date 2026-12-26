/**
 * `problems` runs at every key press, so no text may make it hang: here are long
 * runs of every sign that one of its patterns or loops treats specially.
 */
import type { SourceOf } from "document-model";
import type { PostState } from "../document-models/post/v1/definition.js";
import { modules, moduleById } from "../integrations/registry.js";
import { problems } from "./compose.js";

type State = SourceOf<typeof PostState>;

const post = (text: string): State => ({
  publicationId: "publication-1",
  driveId: "drive-1",
  author: { id: "ada" },
  createdAt: null,
  updatedAt: null,
  status: "DRAFT",
  title: text,
  slug: null,
  excerpt: text,
  body: text,
  tags: [text, "harbour"],
  brief: "",
  aiAssisted: false,
  media: [],
  removedMediaIds: [],
  coverId: null,
  // Posts of their own where offered, as those read the body.
  destinations: modules.map(({ id, content }) => ({
    channelId: id,
    role: content.roles.includes("POST") ? "POST" : content.roles.at(-1)!,
    text: null,
    mediaId: null,
    withoutMedia: false,
    delayMinutes: 0,
  })),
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
});

const SIGNS = [
  ...")]}([{.,;:!?\"'#＃@*_~`|<>-+=\\/&%$^ ".split(""),
  ...["\t", "\n", "\r\n", "\0", "\u00a0", "“", "。", "（", "👋", "ü", "a"],
  ...["{link}", "{{", "![", "](", "**", "~~", "||", "a.", "#a ", "@a@b "],
  ...["https://", "- ", "> ", "1. ", "a)", "(a", "&amp;", "-a", ".a"],
  // Many short lines and blocks, with what Hashnode rewrites.
  ...["<\n\n", "a <b>\n\n", "<\n", "| < |\n", "- <\n", "`<` <\n\n"],
];

const on = () => ({ enabled: true, connected: true });

describe("problems stays fast", () => {
  it.each(SIGNS)("over 100,000 of %j", (sign) => {
    const run = sign.repeat(Math.ceil(100_000 / sign.length));
    for (const start of ["", "#", "https://a.de/"]) {
      const state = post(`${start}${run}a`);
      const from = performance.now();
      problems(state, moduleById, on);
      // Far more than it takes, for a busy computer. A pattern that goes back
      // over the run for each sign of it takes many times as long.
      expect(performance.now() - from).toBeLessThan(5_000);
    }
  });
});

it("counts an ordinary long article for Hashnode fast", () => {
  const section =
    "## A heading\n\nSome *news* from the harbour, where 3 < 4 and <b>old</b> signs stay.\n\n- one <i>\n- two\n\n```ts\nconst a: Array<string> = [];\n```\n\nA line with `<code>` and [a link](https://a.de/n).\n\n> Quoted <q>\n\n| a | b |\n|---|---|\n| < | 2 |\n\n";
  const article = section.repeat(400).slice(0, 90_000);
  const { count } = moduleById("hashnode")!.content;
  let best = Infinity;
  for (let run = 0; run < 5; run++) {
    const from = performance.now();
    count(`${run} ${article}`);
    best = Math.min(best, performance.now() - from);
  }
  // About 50 ms at most on a quiet computer; the rest is room for a busy one.
  expect(best).toBeLessThan(250);
});
