/**
 * Somebody who gives their own documents the ids of ours as slugs, on a real
 * Switchboard: while a publication is being made, and in a loop. The tests of
 * the API do the same on a reactor in memory. This one shows what it costs over
 * the network. Run it after every update of Powerhouse, and after a change of
 * `permissions/own-id.ts` or `permissions/create.ts`:
 *
 *     pnpm test:engine claims.real
 *
 * It takes about eight minutes, and prints a table in the end. The ports and the
 * folder are as in `engine.real.ts`, and nothing outside this computer is
 * contacted. MASTHEAD_TEST_SECONDS says how long each row of the table is
 * measured (20).
 */
import {
  driveDocumentModelModule,
  driveDocumentType,
} from "@powerhousedao/shared/document-drive";
import {
  creationActions,
  deriveDocumentId,
  groupDocumentType,
  headNewDocument,
  type DocumentModelModule,
  type Grant,
  type PHDocument,
} from "document-model";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startRenown, type Person } from "./renown.js";
import { makeCopy, startSwitchboard, type Switchboard } from "./switchboard.js";

const PORT = Number(process.env.MASTHEAD_TEST_PORT ?? 20500);
const SECONDS = Number(process.env.MASTHEAD_TEST_SECONDS ?? 20);
const given = process.env.MASTHEAD_TEST_FOLDER;
const folder = given ?? mkdtempSync(join(tmpdir(), "masthead-claims-"));

vi.setConfig({ testTimeout: 900_000 });

let renown: Awaited<ReturnType<typeof startRenown>>;
let switchboard: Switchboard;
/** A publication's admin, a stranger, and who runs the Switchboard. */
let people: Record<"ada" | "sam" | "root", Person>;

beforeAll(async () => {
  mkdirSync(folder, { recursive: true });
  renown = await startRenown(PORT + 1);
  await renown.signIn("server", join(folder, "data", ".ph"));
  const [ada, sam, root] = await Promise.all(
    ["ada", "sam", "root"].map((name) => renown.person(name)),
  );
  people = { ada, sam, root };
  const trial = join(import.meta.dirname, "claims-trial.ts");
  const copy = makeCopy(folder, "1.0.0", {
    "subgraphs/engine-trial/index.ts": () => readFileSync(trial, "utf8"),
  });
  switchboard = await startSwitchboard({
    ...{ copy, folder, port: PORT },
    env: {
      RENOWN_URL: renown.url,
      AUTH_ENABLED: "true",
      DOCUMENT_PERMISSIONS_ENABLED: "true",
      ADMINS: people.root.address,
      MASTHEAD_FOUNDERS: people.ada.address,
    },
  });
});

let isWell = true;
afterEach(({ task }) => {
  if (task.result?.state === "fail") isWell = false;
});
afterAll(async () => {
  await switchboard.stop();
  switchboard.clear();
  await renown.stop();
  if (isWell && !given) rmSync(folder, { recursive: true });
  else console.log(`What it wrote is in ${folder}`);
});

/** Returns the one field that was asked for. */
async function call<T>(
  subgraph: string,
  query: string,
  variables: object,
  person?: Person,
): Promise<T> {
  const { data, errors } = await switchboard.gql<Record<string, T>>(
    ...([subgraph, query, variables, person] as const),
  );
  const [error] = errors ?? [];
  if (error) {
    const code = error.extensions?.code;
    throw Object.assign(new Error(error.message), { code });
  }
  return Object.values(data ?? {})[0];
}
const trial = async <T>(query: string, variables: object = {}) =>
  JSON.parse(await call<string>("claims-trial", query, variables)) as T;

interface Made {
  driveId: string;
  publicationId: string;
}
const create = (name: string, origin: string) =>
  call<Made>(
    "masthead-api",
    `mutation ($origin: String!, $name: String!) {
      mastheadCreatePublication(
        origin: $origin, name: $name, timezone: "Europe/Berlin", language: "en",
        me: { name: "Ada" }
      ) { driveId publicationId }
    }`,
    { origin, name },
    people.ada,
  );

type Group = Pick<PHDocument, "header"> & {
  state: { global: { description: string } };
};
const groups = () => trial<Group[]>("{ trialGroups }");

interface Stored {
  revision: Record<string, number>;
  state: { auth: { grants: Grant[] } };
}
const stored = (id: string) =>
  trial<Stored>("query ($id: String!) { trialDocument(id: $id) }", { id });

/** Sam makes a drive with this slug, past the check of `createDocument`. */
async function claim(slug: string, grants?: Grant[]): Promise<string> {
  const module = driveDocumentModelModule as unknown as DocumentModelModule;
  const versions = { "base-reducer": 3 };
  // As the reactor makes new ones.
  const document = headNewDocument(module, undefined, "v2-required", versions);
  const { header, state } = document;
  header.slug = slug;
  if (grants) state.auth = { ...state.auth, version: 1, grants };
  const job = {
    key: "0",
    documentIdOrSlug: header.id,
    ...{ scope: "document", branch: "main", dependsOn: [] },
    actions: creationActions(document, header.protocolVersions ?? {}),
  };
  const { jobs } = await call<{
    jobs: { job: { status: string; error: string | null } }[];
  }>(
    "r",
    `mutation ($jobs: [ExecutionJobInput!]!) {
      executeBatch(jobs: $jobs) { jobs { job { status error } } }
    }`,
    { jobs: [job] },
    people.sam,
  );
  const [{ job: done }] = jobs;
  // Without this, a test in which Sam does nothing would pass.
  if (done.status !== "READ_READY") {
    throw new Error(`Sam couldn't claim it: ${done.status} ${done.error}`);
  }
  return header.id;
}

describe("a creation while somebody claims every id that they can learn", () => {
  /** Lets nobody do anything, but Sam change that. */
  const nobody = (): Grant[] => [
    {
      id: "mine",
      description: "mine",
      effect: "allow",
      principal: { address: people.sam.address },
      capability: { can: "execute", scope: "auth" },
    },
  ];

  /** The ids that a group tells: those in it, and those Masthead once derived. */
  function idsFrom({ header, state }: Group): string[] {
    const { id, sig, createdAtUtcIso, protocolVersions = {} } = header;
    const derived = (documentType: string, part: string) =>
      deriveDocumentId({
        ...{ documentType, createdAtUtcIso, protocolVersions },
        nonce: createHash("sha256")
          .update(`${sig.nonce} ${part}`)
          .digest("hex"),
      });
    return [
      id,
      state.global.description,
      derived(driveDocumentType, "drive"),
      derived("masthead/publication", "publication"),
      derived(groupDocumentType, "editors"),
      derived(groupDocumentType, "authors"),
    ];
  }

  const timed = async (name: string, origin: string) => {
    const from = performance.now();
    const made = await create(name, origin);
    return { made, took: Math.round(performance.now() - from) };
  };

  it("takes so long if nobody does", async () => {
    const times: number[] = [];
    for (let round = 0; round < 5; round++) {
      times.push((await timed(`Quiet ${round}`, crypto.randomUUID())).took);
    }
    console.log(`Created in ${times.join(", ")} ms, with nobody in the way`);
  });

  it.each([
    // The same load, but nobody is in the way.
    ["have other slugs", false, false],
    ["are open to all", true, false],
    ["refuse everything", true, true],
  ])("is right, if theirs %s", async (what, isInTheWay, isShut) => {
    for (let round = 0; round < 3; round++) {
      const known = new Set((await groups()).map(({ header }) => header.id));
      const claims: Promise<string>[] = [];
      let isOver = false;
      const watching = (async () => {
        while (!isOver) {
          for (const group of await groups()) {
            if (known.has(group.header.id)) continue;
            known.add(group.header.id);
            for (const id of idsFrom(group)) {
              const slug = isInTheWay ? id : crypto.randomUUID();
              claims.push(claim(slug, isShut ? nobody() : undefined));
            }
          }
        }
      })();
      const origin = crypto.randomUUID();
      const { made, took } = await timed(`Seen ${round}`, origin);
      isOver = true;
      await watching;
      const theirs = await Promise.all(claims);
      console.log(`Created in ${took} ms. ${theirs.length} of theirs ${what}`);
      expect(theirs.length).toBeGreaterThanOrEqual(6);
      for (const id of theirs) {
        // CREATE_DOCUMENT and UPGRADE_DOCUMENT, and nothing of ours.
        const { document, ...others } = (await stored(id)).revision;
        expect(document).toBe(2);
        expect(Object.values(others).every((count) => count === 0)).toBe(true);
      }
      const { state } = await stored(made.publicationId);
      const ours = new Set(
        state.auth.grants.flatMap(({ principal }) =>
          "group" in principal ? [principal.group] : [],
        ),
      );
      expect(ours.size).toBe(3);
      for (const id of [made.driveId, made.publicationId, ...ours]) {
        // Without one, the reactor would let in whatever has an old date.
        expect((await stored(id)).revision.auth).toBeGreaterThan(0);
      }
      await expect(create("Again", origin)).resolves.toEqual(made);
    }
  });
});

describe("a loop of claims", () => {
  interface Row {
    connections: number;
    what: string;
    claims: string;
    worked: string;
    "median ms": number;
    "longest ms": number;
    "Sam's per second": number;
    "Sam's median ms": number;
  }
  const rows: Row[] = [];
  afterAll(() => console.table(rows));

  const median = (all: number[]) =>
    Math.round(all.toSorted((a, b) => a - b)[all.length >> 1]);

  let made: Made;
  let postId: string;
  beforeAll(async () => {
    made = await create("Loops", crypto.randomUUID());
    ({ postId } = await call<{ postId: string }>(
      "masthead-api",
      `mutation ($driveId: String!, $origin: String!) {
        mastheadCreatePost(
          driveId: $driveId, origin: $origin, title: "Hello", status: DRAFT
        ) { postId }
      }`,
      { driveId: made.driveId, origin: crypto.randomUUID() },
      people.ada,
    ));
  });

  /** Each says whether it worked, or for now didn't. Anything else fails. */
  const settings = () =>
    call(
      "masthead-api",
      `mutation ($driveId: String!, $tagline: String) {
        mastheadUpdateSettings(driveId: $driveId, tagline: $tagline)
      }`,
      { driveId: made.driveId, tagline: crypto.randomUUID() },
      people.ada,
    ).then(
      () => true,
      (error: { code?: string }) => {
        if (error.code === "BLOCKED") return false;
        throw error;
      },
    );
  const history = async () => {
    const { publicationId } = made;
    const answer = await trial<{ ok: boolean; reason?: string }>(
      `query ($postId: String!, $publicationId: String!) {
        trialHistory(postId: $postId, publicationId: $publicationId)
      }`,
      { postId, publicationId },
    );
    // A final no would keep the post from ever going out.
    expect(answer.reason).toBeUndefined();
    return answer.ok;
  };

  /** Sam makes a document after the other, over so many connections. */
  async function during(
    connections: number,
    slug: () => string,
    task: () => Promise<boolean>,
  ) {
    let isOver = false;
    const sams: number[] = [];
    const loops = Array.from({ length: connections }, async () => {
      while (!isOver) {
        const from = performance.now();
        await claim(slug());
        sams.push(performance.now() - from);
      }
    });
    const times: number[] = [];
    let good = 0;
    const from = performance.now();
    try {
      while (performance.now() - from < SECONDS * 1000) {
        const begun = performance.now();
        if (await task()) good++;
        times.push(performance.now() - begun);
      }
    } finally {
      isOver = true;
      await Promise.all(loops);
    }
    const seconds = (performance.now() - from) / 1000;
    return {
      good,
      worked: `${good} of ${times.length}`,
      "median ms": median(times),
      "longest ms": Math.round(Math.max(...times)),
      "Sam's per second": Number((sams.length / seconds).toFixed(1)),
      "Sam's median ms": median(sams),
    };
  }

  it.each([1, 2, 3, 4, 8])(
    "over %i connections doesn't stop the work",
    async (connections) => {
      for (const [what, id, task] of [
        ["settings", made.publicationId, settings],
        ["checkHistory", postId, history],
      ] as const) {
        const claimed = await during(connections, () => id, task);
        // The same load, but nobody is in the way.
        const free = await during(connections, () => crypto.randomUUID(), task);
        for (const [claims, { good, ...row }] of [
          ["yes", claimed],
          ["no", free],
        ] as const) {
          rows.push({ connections, what, claims, ...row });
          expect(good).toBeGreaterThan(0);
        }
      }
    },
  );
});
