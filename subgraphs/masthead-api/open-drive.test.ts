/**
 * A drive that somebody made, with the Switchboard's `addDrive` or in Connect,
 * and a publication in it. And, without the reactor's enforcement, what only the
 * door and the permission tables refuse then.
 */
import { PGlite } from "@electric-sql/pglite";
import {
  addFolder,
  setDriveIcon,
  type DocumentDriveDocument,
} from "@powerhousedao/shared/document-drive";
import {
  AUTH_ACTION_TYPES,
  baseActions,
  DOCUMENT_SCOPE_ACTION_TYPES,
  RESERVED_OPERATION_NAMES,
  retract,
  type DocumentModelModule,
} from "document-model";
import { realpathSync } from "node:fs";
import { findPackageJSON } from "node:module";
import { pathToFileURL } from "node:url";
import { Post } from "../../document-models/post/index.js";
import { Publication } from "../../document-models/publication/index.js";
import { ICON } from "./permissions/icon.js";
import { checkHistory } from "./permissions/audit.js";
import { enforcement } from "./permissions/enforcement.js";
import {
  findPublication,
  isOfOtherMode,
  type DriveId,
} from "./permissions/find.js";
import { switchboard } from "./permissions/switchboard.js";
import { start } from "./start.js";
import { PEOPLE, refusal } from "./testing.js";
import {
  ALL_FLAGS,
  createTestReactor,
  ENFORCES,
  newSigner,
  NO_FLAGS,
  signed,
  SWITCHBOARD_WALLET,
  type TestReactor,
} from "./testing-reactor.js";
import { Permissions } from "./testing-permissions.js";

const { admin: ada, author: bo, editor: eli, stranger: sam } = PEOPLE;
const { actions } = Post;
const at = "2026-01-01T00:00:00.000Z";

/** The other kind of drive, which the Switchboard and Connect make today. */
const REACTOR_DRIVE = "powerhouse/reactor-drive";
/** Its package comes with the Switchboard's. */
const inPackage = (name: string, from: string) => {
  const manifest = findPackageJSON(name, from);
  if (!manifest) throw new Error(`There is no ${name}`);
  return pathToFileURL(realpathSync(manifest)).href;
};
const reactorDrive = new URL(
  "dist/index.js",
  inPackage(
    "@powerhousedao/reactor-drive",
    inPackage("@powerhousedao/switchboard", import.meta.url),
  ),
).href;

let reactor: TestReactor;
beforeAll(async () => {
  const { reactorDriveDocumentModelModule } = (await import(reactorDrive)) as {
    reactorDriveDocumentModelModule: DocumentModelModule;
  };
  reactor = await createTestReactor({
    models: [reactorDriveDocumentModelModule],
  });
});
afterAll(() => reactor.stop());
afterEach(() => vi.restoreAllMocks());

const driveOf = async (id: string) =>
  (await reactor.client.read.get<DocumentDriveDocument>(id)).state.global;
const send = async (id: string, action: Parameters<typeof signed>[2][number]) =>
  (await reactor.client.write.execute(id, "main", [action])).readable;

/**
 * Every operation that a document of this model takes: its own, and all that
 * Powerhouse's base reducer and the reactor have for any document. By their own
 * lists, so that this has whatever a later version adds.
 */
const operationsOn = (model: typeof Post | typeof Publication) =>
  new Set([
    ...model.documentModel.global.specifications.flatMap(({ modules }) =>
      modules.flatMap(({ operations }) =>
        operations.flatMap(({ name }) => name ?? []),
      ),
    ),
    ...RESERVED_OPERATION_NAMES,
    ...Object.keys(baseActions).map((name) =>
      name.replace(/[A-Z]/g, "_$&").toUpperCase(),
    ),
    ...AUTH_ACTION_TYPES,
    ...DOCUMENT_SCOPE_ACTION_TYPES,
  ]);

describe.runIf(ENFORCES)("where the reactor enforces policies", () => {
  it("a publication gets a new drive, whichever one is open", async () => {
    const mine = await reactor.addDrive(ada);
    const { driveId } = await reactor.create(ada, { driveId: mine });
    expect(driveId).not.toBe(mine);
    await expect(findPublication(mine)).resolves.toBeUndefined();
  });
});

describe.runIf(!ENFORCES)("a drive that somebody made", () => {
  it("becomes the publication in place, and stays theirs", async () => {
    const mine = await reactor.addDrive(ada);
    const { permissions } = reactor;
    const made = await reactor.create(ada, { driveId: mine, name: "News" });
    expect(made.driveId).toBe(mine);
    await expect(driveOf(mine)).resolves.toMatchObject({
      name: "Daily",
      icon: ICON,
    });
    const run = (name: string, args: object, by = ada) =>
      reactor.run(name, { driveId: mine, ...args }, by);
    await expect(run("mastheadMe", {})).resolves.toMatchObject({
      member: { role: "ADMIN" },
      warning: null,
    });
    await run("mastheadAddMember", { id: bo, name: "Bo", role: "AUTHOR" });
    await expect(run("mastheadMe", {}, bo)).resolves.toMatchObject({
      member: { role: "AUTHOR" },
    });
    await run("mastheadUpdateSettings", { name: "Other" });
    await expect(driveOf(mine)).resolves.toMatchObject({ name: "Daily" });
    // The rights to it are as they were, and nobody else has any.
    expect(permissions.grant(mine, ada)).toBe("ADMIN");
    expect(permissions.owners.get(mine)).toBe(ada);
    expect(permissions.protected.has(mine)).toBe(true);
    const postId = await reactor.newPost(mine, bo);
    await expect(checkHistory(postId, made.publicationId)).resolves.toEqual({
      ok: true,
    });
    // A stranger neither reads nor changes what is in it, nor does its owner
    // change that past the API.
    const { doors } = reactor;
    const { authorization } = switchboard();
    for (const id of [postId, made.publicationId]) {
      await expect(authorization.canRead(id as DriveId, sam)).resolves.toBe(
        false,
      );
      await expect(authorization.canRead(id as DriveId, bo)).resolves.toBe(
        true,
      );
    }
    const by = { id: ada };
    const edit = actions.editContent({ title: "Mine", by, at });
    for (const person of [sam, ada]) {
      await expect(doors.send(person, postId, edit)).rejects.toThrow(
        "FORBIDDEN",
      );
    }
    await run("mastheadRemoveMember", { id: bo });
    await expect(run("mastheadMe", {}, bo)).resolves.toMatchObject({
      member: null,
    });
    await expect(authorization.canRead(postId as DriveId, bo)).resolves.toBe(
      false,
    );
  });

  it("is closed at the end, so that no stranger can delete it", async () => {
    const { doors, permissions } = reactor;
    const mine = await reactor.addDrive(ada);
    await permissions.grantPermission(mine, eli, "WRITE", ada);
    const { publicationId } = await reactor.create(ada, { driveId: mine });
    const { authorization } = switchboard();
    const { canRead, canWrite, canManage } = {
      canRead: (who?: string) => authorization.canRead(mine, who),
      canWrite: (who?: string) => authorization.canWrite(mine, who),
      canManage: (who?: string) => authorization.canManage(mine, who),
    };
    for (const nobody of [sam, undefined]) {
      await expect(canRead(nobody)).resolves.toBe(false);
      await expect(canWrite(nobody)).resolves.toBe(false);
    }
    await expect(doors.remove(sam, mine)).rejects.toThrow("FORBIDDEN");
    await expect(findPublication(mine)).resolves.toMatchObject({
      header: { id: publicationId },
    });
    // Its owner and everyone with a right keep it.
    await expect(canManage(ada)).resolves.toBe(true);
    expect(permissions.grant(mine, eli)).toBe("WRITE");
    await expect(canWrite(eli)).resolves.toBe(true);
  });

  it("belongs to whoever sets it up, if it has no owner", async () => {
    const { permissions } = reactor;
    const nobodys = await reactor.addDrive();
    await reactor.create(ada, { driveId: nobodys });
    expect(permissions.protected.has(nobodys)).toBe(true);
    expect(permissions.grant(nobodys, ada)).toBe("ADMIN");
    // Somebody else's doesn't.
    const theirs = await reactor.addDrive(bo);
    await reactor.create(ada, { driveId: theirs });
    expect(permissions.protected.has(theirs)).toBe(true);
    expect(permissions.grant(theirs, ada)).toBe("READ");
    expect(permissions.owners.get(theirs)).toBe(bo);
  });

  it("gives nobody a way to take back what was done in it", async () => {
    const mine = await reactor.addDrive(ada);
    const { publicationId } = await reactor.create(ada, { driveId: mine });
    const run = (name: string, args: object, by = ada) =>
      reactor.run(name, { driveId: mine, ...args }, by);
    await run("mastheadAddMember", { id: eli, name: "Eli", role: "ADMIN" });
    await run("mastheadRemoveMember", { id: ada }, eli);
    // The drive is still theirs, so they can give themselves rights to it.
    const { doors } = reactor;
    await doors.grant(ada, mine, ada, "WRITE");
    const { results } = await reactor.client.read.getOperations(publicationId);
    const removal = results.find(({ action }) =>
      action.type.startsWith("REMOVE_MEMBER"),
    );
    await expect(
      doors.send(ada, publicationId, retract(removal!.action.id)),
    ).rejects.toThrow("FORBIDDEN");
    await expect(run("mastheadMe", {})).resolves.toMatchObject({
      member: null,
    });
  });

  it("keeps every operation on what is in it for the Switchboard", async () => {
    const mine = await reactor.addDrive(ada);
    const { publicationId } = await reactor.create(ada, { driveId: mine });
    const postId = await reactor.newPost(mine, ada);
    const { authorization } = switchboard();
    for (const [id, model] of [
      [publicationId, Publication],
      [postId, Post],
    ] as const) {
      const open: string[] = [];
      for (const type of operationsOn(model)) {
        if (await authorization.canMutate(id as DriveId, type, ada))
          open.push(type);
      }
      expect(open).toEqual([]);
    }
  });

  it("finds a publication made again after the first was deleted", async () => {
    const mine = await reactor.addDrive(ada);
    const first = await reactor.create(ada, { driveId: mine });
    await (
      await reactor.client.write.deleteDocument(first.publicationId)
    ).readable;
    await expect(findPublication(mine)).resolves.toBeUndefined();
    const { publicationId } = await reactor.create(ada, { driveId: mine });
    expect(publicationId).not.toBe(first.publicationId);
    await expect(findPublication(mine)).resolves.toMatchObject({
      header: { id: publicationId },
    });
    await expect(reactor.create(ada, { driveId: mine })).rejects.toMatchObject(
      refusal("DRIVE_IN_USE", /a publication already/),
    );
  });

  it("says that it can't be opened 10 seconds after it was deleted, at the latest", async () => {
    const mine = await reactor.addDrive(ada);
    await reactor.create(ada, { driveId: mine });
    const ask = () => reactor.run("mastheadRoom", { driveId: mine }, ada);
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    await ask();
    await (
      await reactor.client.write.deleteDocument(mine)
    ).readable;
    clock.mockReturnValue(start + 10_000);
    await expect(ask()).rejects.toMatchObject(
      refusal("FORBIDDEN", /can't open this drive/),
    );
  });

  it("can be of the kind that has no list of its files", async () => {
    const { read, write } = reactor.client;
    const drive = await read.newDocument(REACTOR_DRIVE, { name: "Mine" });
    await (
      await write.create(drive)
    ).readable;
    const { id } = drive.header;
    const made = await reactor.create(ada, { driveId: id, name: "News" });
    expect(made.driveId).toBe(id);
    const { header, state } = await read.get<DocumentDriveDocument>(id);
    expect(header.name).toBe("Mine");
    expect(state.global).toMatchObject({ name: "", icon: ICON });
    await expect(reactor.create(ada, { driveId: id })).rejects.toMatchObject(
      refusal("DRIVE_IN_USE", /a publication already/),
    );
    const other = await read.newDocument(REACTOR_DRIVE, { name: "Plans" });
    await (
      await write.create(other)
    ).readable;
    const theirs = await reactor.addDrive(ada);
    await (
      await write.addRelationship(other.header.id, theirs, "child")
    ).readable;
    await expect(
      reactor.create(ada, { driveId: other.header.id }),
    ).rejects.toMatchObject(refusal("DRIVE_IN_USE", /other documents/));
  });

  it("keeps the icon that somebody chose", async () => {
    const mine = await reactor.addDrive(ada);
    await send(mine, setDriveIcon({ icon: "https://a.example/a.png" }));
    await reactor.create(ada, { driveId: mine });
    const { icon } = await driveOf(mine);
    expect(icon).toBe("https://a.example/a.png");
  });

  it("is used only by somebody who may change it", async () => {
    const mine = await reactor.addDrive(ada);
    await reactor.permissions.setDocumentProtection(mine, true);
    await expect(reactor.create(sam, { driveId: mine })).rejects.toMatchObject(
      refusal("FORBIDDEN", /can't open this drive/),
    );
    await reactor.permissions.grantPermission(mine, sam, "READ", ada);
    await expect(reactor.create(sam, { driveId: mine })).rejects.toMatchObject(
      refusal("FORBIDDEN", /but not change it/),
    );
  });

  it("isn't used if it has a publication or something else in it", async () => {
    const mine = await reactor.addDrive(ada);
    await reactor.create(ada, { driveId: mine });
    await expect(reactor.create(ada, { driveId: mine })).rejects.toMatchObject(
      refusal("DRIVE_IN_USE", /a publication already/),
    );
    const full = await reactor.addDrive(ada);
    await send(full, addFolder({ id: "a", name: "Plans" }));
    await expect(reactor.create(ada, { driveId: full })).rejects.toMatchObject(
      refusal("DRIVE_IN_USE", /other documents/),
    );
  });

  it("is still there after a failure, and the next try finishes it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const mine = await reactor.addDrive(ada);
    const origin = crypto.randomUUID();
    const { write } = reactor.client;
    for (const step of ["executeBatch", "addRelationship"] as const) {
      vi.spyOn(write, step).mockRejectedValueOnce(new Error("stopped"));
      await expect(
        reactor.create(ada, { driveId: mine, origin }),
      ).rejects.toThrow();
      await expect(driveOf(mine)).resolves.toMatchObject({ name: "Daily" });
    }
    // Somebody who begins anew isn't kept out by what is left.
    const made = await reactor.create(ada, { driveId: mine });
    await expect(findPublication(mine)).resolves.toMatchObject({
      header: { id: made.publicationId },
    });
    log.mockRestore();
  });
});

describe.runIf(!ENFORCES)("without the reactor's enforcement", () => {
  it("documents have no policy, and nobody signs with the Switchboard's key", async () => {
    await expect(enforcement()).resolves.toEqual({ ok: true });
    const room = await reactor.newsroom();
    const postId = await room.post(bo);
    for (const id of [room.driveId, room.publicationId, postId]) {
      const { state } = await reactor.client.read.get(id);
      expect(state.auth).toMatchObject({ version: 0, grants: [] });
    }
    const by = { id: eli };
    const step = actions.addComment({ id: "1", text: "Hm", by, at });
    const now = new Date(Date.now()).toISOString();
    const list = await signed(reactor.signer, postId, [
      { ...step, timestampUtcMs: now, input: { ...step.input, at: now } },
    ]);
    await expect(
      reactor.run("mastheadSend", { postId, actions: list }, eli),
    ).rejects.toMatchObject({ extensions: { code: "SIGNATURE" } });
  });
});

describe("a Switchboard whose flags were changed", () => {
  it.each([
    ["off", ALL_FLAGS, NO_FLAGS],
    ["on", NO_FLAGS, ALL_FLAGS],
  ])(
    "says so when they are %s now, and deletes nothing",
    async (_, was, is) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const same = {
        server: await newSigner(SWITCHBOARD_WALLET, "switchboard"),
        permissions: new Permissions(),
        database: new PGlite(),
      };
      const before = await createTestReactor({ ...same, flags: was });
      const { driveId } = await before.create(ada);
      await before.stop();
      const after = await createTestReactor({ ...same, flags: is });
      await start();
      const me = () => after.run("mastheadMe", { driveId }, ada);
      await expect(me()).resolves.toMatchObject({
        member: null,
        reason: expect.stringMatching(/other permission settings/) as string,
      });
      // Others go on.
      const other = await after.create(ada);
      await expect(
        after.run("mastheadMe", { driveId: other.driveId }, ada),
      ).resolves.toMatchObject({ member: { role: "ADMIN" } });
      await after.stop();
      // And with the flags as they were, so does this one.
      const again = await createTestReactor({ ...same, flags: was });
      await start();
      await expect(findPublication(driveId)).resolves.toBeDefined();
      await again.stop();
      reactor.activate();
    },
  );

  it("says so also for a publication that was made again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const same = {
      server: await newSigner(SWITCHBOARD_WALLET, "switchboard"),
      permissions: new Permissions(),
      database: new PGlite(),
    };
    const before = await createTestReactor({ ...same, flags: NO_FLAGS });
    const driveId = await before.addDrive(ada);
    const { publicationId } = await before.create(ada, { driveId });
    await (
      await before.client.write.deleteDocument(publicationId)
    ).readable;
    await before.create(ada, { driveId });
    await before.stop();
    const after = await createTestReactor({ ...same, flags: ALL_FLAGS });
    await expect(isOfOtherMode(driveId)).resolves.toBe(true);
    await after.stop();
    reactor.activate();
  });
});
