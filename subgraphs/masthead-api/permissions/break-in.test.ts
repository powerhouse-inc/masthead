/**
 * How a stranger, or somebody who was removed, could get into a publication
 * past Masthead: through its drive, and through the Switchboard, which signs
 * whatever reaches it unsigned.
 */
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import {
  createAction,
  initializeAuth,
  setGrant,
  type Grant,
} from "document-model";
import { Publication } from "../../../document-models/publication/index.js";
import { PEOPLE, refusal } from "../testing.js";
import {
  attempt,
  createTestReactor,
  ENFORCES,
  type Newsroom,
  type Person,
  type TestReactor,
} from "../testing-reactor.js";
import { checkHistory } from "./audit.js";
import { createDocument } from "./create.js";
import { findPublication } from "./find.js";
import { peopleIn, reconcileMembers } from "./groups.js";
import { publicKeyOf, switchboard } from "./switchboard.js";

const { admin: ada, editor: eli, stranger: sam } = PEOPLE;

let reactor: TestReactor;
const log = vi.spyOn(console, "error").mockImplementation(() => {});
beforeAll(async () => {
  reactor = await createTestReactor();
}, 60_000);
afterEach(() => log.mockClear());
afterAll(() => {
  log.mockRestore();
  return reactor.stop();
});

/** The two unsigned actions that make somebody an admin. */
const joinAdmins = (address: string) =>
  createAction("ADD_MEMBER", { address }, undefined, undefined, "global");
const joinList = (id: string) =>
  Publication.actions.addMember({
    id,
    name: "Sam",
    role: "ADMIN",
    at: "2026-01-01T00:00:00.000Z",
  });

/** Neither the groups nor the list have the person. */
async function expectOutside(room: Newsroom, person: string) {
  const publication = (await findPublication(room.driveId))!;
  await expect(peopleIn(publication, "ADMIN")).resolves.not.toContain(person);
  expect(publication.state.global.members.map(({ id }) => id)).not.toContain(
    person,
  );
}

/** Links the documents, as only an admin of the Switchboard still could. */
const linkLate = async (
  parentId: string,
  childId: string,
  { write }: Person["client"] = reactor.client,
) => (await write.addRelationship(parentId, childId, "child")).readable;

const renameDrive = (name: string) =>
  createAction("SET_DRIVE_NAME", { name }, undefined, undefined, "global");

describe("a new drive", () => {
  it("can't be hung under a stranger's, nor get their policy", async () => {
    const { driveId } = await reactor.create(ada);
    const mine = await reactor.addDrive(sam);
    const { doors } = reactor;
    await expect(doors.link(sam, mine, driveId)).rejects.toThrow("FORBIDDEN");
    const planted = await reactor.addDrive(sam);
    await expect(doors.link(sam, driveId, planted)).rejects.toThrow(
      "FORBIDDEN",
    );
    const everyone: Grant = {
      id: "mine",
      description: "",
      effect: "allow",
      principal: { anyone: true },
      capability: { can: "execute" },
    };
    await expect(
      doors.send(
        sam,
        driveId,
        initializeAuth({ version: 1, grants: [everyone] }),
      ),
    ).rejects.toThrow("FORBIDDEN");
  });
});

describe("a drive that hung under another one, which is deleted", () => {
  it("can be used again, and lets nobody in who could write there", async () => {
    const own = await createTestReactor();
    const room = await own.newsroom();
    const { driveId, publicationId } = room;
    const postId = await room.post(ada);
    const above = await own.addDrive(sam);
    await own.permissions.setDocumentProtection(above, true);
    const { write } = own.client;
    for (const id of [driveId, publicationId, postId]) {
      await (
        await write.addRelationship(above, id, "child")
      ).readable;
    }
    const settings = () =>
      room.run("mastheadUpdateSettings", { tagline: "New" });
    await expect(settings()).rejects.toMatchObject(
      refusal("DRIVE_LINKED", /Ask them to undo it/),
    );
    // Past the client, which would take the links back first.
    const deletion = createAction(
      "DELETE_DOCUMENT",
      { documentId: above },
      undefined,
      undefined,
      "document",
    );
    await (
      await write.execute(above, "main", [deletion])
    ).readable;
    // The reactor still knows of the link, and nobody can take it back.
    if (ENFORCES) {
      await expect(
        write
          .removeRelationship(above, driveId, "child")
          .then(({ readable }) => readable),
      ).rejects.toThrow();
    }
    await expect(settings()).resolves.toBe(true);
    await expect(checkHistory(postId, publicationId)).resolves.toEqual({
      ok: true,
    });
    for (const id of [driveId, publicationId, postId]) {
      const name = Publication.actions.updateSettings({ name: "Sam's" });
      await expect(own.doors.send(sam, id, name)).rejects.toThrow("FORBIDDEN");
      await expect(own.doors.remove(sam, id)).rejects.toThrow("FORBIDDEN");
    }
    // One that still is there counts, wherever it is among them.
    const another = await own.addDrive(sam);
    await (
      await write.addRelationship(another, postId, "child")
    ).readable;
    const { relations } = switchboard();
    const getIncoming = relations.getIncoming.bind(relations);
    const paged = vi
      .spyOn(relations, "getIncoming")
      .mockImplementation((id, types, paging) =>
        getIncoming(id, types, { cursor: paging?.cursor ?? "0", limit: 1 }),
      );
    await expect(checkHistory(postId, publicationId)).resolves.toMatchObject({
      ok: false,
      reason: expect.stringMatching(/doesn't belong here alone/) as string,
    });
    paged.mockRestore();
    await own.stop();
    reactor.activate();
  });
});

describe("a drive that hangs under another one", () => {
  /** Nobody but Sam sees this drive, not even the Switchboard. */
  async function hiddenDrive(): Promise<string> {
    const person = await reactor.person(sam);
    const { read, write } = person.client;
    const drive = await read.newDocument(driveDocumentType);
    drive.header.sig.publicKey = publicKeyOf(person.signer.app.key);
    const allow = (id: string, capability: Grant["capability"]): Grant => ({
      id,
      description: "",
      effect: "allow",
      principal: { address: sam },
      capability,
    });
    Object.assign(drive.state.auth, {
      version: 1,
      creator: person.signer.app.key,
      grants: [allow("w", { can: "execute" }), allow("r", { can: "read" })],
    });
    await (
      await write.create(drive)
    ).readable;
    return drive.header.id;
  }

  it.each([false, true])(
    "gives nobody a way in, and nobody goes on working (hidden: %s)",
    async (hides) => {
      const room = await reactor.newsroom();
      const mine = hides ? await hiddenDrive() : await reactor.addDrive(sam);
      // However that happened.
      const client = hides ? (await reactor.person(sam)).client : undefined;
      await linkLate(mine, room.driveId, client);
      const { read } = reactor.client;
      const seen = await read.getIncomingRelationships(room.driveId, "child");
      expect(seen.results).toHaveLength(hides ? 0 : 1);
      const { doors } = reactor;
      await expect(
        doors.send(sam, room.publicationId, joinList(sam)),
      ).rejects.toThrow("FORBIDDEN");
      if (ENFORCES) {
        const { admins } = room.groups;
        await expect(doors.send(sam, admins, joinAdmins(sam))).rejects.toThrow(
          "FORBIDDEN",
        );
        const [grant] = (await read.get(admins)).state.auth.grants;
        await expect(
          doors.send(
            sam,
            admins,
            setGrant({ grant: { ...grant, principal: { address: sam } } }),
          ),
        ).rejects.toThrow("FORBIDDEN");
      }
      await expect(
        doors.send(sam, room.driveId, renameDrive("Sam's")),
      ).rejects.toThrow("FORBIDDEN");
      await expectOutside(room, sam);
      await expect(
        room.run("mastheadUpdateSettings", { name: "New" }),
      ).rejects.toMatchObject(refusal("DRIVE_LINKED", /Ask them to undo it/));
    },
  );
});

describe("somebody who was removed", () => {
  it("can't come back through the drive they once made", async () => {
    const room = await reactor.newsroom();
    const { driveId, groups, publicationId } = room;
    await room.run("mastheadSetMemberRole", { id: eli, role: "ADMIN" });
    await reactor.run("mastheadRemoveMember", { driveId, id: ada }, eli);
    const { doors } = reactor;
    await expect(doors.grant(ada, driveId, ada, "WRITE")).rejects.toThrow(
      "FORBIDDEN",
    );
    await expect(doors.protect(ada, driveId, false)).rejects.toThrow(
      "FORBIDDEN",
    );
    if (ENFORCES) {
      await expect(
        doors.send(ada, groups.admins, joinAdmins(ada)),
      ).rejects.toThrow("FORBIDDEN");
    }
    await expect(doors.send(ada, publicationId, joinList(ada))).rejects.toThrow(
      "FORBIDDEN",
    );
    await expectOutside(room, ada);
  });
});

describe("a right to write to the drive", () => {
  it("is no right to change who is in, wherever it comes from", async () => {
    const room = await reactor.newsroom();
    // Only whoever runs the Switchboard could still give it.
    await reactor.permissions.grantPermission(room.driveId, sam, "WRITE", ada);
    const itself = (type: string, documentId: string) =>
      createAction(type, { documentId }, undefined, undefined, "document");
    for (const [id, action] of [
      ...(ENFORCES
        ? ([
            [room.groups.admins, joinAdmins(sam)],
            [
              room.groups.admins,
              itself("UPGRADE_DOCUMENT", room.groups.admins),
            ],
          ] as const)
        : []),
      [room.publicationId, joinList(sam)],
      // Nor to replace or delete what says so.
      [room.publicationId, itself("DELETE_DOCUMENT", room.publicationId)],
    ] as const) {
      await expect(reactor.doors.send(sam, id, action)).rejects.toThrow(
        "FORBIDDEN",
      );
    }
    await expectOutside(room, sam);
  });

  it("goes with the next change of members, or at the next start", async () => {
    const room = await reactor.newsroom();
    const { permissions } = reactor;
    await permissions.grantPermission(room.driveId, sam, "WRITE", ada);
    await permissions.grantPermission(room.driveId, eli, "ADMIN", ada);
    await permissions.grantOperationPermission(
      room.driveId,
      "ADD_FILE",
      sam,
      ada,
    );
    await reconcileMembers(room.publicationId);
    expect(permissions.grant(room.driveId, sam)).toBeUndefined();
    expect(permissions.grant(room.driveId, eli)).toBe("READ");
    // Only the Switchboard's own is left.
    expect(permissions.operations.get(room.driveId)?.get("ADD_FILE")).toEqual(
      new Set([reactor.key.toLowerCase()]),
    );
  });
});

describe("genuine documents of another publication", () => {
  let mine: Newsroom;
  beforeAll(async () => {
    mine = await reactor.newsroom();
  });

  it("aren't taken for the publication of a drive they are put in", async () => {
    const theirs = await reactor.addDrive(ada);
    await linkLate(theirs, mine.publicationId);
    await expect(findPublication(theirs)).resolves.toBeUndefined();
    const room = await reactor.newsroom();
    await linkLate(room.driveId, (await reactor.newsroom()).publicationId);
    await expect(findPublication(room.driveId)).resolves.toMatchObject({
      header: { id: room.publicationId },
    });
  });

  const FOREIGN = {
    ok: false,
    reason: expect.stringMatching(/wasn't created .*here/) as string,
  };

  it("can't be published as if they belonged to this one", async () => {
    const room = await reactor.newsroom();
    const check = (postId: string, publicationId = room.publicationId) =>
      expect(checkHistory(postId, publicationId)).resolves;
    const foreign = await mine.post(sam);
    await linkLate(room.driveId, foreign);
    await check(foreign).toEqual(FOREIGN);
    // Not even once it hangs here only.
    const { write } = reactor.client;
    await (
      await write.removeRelationship(mine.driveId, foreign, "child")
    ).readable;
    await check(foreign).toEqual(FOREIGN);

    const post = await room.post(eli);
    await check(post).toEqual({ ok: true });
    await check(post, mine.publicationId).toEqual(FOREIGN);
    // In its own publication, a post that hangs elsewhere too isn't safe.
    await linkLate(mine.driveId, post);
    await check(post).toEqual(FOREIGN);
  });

  it("count for a publication only if they name it and its drive", async () => {
    const room = await reactor.newsroom();
    const post = await reactor.readPost(await room.post(eli));
    /** A post of ours, but it isn't quite for here. */
    const make = (names: { driveId: string; publicationId: string }) =>
      createDocument({
        type: "masthead/post",
        listed: false,
        policy: { version: 1, grants: post.state.auth.grants },
        global: { ...post.state.global, ...names },
        driveId: names.driveId,
      });
    const { driveId, publicationId } = room;
    const other = await make({ driveId, publicationId: mine.publicationId });
    await expect(checkHistory(other, publicationId)).resolves.toEqual(FOREIGN);
    const moved = await make({ driveId: mine.driveId, publicationId });
    await linkLate(driveId, moved);
    const { write } = reactor.client;
    await (
      await write.removeRelationship(mine.driveId, moved, "child")
    ).readable;
    await expect(checkHistory(moved, publicationId)).resolves.toEqual(FOREIGN);
  });

  it.each(["the publication", ...(ENFORCES ? ["a group"] : [])])(
    "stop everything if %s hangs under another drive as well",
    async (what) => {
      const room = await reactor.newsroom();
      const post = await room.post(eli);
      const elsewhere = await reactor.addDrive(sam);
      const { groups, publicationId } = room;
      await linkLate(
        elsewhere,
        what === "a group" ? groups.editors : publicationId,
      );
      await expect(
        room.run("mastheadUpdateSettings", { name: "New" }),
      ).rejects.toMatchObject(refusal("DRIVE_LINKED", /Ask them to undo it/));
      await expect(checkHistory(post, publicationId)).resolves.toMatchObject({
        ok: false,
        reason: expect.stringMatching(/Open its drive/) as string,
      });
    },
  );

  it.each(["was given away", ...(ENFORCES ? ["has got other rules"] : [])])(
    "stop everything if the publication %s",
    async (what) => {
      const room = await reactor.newsroom();
      const { publicationId, driveId } = room;
      const post = await room.post(eli);
      if (what === "was given away") {
        await reactor.permissions.setDocumentOwner(publicationId, sam);
      } else {
        const { state } = await reactor.client.read.get(publicationId);
        const [grant] = state.auth.grants;
        const everyone = { ...grant, principal: { anyone: true } } as Grant;
        await expect(
          attempt(reactor.client, publicationId, [
            setGrant({ grant: everyone }),
          ]),
        ).resolves.toBe("applied");
      }
      await expect(findPublication(driveId)).resolves.toBeUndefined();
      await expect(
        room.run("mastheadUpdateSettings", { name: "New" }),
      ).rejects.toMatchObject(refusal("NOT_SET_UP", /isn't a publication/));
      await expect(checkHistory(post, publicationId)).resolves.toMatchObject({
        ok: false,
      });
    },
  );

  it.runIf(ENFORCES)(
    "stop everything if a group has got other rules",
    async () => {
      const room = await reactor.newsroom();
      const { editors } = room.groups;
      const [grant] = (await reactor.client.read.get(editors)).state.auth
        .grants;
      const everyone = { ...grant, principal: { anyone: true } } as Grant;
      await expect(
        attempt(reactor.client, editors, [setGrant({ grant: everyone })]),
      ).resolves.toBe("applied");
      await expect(
        room.run("mastheadUpdateSettings", { name: "New" }),
      ).rejects.toMatchObject(refusal("DRIVE_LINKED", /changed past Masthead/));
    },
  );
});

it("uses attempts that work where nothing stands in their way", async () => {
  const room = await reactor.newsroom();
  const { client } = reactor;
  // Else the tests above would prove nothing: the Switchboard signs these.
  if (ENFORCES) {
    await expect(
      attempt(client, room.groups.admins, [joinAdmins(sam)]),
    ).resolves.toBe("applied");
  }
  await expect(
    attempt(client, room.publicationId, [joinList(sam)]),
  ).resolves.toBe("applied");
});
