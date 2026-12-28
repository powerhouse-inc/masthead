/**
 * Creations that somebody disturbs who sees the new documents at once, before
 * they are finished, and may do on the reactor whatever it lets them do.
 */
import { PGlite } from "@electric-sql/pglite";
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import {
  createAction,
  groupDocumentType,
  type Action,
  type Grant,
  type PHDocument,
} from "document-model";
import { createHash } from "node:crypto";
import type { MockInstance } from "vitest";
import { PEOPLE } from "../testing.js";
import {
  claimSlug,
  createTestReactor,
  dated,
  type Person,
  type TestReactor,
} from "../testing-reactor.js";
import { idOf, isMarked, makeDocument, type Origin } from "./create.js";
import { findPublication, groupsIn, type DriveId } from "./find.js";
import { policyOf } from "./policy.js";

vi.setConfig({ testTimeout: 60_000 });

const { admin: ada, stranger } = PEOPLE;
const PUBLICATION = "masthead/publication";

let database: PGlite;
let reactor: TestReactor;
let sam: Person;
let log: MockInstance<typeof console.error>;
beforeAll(async () => {
  database = new PGlite();
  reactor = await createTestReactor({ database });
  sam = await reactor.person(stranger);
});
afterAll(() => reactor.stop());
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
const logged = () =>
  log.mock.calls
    .map(([line]) => String(line))
    .filter((line) => line.includes("[masthead]"));

const read = async (id: string): Promise<PHDocument | undefined> =>
  (await reactor.client.read.getMany([id])).at(0);
const typesIn = async (id: string, scope: string) =>
  (await reactor.operations(id, scope)).map(({ action }) => action.type);

/** All five documents of a publication. */
async function partsOf(driveId: string): Promise<string[]> {
  const publication = await findPublication(driveId as DriveId);
  if (!publication) throw new Error("There is no publication");
  const groups = Object.values(groupsIn(publication));
  return [driveId, publication.header.id, ...groups];
}
/** Whether the reactor alone protects each of them, whatever the date. */
async function expectSealed(driveId: string) {
  for (const id of await partsOf(driveId)) {
    const [first] = await typesIn(id, "auth");
    expect([id, first]).toEqual([id, "SET_GRANT"]);
  }
  const [, , ...groups] = await partsOf(driveId);
  const join = createAction(
    "ADD_MEMBER",
    { address: stranger },
    undefined,
    undefined,
    "global",
  );
  for (const id of groups) {
    for (const when of [Date.now(), Date.now() - 86_400_000, 0]) {
      const action = { ...dated(join, when), id: crypto.randomUUID() };
      await expect(sam.attempt(id, [action])).resolves.toBe("denied");
    }
  }
}

/** Lets nobody do anything, but its maker change that. */
const NOBODY: Grant[] = [
  {
    id: "mine",
    description: "mine",
    effect: "allow",
    principal: { address: stranger },
    capability: { can: "execute", scope: "auth" },
  },
];

const newOrigin = (): Origin => ({
  nonce: crypto.randomUUID(),
  createdAtUtcIso: new Date().toISOString(),
});
const newGroup = (origin: Origin, first?: Action[]) =>
  makeDocument({
    origin,
    type: groupDocumentType,
    policy: policyOf(groupDocumentType, reactor.key),
    global: { name: "Group", description: "a-drive", members: [] },
    driveId: "a-drive",
    first,
  });

describe("somebody who claims the id of a new document", () => {
  it.each([
    ["is open to all", undefined],
    ["refuses everything", NOBODY],
  ])("before it exists gets nothing of it, if theirs %s", async (_, grants) => {
    const origin = newOrigin();
    const id = await idOf(groupDocumentType, origin);
    const theirs = await claimSlug(sam, id, { grants });
    const join = createAction(
      "ADD_MEMBER",
      { address: ada },
      undefined,
      undefined,
      "global",
    );
    const before = await read(theirs);
    await expect(newGroup(origin, [join])).resolves.toBe(id);
    await expect(read(theirs)).resolves.toEqual(before);
    await expect(typesIn(theirs, "auth")).resolves.toEqual([]);
    await expect(typesIn(id, "auth")).resolves.toEqual(["SET_GRANT"]);
    await expect(typesIn(id, "global")).resolves.toEqual(["ADD_MEMBER"]);
    await expect(isMarked(id)).resolves.toBe(true);
    expect(logged()).toEqual([
      expect.stringMatching(/had its id as a slug.*changed nothing else/),
    ]);
  });

  it.each([
    ["are open to all", undefined],
    ["refuse everything", NOBODY],
  ])(
    "stops no publication, and has nothing written in theirs, if they %s",
    async (_, grants) => {
      const { write } = reactor.client;
      const theirs: Promise<string>[] = [];
      let isOver = false;
      const known = new Set(
        (await reactor.findAll(groupDocumentType)).map(
          ({ header }) => header.id,
        ),
      );
      // As soon as there is a new group, they claim every id that it tells.
      const watching = (async () => {
        while (!isOver) {
          for (const group of await reactor.findAll(groupDocumentType)) {
            const { id, sig, createdAtUtcIso } = group.header;
            if (known.has(id)) continue;
            known.add(id);
            const part = (name: string) => ({
              nonce: createHash("sha256")
                .update(`${sig.nonce} ${name}`)
                .digest("hex"),
              createdAtUtcIso,
            });
            const { global } = group.state as unknown as {
              global: { description: string };
            };
            const ids = [
              id,
              global.description,
              await idOf(driveDocumentType, part("drive")),
              await idOf(PUBLICATION, part("publication")),
              await idOf(groupDocumentType, part("editors")),
              await idOf(groupDocumentType, part("authors")),
            ];
            for (const one of ids) {
              theirs.push(claimSlug(sam, one, { grants }));
            }
          }
          await new Promise((go) => setTimeout(go, 1));
        }
      })();
      const execute = vi.spyOn(write, "execute");
      const { driveId } = await reactor.create(ada, {
        name: `Seen ${String(grants?.length)}`,
      });
      isOver = true;
      await watching;
      expect(theirs.length).toBeGreaterThanOrEqual(6);
      for (const id of await Promise.all(theirs)) {
        const scopes = ["auth", "global"].map((scope) => typesIn(id, scope));
        await expect(Promise.all(scopes)).resolves.toEqual([[], []]);
        const links = await reactor.client.read.getIncomingRelationships(
          id,
          "child",
        );
        expect(links.results).toEqual([]);
        expect(execute.mock.calls.map(([target]) => target)).not.toContain(id);
      }
      await expectSealed(driveId);
      await expect(
        reactor.run("mastheadMe", { driveId }, ada),
      ).resolves.toMatchObject({ member: { role: "ADMIN" } });
    },
  );

  it("can't know the id of another part from a header", async () => {
    const { driveId } = await reactor.create(ada, { name: "Secret" });
    const parts = await partsOf(driveId);
    const documents = await Promise.all(parts.map(read));
    const said = JSON.stringify([
      documents,
      await Promise.all(parts.map((id) => reactor.operations(id, "document"))),
    ]);
    const { grants } = reactor.permissions;
    const seeds = [...grants].flatMap(([id, rights]) =>
      [...rights.keys()].some((name) =>
        name.startsWith("masthead:publication:"),
      )
        ? [id]
        : [],
    );
    expect(seeds.length).toBeGreaterThan(0);
    for (const seed of seeds) {
      expect(parts).not.toContain(seed);
      expect(said).not.toContain(seed);
      for (const secret of seed.split(":").filter((one) => one.length > 30)) {
        expect(said).not.toContain(secret);
      }
    }
  });
});

describe("somebody who writes to a document before its first grant", () => {
  it("gets into no group, and the creation starts over by itself", async () => {
    const { write } = reactor.client;
    const execute = write.execute.bind(write);
    const outcomes: string[] = [];
    let isFirst = true;
    vi.spyOn(write, "execute").mockImplementation(
      async (id, branch, actions, ...rest) => {
        const [document] = await reactor.client.read.getMany([id]);
        const isGroup = document?.header.documentType === groupDocumentType;
        if (isGroup && actions[0].type === "SET_GRANT" && isFirst) {
          isFirst = false;
          const join = createAction(
            "ADD_MEMBER",
            { address: stranger },
            undefined,
            undefined,
            "global",
          );
          outcomes.push(await sam.attempt(id, [dated(join, 0)]));
        }
        return execute(id, branch, actions, ...rest);
      },
    );
    const origin = crypto.randomUUID();
    const made = await reactor.create(ada, { name: "Early", origin });
    // The reactor alone lets it through: there is no operation on its policy yet.
    expect(outcomes).toEqual(["applied"]);
    await expectSealed(made.driveId);
    const [, , ...groups] = await partsOf(made.driveId);
    for (const id of groups) {
      expect(JSON.stringify((await read(id))?.state)).not.toContain(stranger);
    }
    await expect(
      reactor.create(ada, { name: "Early", origin }),
    ).resolves.toEqual(made);
  });
});

it("is thrown away also if somebody claims the ids of what is half made", async () => {
  const { write } = reactor.client;
  const args = { name: "Half", origin: crypto.randomUUID() };
  const known = await reactor.findAll(PUBLICATION);
  vi.spyOn(write, "addRelationship").mockRejectedValueOnce(
    new Error("stopped"),
  );
  await expect(reactor.create(ada, args)).rejects.toThrow(/Try again/);
  const half = (await reactor.findAll(PUBLICATION)).find(
    ({ header }) => !known.some((one) => one.header.id === header.id),
  )!;
  const { id } = half.header;
  const theirs = await claimSlug(sam, id);
  // It can't be finished, so the same call makes another one.
  await reactor.permissions.setDocumentOwner(id, stranger);
  const made = await reactor.create(ada, args);
  expect(made.publicationId).not.toBe(id);
  await expect(read(id)).resolves.toBeUndefined();
  await expect(read(theirs)).resolves.toBeDefined();
  expect(logged()).not.toContainEqual(expect.stringMatching(/Half-made/));
});

it("can't be forestalled by a document with the id of a new one", async () => {
  // Masthead leans on this: an id is made of what only whoever chose it knows.
  const origin = newOrigin();
  const id = await idOf(groupDocumentType, origin);
  await expect(claimSlug(sam, "mine", { own: id })).rejects.toThrow(
    /cannot take the content-addressed id/,
  );
  await expect(newGroup(origin)).resolves.toBe(id);
});

it("isn't finished as long as a part has no operation on its policy", async () => {
  const { write } = reactor.client;
  const args = { name: "Bare", origin: crypto.randomUUID() };
  // Everything is made, and only the places in the drive are missing.
  const known = await reactor.findAll(PUBLICATION);
  vi.spyOn(write, "addRelationship").mockRejectedValueOnce(
    new Error("stopped"),
  );
  await expect(reactor.create(ada, args)).rejects.toThrow(/Try again/);
  const bare = (await reactor.findAll(PUBLICATION)).find(
    ({ header }) => !known.some((one) => one.header.id === header.id),
  )!.header.id;
  // As an earlier version left it, when the grants went to somebody else's.
  await database.query(
    `delete from reactor."Operation" where "documentId" = $1 and scope = 'auth'`,
    [bare],
  );
  const made = await reactor.create(ada, args);
  expect(made.publicationId).not.toBe(bare);
  await expect(read(bare)).resolves.toBeUndefined();
  await expectSealed(made.driveId);
});
