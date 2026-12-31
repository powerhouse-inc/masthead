/** Who may open a drive, and how little is looked up for it. */
import {
  DocumentPermissionSnapshot,
  PermissionCache,
  type Context,
} from "@powerhousedao/reactor-api";
import type { DriveId } from "./permissions/find.js";
import { forgetRooms } from "./room/rooms.js";
import { PEOPLE, refusal } from "./testing.js";
import { Permissions } from "./testing-permissions.js";
import {
  createTestReactor,
  type Newsroom,
  type TestReactor,
} from "./testing-reactor.js";

const { admin: ada, author: bo, reader: rae, stranger: sam } = PEOPLE;
const root = `0x${"99".repeat(20)}`;

/** With the cache that a Switchboard has: only its own writes clear it. */
class CachedPermissions extends Permissions {
  override readonly permissionCache = new PermissionCache((ids) =>
    this.loadPermissionSnapshots(ids),
  );

  // Copies, or what is kept would change by itself.
  override async loadPermissionSnapshots(ids: string[]) {
    const found = await super.loadPermissionSnapshots(ids);
    return new Map(
      [...found].map(([id, { isProtected, ownerAddress }]) => [
        id,
        new DocumentPermissionSnapshot(
          ...([id, isProtected, ownerAddress] as const),
          new Map(this.grants.get(id)),
          new Map(this.operations.get(id)),
        ),
      ]),
    );
  }

  override async grantPermission(
    ...args: Parameters<Permissions["grantPermission"]>
  ) {
    const granted = await super.grantPermission(...args);
    this.permissionCache.invalidate(args[0]);
    return granted;
  }

  override async revokePermission(id: string, address: string) {
    await super.revokePermission(id, address);
    this.permissionCache.invalidate(id);
  }

  override async setDocumentProtection(id: string, on: boolean) {
    await super.setDocumentProtection(id, on);
    this.permissionCache.invalidate(id);
  }

  override async setDocumentOwner(id: string, address: string) {
    await super.setDocumentOwner(id, address);
    this.permissionCache.invalidate(id);
  }
}

let reactor: TestReactor;
let room: Newsroom;
beforeAll(async () => {
  const permissions = new CachedPermissions();
  reactor = await createTestReactor({ permissions, admins: [root] });
  room = await reactor.newsroom();
}, 60_000);
afterEach(() => void vi.restoreAllMocks());
afterAll(() => reactor.stop());

const poll = (who: string, since?: string) =>
  reactor.run<{ mark: string }>(
    "mastheadRoom",
    { driveId: room.driveId, since },
    who,
  );
const mayRead = (id: string, address?: string, subgraph = reactor.subgraph) =>
  subgraph.canReadDocument(
    id as DriveId,
    { user: address && { address } } as unknown as Context,
  );

it("looks up no parents of the drive when a member's page asks again", async () => {
  forgetRooms();
  let { mark } = await poll(bo);
  const lookups = vi.spyOn(reactor.client.read, "getIncomingRelationships");
  for (let count = 0; count < 5; count++) ({ mark } = await poll(bo, mark));
  await reactor.run("mastheadLookAt", { driveId: room.driveId }, bo);
  const ofDrive = lookups.mock.calls.filter(([id]) => id === room.driveId);
  expect(ofDrive).toHaveLength(0);
});

it("refuses somebody the next time their page asks after they were removed", async () => {
  const { mark } = await poll(rae);
  await poll(rae, mark);
  await room.run("mastheadRemoveMember", { id: rae });
  await expect(poll(rae, mark)).rejects.toMatchObject(
    refusal("FORBIDDEN", /can't open this drive/),
  );
  // The right to open the drive alone isn't enough.
  await reactor.permissions.grantPermission(room.driveId, rae, "READ", ada);
  await expect(poll(rae, mark)).rejects.toMatchObject(
    refusal("NOT_A_MEMBER", /You aren't a member/),
  );
});

it("lets the Switchboard decide wherever somebody has no grant of their own", async () => {
  const { permissions } = reactor;
  const postId = await room.post(bo);
  const owned = await reactor.addDrive();
  await permissions.setDocumentOwner(owned, sam);
  await permissions.setDocumentProtection(owned, true);
  const open = await reactor.addDrive();
  for (const [id, who, may] of [
    [room.driveId, bo, true],
    [room.driveId, sam, false],
    [room.driveId, undefined, false],
    // By their right to the drive that it hangs in.
    [postId, bo, true],
    [postId, sam, false],
    [owned, sam, true],
    [owned, bo, false],
    [open, sam, true],
    [open, undefined, true],
  ] as const) {
    await expect(mayRead(id, who)).resolves.toBe(may);
  }
});

it("asks for no grant of whoever runs the Switchboard", async () => {
  const grants = vi.spyOn(reactor.permissions, "getUserPermission");
  await expect(mayRead(room.driveId, root)).resolves.toBe(true);
  expect(grants).not.toHaveBeenCalled();
});

it("gives the Switchboard's answer where it has no permissions per document", async () => {
  const without = Object.create(reactor.subgraph, {
    documentPermissionService: { value: undefined },
  }) as typeof reactor.subgraph;
  await expect(mayRead(room.driveId, bo, without)).resolves.toBe(true);
  await expect(mayRead(room.driveId, sam, without)).resolves.toBe(false);
});
