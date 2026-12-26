/**
 * The AI calls of the API, for the tests: the newsroom of `../testing.ts`, the
 * fake OpenRouter of the AI functions, tables in memory and files in a map.
 */
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { createHash, randomUUID } from "node:crypto";
import { Post } from "../../../document-models/post/index.js";
import { AI_NAMESPACE } from "../ai/tables.js";
import { createTestAi, KEY } from "../ai/testing.js";
import { createNewsroom, PEOPLE } from "../testing.js";
import { MASTER_KEY } from "./problems.js";
import { aiRuntime, provideAi, stopAiApi, type Files } from "./runtime.js";
import { API_NAMESPACE } from "./tables.js";

export { breaksOff, failsWith, KEY, says } from "../ai/testing.js";

export const MASTER = "a master key of the Switchboard";

const PNG = Buffer.alloc(64);
PNG.write("89504e470d0a1a0a0000000d494844520000038000000460", "hex");
export const MP4 = Buffer.from(
  "0000002066747970" + "69736f6d".repeat(8),
  "hex",
);

/** An answer of the image endpoint. */
export const image =
  (cost: number | null = 0.04, file: Buffer = PNG) =>
  () =>
    Response.json({
      data: [{ b64_json: file.toString("base64"), media_type: "image/png" }],
      ...(cost !== null && { usage: { cost } }),
    });
export { PNG };

export const started = () =>
  Response.json({ id: "remote-1", status: "pending" }, { status: 202 });
export const completed = () =>
  Response.json({
    id: "remote-1",
    status: "completed",
    usage: { cost: 0.5076 },
  });
export const film = () => new Response(MP4);

/** A new id, as the page chooses one for each call. */
export const request = () => randomUUID();

function memoryFiles() {
  const kept = new Map<string, Blob>();
  const files: Files = {
    async upload({ file }) {
      const bytes = Buffer.from(await file.arrayBuffer());
      const hash = createHash("sha256").update(bytes).digest("hex");
      const ref = `attachment://v1:${hash}`;
      kept.set(ref, file);
      return { ref };
    },
    async download({ ref }) {
      const file = kept.get(ref);
      if (!file) throw new Error("no such file");
      await store.held;
      return {
        header: { sizeBytes: file.size, mimeType: file.type },
        body: file.stream(),
      };
    },
  };
  /** Downloads wait for this. */
  const store = { files, kept, held: Promise.resolve() };
  return store;
}

export async function createTestAiApi() {
  const service = await createTestAi();
  let base = createTestRelationalDb();
  const lines: string[] = [];
  const env: Record<string, string | undefined> = {};
  const store = memoryFiles();
  /** The key that each request to the service came with. */
  const authorizations: (string | null)[] = [];
  let room: Awaited<ReturnType<typeof createNewsroom>>;

  const provide = () =>
    provideAi({
      relationalDb: base,
      fetch: (url, init) => {
        const headers = new Headers(init?.headers);
        if (headers.has("authorization")) {
          authorizations.push(headers.get("authorization"));
        }
        return service.deps.fetch(url, init);
      },
      now: service.deps.now,
      env,
      files: () => (test.hasFiles ? store.files : undefined),
      log: (line) => lines.push(line),
    });

  const rows = async (namespace: string, table: string) => {
    // It makes the tables.
    await aiRuntime();
    const db = await base.createNamespace<Record<string, object>>(namespace);
    return db.selectFrom(table).selectAll().execute();
  };

  const test = {
    hasFiles: true,
    authorizations,
    service,
    env,
    lines,
    kept: store.kept,
    /** Lets no download go on until the result is called. */
    holdDownloads() {
      let release = () => {};
      store.held = new Promise<void>((done) => (release = done));
      return () => release();
    },
    get api() {
      return room.api;
    },
    get driveId() {
      return room.driveId;
    },
    get db() {
      return base;
    },

    /** A fresh newsroom, with nothing spent. */
    async clear() {
      await stopAiApi();
      await base.destroy();
      base = createTestRelationalDb();
      await service.clear();
      lines.length = 0;
      authorizations.length = 0;
      test.hasFiles = true;
      store.kept.clear();
      for (const name of Object.keys(env)) delete env[name];
      env.OPENROUTER_API_KEY = KEY;
      env[MASTER_KEY] = MASTER;
      provide();
      room = await createNewsroom();
    },

    /** As after a restart of the Switchboard: only the tables are left. */
    async restart() {
      await stopAiApi();
      provide();
    },

    /** A call of the API by a person, in the newsroom's drive. */
    run: <T = Record<string, unknown>>(
      name: string,
      args: object = {},
      person: string | undefined = PEOPLE.admin,
    ) => room.api.run<T>(name, { driveId: room.driveId, ...args }, person),

    publicationId: () =>
      room.api.documents("masthead/publication", room.driveId)[0].header.id,

    /** A post of the publication in its drive. */
    addPost(media: { ref: string; mimeType: string }[] = []): string {
      const post = Post.utils.createDocument();
      const global = post.state.global as unknown as Record<string, unknown>;
      global.publicationId = test.publicationId();
      global.media = media.map((one, index) => ({
        id: `media-${index}`,
        kind: "IMAGE",
        alt: "",
        bytes: 64,
        width: null,
        height: null,
        seconds: null,
        aiGenerated: true,
        ...one,
      }));
      room.api.addDocument(room.driveId, post);
      return post.header.id;
    },

    /** What was reserved and paid, one row each. */
    spends: () => rows(AI_NAMESPACE, "spends"),
    jobs: () =>
      rows(AI_NAMESPACE, "jobs") as Promise<
        { state: string; file_ref: string | null }[]
      >,

    /** Everything that the tables hold, to search for what may not be. */
    stored: async () =>
      JSON.stringify(
        await Promise.all([
          ...["spends", "jobs", "too_dear"].map((t) => rows(AI_NAMESPACE, t)),
          ...["keys", "requests", "files"].map((t) => rows(API_NAMESPACE, t)),
        ]),
      ),

    async destroy() {
      await stopAiApi();
      provideAi(undefined);
      await base.destroy();
      await service.destroy();
    },
  };
  return test;
}
