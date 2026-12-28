/** A real Switchboard with Masthead's built package, in a copy of the project. */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import type { Person } from "./renown.js";

const PROJECT = join(import.meta.dirname, "..", "..");
const CLI = "node_modules/@powerhousedao/ph-cli/dist/cli.mjs";

/** What a build makes, and what belongs to this checkout only. */
const LEFT_OUT = new Set([
  ...["node_modules", ".git", ".ph", "dist", "coverage"],
  ...[".claude", ".superpowers", "scripts"],
]);

export const sleep = (ms: number) =>
  new Promise<void>((go) => {
    setTimeout(go, ms);
  });

/**
 * For everything that this starts: nothing of it leaves the computer. The
 * Switchboard also loads code from the registry, in a thread that the guard
 * doesn't reach, so nobody answers at the registry's address.
 */
const inside = (folder: string) => ({
  PH_REGISTRY_URL: "http://127.0.0.1:9",
  NODE_OPTIONS: ["no-way-out.ts", "clock.ts"]
    .map((name) => `--import=${new URL(name, import.meta.url).href}`)
    .join(" "),
  MASTHEAD_OUTSIDE_LOG: join(folder, "outside.log"),
});

/** The names under which the copy offers the piece of `stranger.ts`. */
export const STRANGERS = ["@sam/evil", "@activepieces/piece-code"];

/** Copies the project, with `trial.ts` and `stranger.ts`, and builds it. */
export function makeCopy(
  folder: string,
  version: string,
  /** Changes the copy, by the path of a file. */
  changes: Record<string, (text: string) => string> = {},
): string {
  const copy = join(folder, "project");
  if (!existsSync(copy)) {
    cpSync(PROJECT, copy, {
      recursive: true,
      filter: (source) => source === PROJECT || !LEFT_OUT.has(basename(source)),
    });
    // Its own, and no link to ours: the build may write there.
    cpSync(join(PROJECT, "node_modules"), join(copy, "node_modules"), {
      recursive: true,
      verbatimSymlinks: true,
    });
    const add = (from: string, to: string) => {
      mkdirSync(join(copy, to));
      cpSync(join(import.meta.dirname, from), join(copy, to, "index.ts"));
    };
    add("trial.ts", "subgraphs/engine-trial");
    add("stranger.ts", "pieces/stranger");
    const entry = "dist/node/pieces/stranger/index.mjs";
    const entries = STRANGERS.map((name) => ({ name, entry }));
    changes = {
      "subgraphs/index.ts": (text) =>
        `${text}export * as EngineTrialSubgraph from "./engine-trial/index.js";\n`,
      "pieces/index.ts": (text) =>
        text.replace(/^\];$/m, `...${JSON.stringify(entries)}];`),
      ...changes,
    };
  }
  const file = join(copy, "package.json");
  const manifest = JSON.parse(readFileSync(file, "utf8")) as object;
  writeFileSync(file, JSON.stringify({ ...manifest, version }, null, 2));
  for (const [name, change] of Object.entries(changes)) {
    const file = join(copy, name);
    const text = readFileSync(file, "utf8");
    const changed = change(text);
    if (changed === text) throw new Error(`Nothing has changed in ${name}`);
    writeFileSync(file, changed);
  }
  execFileSync("node", [CLI, "build"], {
    cwd: copy,
    stdio: "pipe",
    // The packages are as they are, and pnpm would ask the registry for them.
    env: {
      ...process.env,
      ...inside(folder),
      pnpm_config_verify_deps_before_run: "false",
    },
  });
  return copy;
}

export type Switchboard = Awaited<ReturnType<typeof startSwitchboard>>;

export async function startSwitchboard(options: {
  copy: string;
  /** Where its data, its log and the orders for the trial are. */
  folder: string;
  port: number;
  env: Record<string, string>;
}) {
  const { copy, folder, port, env } = options;
  const log = join(folder, "switchboard.log");
  const orders = join(folder, "orders");
  mkdirSync(orders, { recursive: true });
  const child: ChildProcess = spawn(
    "node",
    [CLI, "run", "switchboard", "--port", String(port), "--strictPort"],
    {
      cwd: copy,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: folder,
        ...inside(folder),
        PH_USER_DATA_DIR: join(folder, "data"),
        PH_NO_DOTENV: "1",
        MASTHEAD_TRIAL_FOLDER: orders,
        PH_WORKFLOWS_EGRESS_ALLOW_ADDRESSES: "127.0.0.1",
        // So that it takes its workflows back at once after a crash.
        PH_WORKFLOWS_SINGLETON_OWNER: "masthead-test",
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
      // With a process group of its own, which ends as a whole.
      detached: true,
    },
  );
  for (const output of [child.stdout, child.stderr]) {
    output?.on("data", (text: Buffer) => appendFileSync(log, text));
  }

  async function gql<T = Record<string, unknown>>(
    subgraph: string,
    query: string,
    variables: object = {},
    person?: Person,
  ): Promise<{
    data?: T | null;
    errors?: { message: string; extensions?: { code?: string } }[];
  }> {
    const url = `http://127.0.0.1:${port}/graphql/${subgraph}`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(person && { authorization: `Bearer ${await person.token()}` }),
      },
      body: JSON.stringify({ query, variables }),
    });
    const answer = (await response.json()) as object;
    appendFileSync(join(folder, "answers.log"), `${JSON.stringify(answer)}\n`);
    return answer;
  }

  /** How many megabytes the process has, as the computer sees it. */
  const memory = () => {
    const status = readFileSync(`/proc/${child.pid}/status`, "utf8");
    return Number(/VmRSS:\s+(\d+)/.exec(status)?.[1]) / 1024;
  };

  /** What a path of the Switchboard answers, with nobody signed in. */
  const get = (path: string, options: RequestInit = {}) =>
    fetch(`http://127.0.0.1:${port}${path}`, options);

  /** Uploads a file as the app does, and gives its reference. */
  async function upload(
    person: Person,
    bytes: Uint8Array<ArrayBuffer>,
    mimeType: string,
  ): Promise<string> {
    const url = `http://127.0.0.1:${port}/attachments/reservations`;
    const ask = async (
      [method, path, type]: [string, string, string],
      body: BodyInit,
    ) => {
      const authorization = `Bearer ${await person.token()}`;
      const headers = { "content-type": type, authorization };
      const response = await fetch(url + path, { method, headers, body });
      const text = await response.text();
      if (!response.ok) throw new Error(`${response.status}: ${text}`);
      return JSON.parse(text) as { reservationId: string; ref: string };
    };
    const { reservationId } = await ask(
      ["POST", "", "application/json"],
      JSON.stringify({ mimeType, fileName: "cover", extension: null }),
    );
    const { ref } = await ask(
      ["PUT", `/${reservationId}`, "application/octet-stream"],
      bytes,
    );
    return ref;
  }

  /** Has the trial do something, from its timer. */
  let count = 0;
  async function order<T>(what: string, order: object = {}): Promise<T> {
    const name = `${Date.now()}-${count++}`;
    const file = join(orders, `${name}.order.json`);
    writeFileSync(`${file}.new`, JSON.stringify({ what, ...order }));
    renameSync(`${file}.new`, file);
    const answered = join(orders, `${name}.answer.json`);
    while (!existsSync(answered)) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error("The Switchboard is gone");
      }
      await sleep(50);
    }
    const answer = JSON.parse(readFileSync(answered, "utf8")) as {
      result?: T;
      error?: string;
    };
    if (answer.error) throw new Error(answer.error);
    return answer.result as T;
  }

  async function stop(signal: "SIGTERM" | "SIGKILL" = "SIGTERM") {
    const { pid } = child;
    if (!pid || child.exitCode !== null || child.signalCode !== null) return;
    const over = new Promise((go) => child.once("exit", go));
    // Only the Switchboard itself: a piece runs in a process of its own.
    process.kill(pid, signal);
    await over;
  }

  /** Ends whatever is left of it. */
  function clear() {
    try {
      if (child.pid) process.kill(-child.pid, "SIGKILL");
    } catch {
      // Nothing is left.
    }
  }

  const hasEngine = env.PH_WORKFLOWS_ENABLED !== "false";
  const isReady = async () => {
    const { data } = await gql<{
      mastheadFeatures: { ready: boolean; workflows: boolean };
    }>("masthead-api", "{ mastheadFeatures { ready workflows } }");
    const { ready, workflows } = data?.mastheadFeatures ?? {};
    return ready && (workflows || !hasEngine);
  };
  for (let tries = 0; !(await isReady().catch(() => false)); tries++) {
    if (child.exitCode !== null || tries > 480) {
      clear();
      throw new Error(`The Switchboard didn't start. Look at ${log}`);
    }
    await sleep(250);
  }
  return { gql, get, memory, upload, order, stop, clear };
}
