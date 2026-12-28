/**
 * An OpenRouter that answers by itself, for the API in the promises: with what
 * each question asks for, at the same price each time. No request leaves.
 */
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { createHash } from "node:crypto";
import {
  createTestAi,
  says,
  type Sent,
} from "../../../../subgraphs/masthead-api/ai/testing.js";
import {
  provideAi,
  stopAiApi,
  tickNow,
} from "../../../../subgraphs/masthead-api/ai-api/runtime.js";
import {
  completed,
  film,
  image,
  KEY,
  started,
} from "../../../../subgraphs/masthead-api/ai-api/testing.js";

const TEASERS = Array.from({ length: 4 }, (_, index) => ({
  channel: index + 1,
  text: `The gulls are back, for the ${["first", "second", "third", "fourth"][index]} time this week: {link}`,
}));

/** By the form that a question asks its answer in. */
const ANSWERS: [form: string, answer: object][] = [
  [
    '{"ideas":',
    { ideas: [{ title: "Who feeds them?", brief: "Ask at the quay." }] },
  ],
  [
    '{"title":',
    {
      ...{ title: "The gulls are back", text: "They came with the wind." },
      ...{ excerpt: "After three winters.", tags: ["gulls"] },
    },
  ],
  ['{"teasers":', { teasers: TEASERS }],
  [
    '{"remarks":',
    { remarks: [{ quote: "nobody has counted them", remark: "Says who?" }] },
  ],
  ['{"prompt":', { prompt: "Two gulls on a pier" }],
  ['{"text":', { text: "They are back." }],
];

function answerTo({ method, path, body }: Sent) {
  if (path === "/images") return image();
  if (path === "/videos" && method === "POST") return started;
  if (path.includes("/content")) return film;
  if (path.startsWith("/videos/")) return completed;
  const { messages } = body as { messages: { content: string }[] };
  const asked = messages.map(({ content }) => content).join("\n");
  const found = ANSWERS.find(([form]) => asked.includes(form));
  if (!found) throw new Error("Nobody expected this question");
  return says(found[1]);
}

type Kept = Map<string, { type: string; bytes?: Blob }>;

/** Its images and videos go to where the Switchboard keeps its files. */
export async function pretendAi(files: Kept) {
  const service = await createTestAi();
  service.route = answerTo;
  const base = createTestRelationalDb();
  let ahead = 0;
  provideAi({
    relationalDb: base,
    fetch: service.deps.fetch,
    now: () => new Date(Date.now() + ahead),
    env: { OPENROUTER_API_KEY: KEY },
    files: () => ({
      async upload({ file }) {
        const bytes = Buffer.from(await file.arrayBuffer());
        const hash = createHash("sha256").update(bytes).digest("hex");
        files.set(hash, { type: file.type, bytes: file });
        return { ref: `attachment://v1:${hash}` };
      },
      download({ ref }) {
        const file = files.get(ref.split(":").at(-1)!)?.bytes;
        if (!file) return Promise.reject(new Error("no such file"));
        const header = { sizeBytes: file.size, mimeType: file.type };
        return Promise.resolve({ header, body: file.stream() });
      },
    }),
    log: () => undefined,
  });
  return {
    async finishVideos() {
      ahead += 10 * 60_000;
      await tickNow();
    },
    async stop() {
      await stopAiApi();
      provideAi(undefined);
      await base.destroy();
      await service.destroy();
    },
  };
}
