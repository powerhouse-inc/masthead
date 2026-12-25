/**
 * How a stranger, or somebody who was removed, could get into a publication
 * past Masthead: through the drive, which the reactor doesn't guard, and through
 * the Switchboard, which signs whatever reaches it unsigned.
 */
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import {
  createAction,
  initializeAuth,
  setGrant,
  type Grant,
} from "document-model";
import { Publication } from "../../../document-models/publication/index.js";
import { PEOPLE, refusal, SET_UP } from "../testing.js";
import {
  attempt,
  createTestReactor,
  type Newsroom,
  type TestReactor,
} from "../testing-reactor.js";
import { checkHistory } from "./audit.js";
import { createDocument } from "./create.js";
import { findAll, findPublication, type DriveId } from "./find.js";
import { peopleIn, reconcileMembers } from "./groups.js";
import { publicKeyOf } from "./switchboard.js";

const { admin: ada, editor: eli, stranger: sam } = PEOPLE;

// Each test has a newsroom or two of its own.
vi.setConfig({ testTimeout: 20_000 });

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

const setUp = (driveId: string, person: string) =>
  reactor.run<{ publicationId: string; warning: string | null }>(
    "mastheadSetUp",
    { driveId, ...SET_UP },
    person,
  );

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
  await expect(peopleIn(room.groups, "ADMIN")).resolves.not.toContain(person);
  const publication = await findPublication(room.driveId);
  expect(publication?.state.global.members.map(({ id }) => id)).not.toContain(
    person,
  );
}

/** Links the documents as a job does that waited since the drive was open. */
const linkLate = async (parentId: string, childId: string) =>
  (await reactor.client.write.addRelationship(parentId, childId, "child"))
    .readable;

describe("a drive that hangs under another one", () => {
  /** Nobody but Sam sees this drive, not even the Switchboard. */
  async function hiddenDrive() {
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
    return { id: drive.header.id, person };
  }

  it("can't be set up, and stays as it is", async () => {
    const mine = await reactor.addDrive(sam);
    const driveId = await reactor.addDrive(ada);
    // The drive is new, so it is open.
    await reactor.doors.link(sam, mine, driveId);
    await expect(setUp(driveId, ada)).rejects.toMatchObject(
      refusal("DRIVE_LINKED", /under another .*new drive/),
    );
    await expect(findPublication(driveId)).resolves.toBeUndefined();
    await expect(
      findAll({ type: "powerhouse/reactor-group", parentId: driveId }),
    ).resolves.toEqual([]);
    expect(reactor.permissions.owners.get(driveId)).toBe(ada);
    await expect(
      reactor.run("mastheadMe", { driveId }, ada),
    ).resolves.toMatchObject({
      maySetUp: false,
      reason: expect.stringMatching(/under another/) as string,
    });
  });

  it("can't either if the other one hides", async () => {
    const { id, person } = await hiddenDrive();
    const driveId = await reactor.addDrive(ada);
    const linked = await person.client.write.addRelationship(
      id,
      driveId,
      "child",
    );
    await linked.readable;
    const { read } = reactor.client;
    const seen = await read.getIncomingRelationships(driveId, "child");
    expect(seen.results).toEqual([]);
    await expect(setUp(driveId, ada)).rejects.toMatchObject(
      refusal("DRIVE_LINKED", /publication there\.$/),
    );
  });

  it("tells who put it there, if they signed that", async () => {
    const mine = await reactor.addDrive(sam);
    await reactor.doors.protect(sam, mine, true);
    const driveId = await reactor.addDrive(ada);
    const { write } = (await reactor.person(sam)).client;
    await (
      await write.addRelationship(mine, driveId, "child")
    ).readable;
    await expect(setUp(driveId, ada)).rejects.toMatchObject(
      refusal("DRIVE_LINKED", new RegExp(`there\\. ${sam} put it there`)),
    );
  });

  it("gives nobody a way in if it was linked at the last moment", async () => {
    const room = await reactor.newsroom();
    const mine = await reactor.addDrive(sam);
    await linkLate(mine, room.driveId);
    const { doors } = reactor;
    await expect(
      doors.send(sam, room.groups.admins, joinAdmins(sam)),
    ).rejects.toThrow("FORBIDDEN");
    await expect(
      doors.send(sam, room.publicationId, joinList(sam)),
    ).rejects.toThrow("FORBIDDEN");
    const [grant] = (await reactor.client.read.get(room.groups.admins)).state
      .auth.grants;
    await expect(
      doors.send(
        sam,
        room.groups.admins,
        setGrant({ grant: { ...grant, principal: { address: sam } } }),
      ),
    ).rejects.toThrow("FORBIDDEN");
    await expectOutside(room, sam);
    // And nobody goes on working in it.
    await expect(
      room.run("mastheadUpdateSettings", { name: "New" }),
    ).rejects.toMatchObject(refusal("DRIVE_LINKED", /new drive/));
  });
});

describe("a drive to which somebody has given a policy", () => {
  it("can't be set up: they could shut out Masthead with it", async () => {
    const driveId = await reactor.addDrive(ada);
    const mine: Grant = {
      id: "mine",
      description: "",
      effect: "allow",
      principal: { address: sam },
      capability: { can: "execute" },
    };
    const others: Grant = {
      ...mine,
      id: "others",
      principal: { anyone: true },
      capability: { can: "read" },
    };
    await reactor.doors.send(
      sam,
      driveId,
      initializeAuth({ version: 1, grants: [mine, others] }),
    );
    await expect(setUp(driveId, ada)).rejects.toMatchObject(
      refusal("DRIVE_HAS_RULES", /new drive/),
    );
    expect(reactor.permissions.owners.get(driveId)).toBe(ada);
  });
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
    await expect(
      doors.send(ada, groups.admins, joinAdmins(ada)),
    ).rejects.toThrow("FORBIDDEN");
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
      [room.groups.admins, joinAdmins(sam)],
      [room.publicationId, joinList(sam)],
      // Nor to replace or delete what says so.
      [room.groups.admins, itself("UPGRADE_DOCUMENT", room.groups.admins)],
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
    expect(
      permissions.operations.get(room.driveId)?.get("ADD_FILE")?.size,
    ).toBe(0);
  });
});

describe("genuine documents of another publication", () => {
  let mine: Newsroom;
  beforeAll(async () => {
    mine = await reactor.newsroom();
  });

  it("aren't taken for the publication of a drive they are put in", async () => {
    const driveId = await reactor.addDrive(ada);
    await linkLate(driveId, mine.publicationId);
    const { publicationId } = await setUp(driveId, ada);
    expect(publicationId).not.toBe(mine.publicationId);
    await expect(findPublication(driveId)).resolves.toMatchObject({
      header: { id: publicationId },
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

  it.each(["the publication", "a group"])(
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
      ).rejects.toMatchObject(refusal("DRIVE_LINKED", /new drive/));
      await expect(checkHistory(post, publicationId)).resolves.toMatchObject({
        ok: false,
        reason: expect.stringMatching(/Open its drive/) as string,
      });
    },
  );

  it("stop everything if a group has got other rules", async () => {
    const room = await reactor.newsroom();
    const { editors } = room.groups;
    const [grant] = (await reactor.client.read.get(editors)).state.auth.grants;
    const everyone = { ...grant, principal: { anyone: true } } as Grant;
    await expect(
      attempt(reactor.client, editors, [setGrant({ grant: everyone })]),
    ).resolves.toBe("applied");
    await expect(
      room.run("mastheadUpdateSettings", { name: "New" }),
    ).rejects.toMatchObject(refusal("DRIVE_LINKED", /changed past Masthead/));
  });
});

describe("a drive full of other things", () => {
  it("still shows its publication", async () => {
    const driveId: DriveId = await reactor.addDrive(ada);
    // The reactor's search below a parent stops after a hundred.
    for (let n = 0; n < 101; n++) {
      const plain = await reactor.client.read.newDocument(driveDocumentType);
      await (
        await reactor.client.write.create(plain, driveId)
      ).readable;
    }
    const { publicationId } = await setUp(driveId, ada);
    await expect(findPublication(driveId)).resolves.toMatchObject({
      header: { id: publicationId },
    });
    await expect(setUp(driveId, ada)).resolves.toMatchObject({ publicationId });
    const all = await findAll({ type: driveDocumentType, parentId: driveId });
    expect(all).toHaveLength(101);
  }, 30_000);
});

it("uses attempts that work where nothing stands in their way", async () => {
  const room = await reactor.newsroom();
  const { client } = reactor;
  // Else the tests above would prove nothing: the Switchboard signs these.
  await expect(
    attempt(client, room.groups.admins, [joinAdmins(sam)]),
  ).resolves.toBe("applied");
  await expect(
    attempt(client, room.publicationId, [joinList(sam)]),
  ).resolves.toBe("applied");
});
