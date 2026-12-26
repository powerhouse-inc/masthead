/**
 * AI without OpenRouter, for the tests: the tables in memory, OpenRouter's
 * lists of models as they once were, and a service that answers what the test
 * tells it to. A request that no test expects fails.
 */
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { AiDeps, AiPublication, AiSettings } from "./deps.js";
import { createKit } from "./kit.js";
import { AI_NAMESPACE, setUpAi, type AiDB } from "./tables.js";
import { LISTS } from "./testing-lists.js";

export const KEY = "sk-or-v1-secret";

export const DAILY: AiPublication = {
  id: "daily",
  name: "The Daily",
  tagline: "News from the harbour",
  language: "en",
  styleGuide: "Short sentences. No exclamation marks.",
};

export interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

type Answer = (sent: Sent) => Response | Promise<Response>;

/** What the model says, and what that cost. */
export const says =
  (answer: unknown, cost: number | null = 0.01, finish = "stop"): Answer =>
  () =>
    Response.json({
      choices: [
        {
          finish_reason: finish,
          message: {
            content:
              typeof answer === "string" ? answer : JSON.stringify(answer),
          },
        },
      ],
      usage: cost === null ? undefined : { cost },
    });

export const failsWith =
  (status: number, message = "no"): Answer =>
  () =>
    Response.json({ error: { code: status, message } }, { status });

export const breaksOff = (): Promise<Response> =>
  Promise.reject(new TypeError("fetch failed"));

export async function createTestAi() {
  const base = createTestRelationalDb();
  const db = await base.createNamespace<AiDB>(AI_NAMESPACE);
  await setUpAi(db);

  const sent: Sent[] = [];
  const lines: string[] = [];
  const saved: { name: string; file: Blob }[] = [];
  const answers: Answer[] = [];
  const settings: AiSettings = {
    textModel: null,
    imageModel: null,
    videoModel: null,
    monthlyBudgetUsd: 20,
  };
  const state = {
    now: new Date("2026-12-25T12:00:00.000Z"),
    key: { key: KEY, own: false } as { key: string; own: boolean } | null,
  };

  const deps: AiDeps = {
    db,
    fetch: async (url, init = {}) => {
      const path = (url as string).replace("https://openrouter.ai/api/v1", "");
      if (path in LISTS) {
        const list = path in ai.lists ? ai.lists[path] : LISTS[path];
        return list === undefined
          ? new Response("", { status: 500 })
          : Response.json(list);
      }
      const body = init.body as string | undefined;
      const request = {
        method: init.method ?? "GET",
        path,
        body: body ? (JSON.parse(body) as Record<string, unknown>) : {},
      };
      sent.push(request);
      const answer = ai.route?.(request) ?? answers.shift();
      if (!answer) throw new Error(`Nobody expected ${path}`);
      return answer(request);
    },
    now: () => state.now,
    key: () => Promise.resolve(state.key),
    settings: () => Promise.resolve(settings),
    serverBudgetUsd: 50,
    saveFile: (file, name) => {
      saved.push({ file, name });
      return Promise.resolve({ ref: `attachment://${saved.length}` });
    },
    log: (line) => lines.push(line),
  };

  const ai = {
    deps,
    db,
    /** Lists that say something else by now, or can't be read. */
    lists: {} as Record<string, unknown>,
    /** What the service answers to a request, instead of the next in order. */
    route: undefined as ((sent: Sent) => Answer) | undefined,
    /** What was sent to the service, apart from the lists. */
    sent,
    lines,
    saved,
    settings,
    state,
    /** As after a restart: only the tables are left. */
    kit: () => createKit(deps, {}),
    /** What the service answers next, in order. */
    answer: (...next: Answer[]) => answers.push(...next),
    later: (seconds: number) => {
      state.now = new Date(state.now.getTime() + seconds * 1000);
    },
    /** Every reservation, as [what it cost, or null, and its maximum]. */
    spends: async () =>
      (
        await db
          .selectFrom("spends")
          .selectAll()
          .orderBy("created_at")
          .orderBy("kind")
          .execute()
      ).map((row) => ({
        kind: row.kind,
        usd:
          row.actual_micros === null ? null : Number(row.actual_micros) / 1e6,
        maxUsd: Number(row.max_micros) / 1e6,
      })),
    /** Everything that is stored, as text, to search for what may not be. */
    stored: async () =>
      JSON.stringify([
        await db.selectFrom("spends").selectAll().execute(),
        await db.selectFrom("jobs").selectAll().execute(),
        await db.selectFrom("too_dear").selectAll().execute(),
      ]),
    clear: async () => {
      await db.deleteFrom("spends").execute();
      await db.deleteFrom("jobs").execute();
      await db.deleteFrom("too_dear").execute();
      await db.deleteFrom("last_lists").execute();
      for (const list of [sent, lines, saved, answers]) list.length = 0;
      Object.assign(settings, {
        textModel: null,
        imageModel: null,
        videoModel: null,
        monthlyBudgetUsd: 20,
      });
      state.now = new Date("2026-12-25T12:00:00.000Z");
      state.key = { key: KEY, own: false };
      ai.route = undefined;
      ai.lists = {};
    },
    destroy: () => base.destroy(),
  };
  return ai;
}
