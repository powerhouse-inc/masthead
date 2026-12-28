/**
 * Masthead for real on this computer, without accounts:
 *
 *     pnpm local
 *
 * It starts a Switchboard with the package as it is built, a built Connect, and
 * a stand-in for Renown with three people. All of it listens on this computer
 * only and asks nobody outside. What it keeps is in `.ph/local/`: delete that
 * folder to begin afresh. `MASTHEAD_LOCAL_PORT` moves the three ports.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  cpSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { addressOf, startRenown } from "../test-engine/renown.js";
import {
  createOnce,
  formOf,
  html,
  isHere,
  signInPage,
} from "./sign-in-page.js";

const PROJECT = join(import.meta.dirname, "..", "..");
const CLI = "node_modules/@powerhousedao/ph-cli/dist/cli.mjs";
const FOLDER = join(PROJECT, ".ph", "local");
const BUILT = join(PROJECT, ".ph", "connect-build", "dist");
const SERVED = join(FOLDER, "connect");

const PORT = Number(process.env.MASTHEAD_LOCAL_PORT ?? 6790);
const connect = `http://localhost:${PORT}`;
const switchboard = `http://localhost:${PORT + 1}`;
/**
 * What the Switchboard says that its public address is. Teasers and links only go
 * out with https, so a name that nobody has shows how that looks.
 */
const publicUrl = process.env.MASTHEAD_LOCAL_PUBLIC_URL ?? switchboard;
const NAMES = ["Ada", "Eli", "Bo"];
const people = NAMES.map((name) => ({
  name,
  address: addressOf(name.toLowerCase()),
}));

const loading = (module: string) =>
  `--import=${new URL(module, import.meta.url).href}`;

/** For all that this starts: nobody outside is asked, and nobody can ask. */
const env = {
  ...process.env,
  // Vite, which runs this file, calls all it does development.
  NODE_ENV: undefined,
  PH_REGISTRY_URL: "http://127.0.0.1:9",
  NODE_OPTIONS: `${loading("../test-engine/no-way-out.ts")} ${loading("./only-here.ts")}`,
  MASTHEAD_OUTSIDE_LOG: join(FOLDER, "outside.log"),
  PH_NO_DOTENV: "1",
  // The packages are as they are, and pnpm would ask the registry for them.
  pnpm_config_verify_deps_before_run: "false",
};

const sleep = (ms: number) => new Promise((go) => setTimeout(go, ms));

/** When something was last changed from which the package is built. */
function changedAt(path: string): number {
  const about = statSync(path);
  if (!about.isDirectory()) return about.mtimeMs;
  const inside = readdirSync(path)
    .filter((name) => !name.endsWith(".test.ts"))
    .map((name) => changedAt(join(path, name)));
  return Math.max(about.mtimeMs, ...inside);
}
const SOURCES = [
  ...["document-models", "editors", "hosts", "integrations", "lib", "pieces"],
  ...["processors", "subgraphs", "index.ts", "package.json", "style.css"],
  ...["powerhouse.config.json", "powerhouse.manifest.json", "pnpm-lock.yaml"],
].map((name) => join(PROJECT, name));

function build() {
  const stamp = join(FOLDER, "built");
  const newest = Math.max(...SOURCES.map(changedAt));
  const isThere = existsSync(BUILT) && existsSync(join(PROJECT, "dist"));
  if (isThere && existsSync(stamp) && statSync(stamp).mtimeMs > newest) return;
  console.log("Building Masthead and Connect. That takes a minute.");
  try {
    execFileSync("node", [CLI, "run", "connect", "build"], {
      ...{ cwd: PROJECT, env, stdio: "pipe" },
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    const { stdout, stderr } = error as { stdout: Buffer; stderr: Buffer };
    console.error(Buffer.concat([stdout, stderr]).toString().slice(-4000));
    process.exit(1);
  }
  writeFileSync(stamp, "");
}

/** A Connect that signs people in here, and opens the Switchboard's drive. */
function configure() {
  rmSync(SERVED, { recursive: true, force: true });
  cpSync(BUILT, SERVED, { recursive: true });
  const file = join(SERVED, "powerhouse.config.json");
  const config = JSON.parse(readFileSync(file, "utf8")) as {
    connect: Record<string, object>;
  };
  const { app, drives, renown } = config.connect;
  Object.assign(app, { cookieBanner: false });
  Object.assign(renown, { url: `http://localhost:${PORT + 2}` });
  const start = { url: `${switchboard}/d/start`, name: "Masthead", icon: null };
  Object.assign(drives, { defaultDrives: [start] });
  Object.assign(config, { packageRegistryUrl: null });
  writeFileSync(file, JSON.stringify(config, null, 2));
  // Connect looks for people's pictures elsewhere, and nobody is asked here.
  const shell = join(SERVED, "index.html");
  const only =
    "connect-src 'self' http://localhost:* ws://localhost:* blob: data:";
  const rule = `<meta http-equiv="Content-Security-Policy" content="${only}">`;
  const text = readFileSync(shell, "utf8");
  writeFileSync(shell, text.replace("<head>", `<head>${rule}`));
}

/** What Connect shows of somebody. */
async function profileFor(request: AsyncIterable<Buffer>): Promise<object> {
  const parts = await Array.fromAsync(request);
  const { ethAddress = "" } = JSON.parse(Buffer.concat(parts).toString()) as {
    ethAddress?: string;
  };
  const id = ethAddress.toLowerCase();
  const who = people.find(({ address }) => address === id);
  if (!who) return { profile: null };
  const about = { username: who.name, ethAddress: id, userImage: null };
  return { profile: { documentId: `profile-${who.name}`, ...about } };
}

const children: ChildProcess[] = [];
let isStopping = false;

function run(name: string, args: string[], more: Record<string, string> = {}) {
  const child = spawn("node", [CLI, ...args], {
    ...{ cwd: PROJECT, env: { ...env, ...more } },
    stdio: ["ignore", "pipe", "pipe"],
    // Of its own, so that Ctrl+C reaches it only through us.
    detached: true,
  });
  const log = createWriteStream(join(FOLDER, `${name}.log`));
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  child.once("exit", () => {
    if (isStopping) return;
    console.error(`The ${name} has stopped. Look at .ph/local/${name}.log.`);
    void stop(1);
  });
  children.push(child);
}

async function stop(code: number) {
  if (isStopping) return;
  isStopping = true;
  await Promise.all(
    children.map(async (child) => {
      const { pid } = child;
      if (!pid || child.exitCode !== null || child.signalCode !== null) return;
      const over = new Promise((go) => child.once("exit", go));
      process.kill(pid, "SIGTERM");
      await Promise.race([over, sleep(15_000)]);
      try {
        // Whatever it has started and left.
        process.kill(-pid, "SIGKILL");
      } catch {
        // Nothing is left.
      }
    }),
  );
  await renown.stop();
  process.exit(code);
}

async function until(isIt: () => Promise<boolean>) {
  while (!(await isIt().catch(() => false))) await sleep(300);
}
async function isReady() {
  const response = await fetch(`${switchboard}/graphql/masthead-api`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: '{"query":"{ mastheadFeatures { ready } }"}',
  });
  const { data } = (await response.json()) as {
    data: { mastheadFeatures: { ready: boolean } };
  };
  return data.mastheadFeatures.ready;
}

mkdirSync(FOLDER, { recursive: true });
build();
configure();

const once = createOnce();
const renown = await startRenown(PORT + 2, {
  keep: join(FOLDER, "sign-ins.json"),
  days: 365,
  async page({ pathname, searchParams }, response, request) {
    // A name of somebody else's that leads here is none of ours.
    if (!isHere(`http://${request.headers.host}`)) return false;
    if (pathname === "/api/profile") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(await profileFor(request)));
      return true;
    }
    if (pathname === "/") {
      html(response, signInPage(people, searchParams, once.make()));
      return true;
    }
    if (pathname !== "/sign-in" || request.method !== "POST") return false;
    const asked = await formOf(request);
    if (!once.take(asked.get("once"))) return false;
    const back = asked.get("returnUrl");
    const app = asked.get("app");
    const who = people.find(
      ({ name }) => name.toLowerCase() === asked.get("as"),
    );
    if (!who || !app || !isHere(back)) return false;
    await renown.issue(who.name.toLowerCase(), app);
    const to = new URL(back);
    to.searchParams.set("user", `did:pkh:eip155:1:${who.address}`);
    response.writeHead(303, { location: to.href }).end();
    return true;
  },
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => void stop(0));
}
await renown.signIn("switchboard", join(FOLDER, ".ph"));

run(
  "switchboard",
  ["run", "local", "--port", String(PORT + 1), "--strictPort"],
  {
    PH_USER_DATA_DIR: FOLDER,
    RENOWN_URL: renown.url,
    MASTHEAD_FOUNDERS: people[0].address,
    PUBLIC_URL: publicUrl,
    PH_SWITCHBOARD_PUBLIC_URL: switchboard,
    PH_WORKFLOWS_EGRESS_ALLOW_ADDRESSES: "127.0.0.1",
    PH_WORKFLOWS_SINGLETON_OWNER: "masthead-local",
  },
);
const served = ["--outDir", SERVED, "--port", String(PORT), "--strictPort"];
run("connect", ["connect", "preview", "--host", "127.0.0.1", ...served]);
console.log("Starting the Switchboard.");
await until(isReady);
await until(async () => (await fetch(connect)).ok);

console.log(`
Masthead is at ${connect}

Sign in as one of these. Ada may create a publication, and adds the others by
their addresses, in its settings.
${people.map(({ name, address }) => `  ${name.padEnd(4)} ${address}`).join("\n")}

Ctrl+C stops everything. What it keeps is in .ph/local/.`);
