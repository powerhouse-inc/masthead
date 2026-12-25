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
