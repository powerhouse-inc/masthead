/**
 * AI, once for the Switchboard: the tables, the AI functions with what they
 * need handed in, and the timer that moves videos on.
 */
import type { BaseSubgraph } from "@powerhousedao/reactor-api";
import type { IProcessorHostModule } from "@powerhousedao/reactor-browser";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { logFailure } from "../errors.js";
import { switchboard } from "../permissions/switchboard.js";
import { serverBudgetFrom } from "../ai/budget.js";
import type { AiSettings, Environment } from "../ai/deps.js";
import { POLL_MS, tick } from "../ai/jobs.js";
import { startAi, type Kit } from "../ai/kit.js";
import { AI_NAMESPACE, type AiDB } from "../ai/tables.js";
import { createSlots } from "./limits.js";
import { badSetting } from "./problems.js";
import { open } from "./secrets.js";
import { expireAnswers } from "./requests.js";
import { API_NAMESPACE, setUpApi, type ApiDB } from "./tables.js";

type Attachments = IProcessorHostModule["attachments"];

/** The part of the Switchboard's attachments that AI needs. */
export interface Files {
  upload: (input: {
    file: Blob;
    fileName: string;
    mimeType: string;
  }) => Promise<{ ref: string }>;
  download: (input: { ref: string; documentId: string }) => Promise<{
    header: { sizeBytes: number; mimeType: string };
    body: ReadableStream<Uint8Array>;
  }>;
}

export interface AiParts {
  /** Where the tables are. The Switchboard gives a subgraph its own. */
  relationalDb: Pick<IRelationalDb<unknown>, "createNamespace">;
  fetch: typeof fetch;
  now: () => Date;
  env: Environment;
  /** Nothing as long as the Switchboard hasn't handed them over. */
  files: () => Files | undefined;
  log: (line: string) => void;
}

export interface Runtime extends Pick<AiParts, "now" | "env" | "files"> {
  kit: Kit;
  db: IRelationalDb<ApiDB>;
  fetch: typeof fetch;
  /** The calls that are being made now, by publication, person and request. */
  running: Map<string, { hash: string; answer: Promise<unknown> }>;
  /** Limits what happens at once. */
  slots: ReturnType<typeof createSlots>;
  /** Images whose maker couldn't be stored, so that they can be opened. */
  unnoted: Set<string>;
  stop: () => Promise<void>;
}

interface Holder {
  files?: Files;
  given?: Partial<AiParts>;
  started?: Promise<Runtime>;
}

const STOP_MS = 5_000;

/** Kept on `globalThis`: processors and subgraphs may be separate bundles. */
const KEY = Symbol.for("masthead.ai");
const global = globalThis as { [KEY]?: Holder };
const holder = (global[KEY] ??= {});

/**
 * Takes the Switchboard's attachments, which work without a request. Only a
 * processor is given them.
 */
export function introduceFiles(client: Attachments | undefined): void {
  if (!client) return;
  type Ref = Parameters<Attachments["download"]>[0]["ref"];
  holder.files = {
    upload: (input) => client.upload(input),
    download: ({ ref, documentId }) =>
      client.download({ ref: ref as Ref, documentId }),
  };
}

/** What the tests put in place of the Switchboard's parts. */
export function provideAi(parts: Partial<AiParts> | undefined): void {
  holder.given = parts;
}

async function start(subgraph?: BaseSubgraph): Promise<Runtime> {
  const parts: AiParts = {
    relationalDb: subgraph?.relationalDb as IRelationalDb<unknown>,
    fetch: (url, init) => fetch(url, init),
    now: () => new Date(),
    env: process.env,
    files: () => holder.files,
    log: (line) => console.log(`[masthead] ${line}`),
    ...holder.given,
  };
  const { relationalDb, now, env, files, log } = parts;
  let serverBudgetUsd: number;
  try {
    serverBudgetUsd = serverBudgetFrom(env);
  } catch (error) {
    throw badSetting((error as Error).message);
  }
  const aiDb = await relationalDb.createNamespace<AiDB>(AI_NAMESPACE);
  const db = await relationalDb.createNamespace<ApiDB>(API_NAMESPACE);
  await setUpApi(db);
  const kit = await startAi(
    {
      db: aiDb,
      fetch: parts.fetch,
      now,
      log,
      serverBudgetUsd,
      async key(publicationId) {
        const own = await db
          .selectFrom("keys")
          .selectAll()
          .where("publication_id", "=", publicationId)
          .executeTakeFirst();
        // Never the server's in its place: that would be somebody else's money.
        if (own) return { key: open(own, publicationId, env), own: true };
        const server = env.OPENROUTER_API_KEY?.trim();
        return server ? { key: server, own: false } : null;
      },
      settings: publicationSettings,
      async saveFile(file, fileName) {
        const found = files();
        if (!found) throw new Error("There is no place for files yet");
        return found.upload({ file, fileName, mimeType: file.type });
      },
    },
    env,
  );
  const runtime: Runtime = {
    kit,
    db,
    fetch: parts.fetch,
    now,
    env,
    files,
    running: new Map(),
    slots: createSlots(),
    unnoted: new Set(),
    async stop() {
      clearInterval(timer);
      // Not for long: a stalled download takes minutes to give up.
      await Promise.race([
        Promise.all(rounds),
        new Promise((done) => setTimeout(done, STOP_MS).unref()),
      ]);
    },
  };
  // A round doesn't wait for the one before it: one stalled download mustn't
  // hold up everybody's videos.
  const rounds = new Set<Promise<void>>();
  const move = () => {
    const round = advance(runtime);
    rounds.add(round);
    void round.finally(() => rounds.delete(round));
  };
  const timer = setInterval(move, POLL_MS);
  timer.unref();
  // Also right after a restart.
  move();
  return runtime;
}

/** As the publication's document says now, read as the Switchboard. */
async function publicationSettings(publicationId: string): Promise<AiSettings> {
  const document = await switchboard().client.read.get(publicationId);
  return (document.state as unknown as { global: AiSettings }).global;
}

/** What time alone does: videos are asked about, and old answers go. */
async function advance({ kit, db, now, files }: Runtime): Promise<void> {
  try {
    await expireAnswers(db, now());
    // A finished video that couldn't be saved would count as a try.
    if (files()) await tick(kit);
  } catch (error) {
    logFailure("AI couldn't move on", error);
  }
}

/** The one of this Switchboard, started if it isn't yet. */
export function aiRuntime(subgraph?: BaseSubgraph): Promise<Runtime> {
  if (!holder.started) {
    const started = start(subgraph);
    holder.started = started;
    // The next call tries again.
    started.catch(() => {
      if (holder.started === started) holder.started = undefined;
    });
  }
  return holder.started;
}

/** Ends the timer, and forgets the tables' handles. */
export async function stopAiApi(): Promise<void> {
  const { started } = holder;
  holder.started = undefined;
  const runtime = await started?.catch(() => undefined);
  await runtime?.stop();
}

/** Once, what the timer does. For the tests. */
export async function tickNow(): Promise<void> {
  await advance(await aiRuntime());
}
