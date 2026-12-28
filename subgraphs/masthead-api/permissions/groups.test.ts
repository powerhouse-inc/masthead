import { createAction } from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import type { Role } from "../../../lib/roles.js";
import { PEOPLE, refusal } from "../testing.js";
import {
  attempt,
  createTestReactor,
  ENFORCES,
  type Newsroom,
  type TestReactor,
} from "../testing-reactor.js";
import { findPublication } from "./find.js";
import { peopleIn, reconcileMembers } from "./groups.js";
import { GROUP_OF } from "./policy.js";

const { admin, editor, author, stranger } = PEOPLE;
const at = "2026-01-01T00:00:00.000Z";
const ROLES: Role[] = ["ADMIN", "EDITOR", "AUTHOR"];

let reactor: TestReactor;
let room: Newsroom;
const log = vi.spyOn(console, "error").mockImplementation(() => {});
beforeAll(async () => {
  reactor = await createTestReactor();
}, 60_000);
beforeEach(async () => {
  room = await reactor.newsroom();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(() => {
  log.mockRestore();
  return reactor.stop();
});

/** What each of the three places says about a person. */
async function placesOf(person: string) {
  const publication = (await findPublication(room.driveId))!;
  const groups: Role[] = [];
  for (const role of ROLES) {
    if ((await peopleIn(publication, role)).includes(person)) groups.push(role);
  }
  return {
    grant: reactor.permissions.grant(room.driveId, person),
    groups,
    listed: publication.state.global.members.find(({ id }) => id === person)
      ?.role,
  };
}
const ALL = (role: Role) => ({ grant: "READ", groups: [role], listed: role });
/** In the list, and in no group: they can do nothing. */
const POWERLESS = { grant: "READ", groups: [], listed: "AUTHOR" };
const NOTHING = { grant: undefined, groups: [], listed: undefined };

const SAM = { id: stranger, name: "Sam", role: "EDITOR" };

describe("set-up", () => {
  it("makes the three groups, with the person in the admins", async () => {
    await expect(placesOf(admin)).resolves.toEqual(ALL("ADMIN"));
    await expect(placesOf(editor)).resolves.toEqual(ALL("EDITOR"));
    await expect(placesOf(author)).resolves.toEqual(ALL("AUTHOR"));
    await expect(placesOf(stranger)).resolves.toEqual(NOTHING);
  });
});

// The reactor itself refuses it. Without enforcement the door does, and its
// tests show that.
describe.runIf(ENFORCES)("a member", () => {
  const canRead = async (postId: string, address: string) =>
    Post.utils.isDocumentOfType(
      await reactor.client.read.get(postId, { subject: { address } }),
    );
  const comment = async (postId: string, address: string) =>
    (await reactor.person(address)).attempt(postId, [
      actions.addComment({
        id: crypto.randomUUID(),
        text: "Hm",
        by: { id: address },
        at,
      }),
    ]);
  const archive = async (postId: string, address: string) =>
    (await reactor.person(address)).attempt(postId, [
      actions.archive({ by: { id: address }, at }),
    ]);
  const { actions } = Post;

  it("gets in when added, and is out when removed", async () => {
    const postId = await room.post(author);
    await expect(comment(postId, stranger)).resolves.toBe("denied");
    // However the address is typed.
    const id = ` ${stranger.toUpperCase().replace("0X", "0x")} `;
    await room.run("mastheadAddMember", { ...SAM, id });
    await expect(placesOf(stranger)).resolves.toEqual(ALL("EDITOR"));
    await expect(canRead(postId, stranger)).resolves.toBe(true);
    await expect(comment(postId, stranger)).resolves.toBe("applied");
    await room.run("mastheadRemoveMember", { id });
    await expect(placesOf(stranger)).resolves.toEqual(NOTHING);
    await expect(canRead(postId, stranger)).resolves.toBe(false);
    await expect(comment(postId, stranger)).resolves.toBe("denied");
  });

  it("may do what the new role allows, and only that", async () => {
    const postId = await room.post(admin);
    await expect(archive(postId, author)).resolves.toBe("denied");
    await room.run("mastheadSetMemberRole", { id: author, role: "EDITOR" });
    await expect(placesOf(author)).resolves.toEqual(ALL("EDITOR"));
    await expect(archive(postId, author)).resolves.toBe("applied");
    await room.run("mastheadSetMemberRole", { id: author, role: "AUTHOR" });
    await expect(placesOf(author)).resolves.toEqual(ALL("AUTHOR"));
    await expect(archive(postId, author)).resolves.toBe("denied");
  });
});

// ── what a crash leaves behind ────────────────────────────────────────────

const group = (type: string, role: Role, address: string) =>
  attempt(reactor.client, room.groups[GROUP_OF[role]], [
    createAction(type, { address }, undefined, undefined, "global"),
  ]);
const list = (...actions: Parameters<typeof attempt>[2]) =>
  attempt(reactor.client, room.publicationId, actions);
const { addMember, setMemberRole } = Publication.actions;

describe("a change that a crash has cut short", () => {
  it("is undone if somebody was being added", async () => {
    const { permissions } = reactor;
    await permissions.grantPermission(room.driveId, stranger, "READ", admin);
    await reconcileMembers(room.publicationId);
    await expect(placesOf(stranger)).resolves.toEqual(NOTHING);
    if (!ENFORCES) return;
    await permissions.grantPermission(room.driveId, stranger, "READ", admin);
    await group("ADD_MEMBER", "EDITOR", stranger);
    await reconcileMembers(room.publicationId);
    await expect(placesOf(stranger)).resolves.toEqual(NOTHING);
  });

  it("is finished if somebody was being removed", async () => {
    await reactor.permissions.revokePermission(room.driveId, editor);
    await reconcileMembers(room.publicationId);
    await expect(placesOf(editor)).resolves.toEqual(NOTHING);
    if (!ENFORCES) return;
    await reactor.permissions.revokePermission(room.driveId, author);
    await group("REMOVE_MEMBER", "AUTHOR", author);
    await reconcileMembers(room.publicationId);
    await expect(placesOf(author)).resolves.toEqual(NOTHING);
  });

  it.runIf(ENFORCES).each([
    ["EDITOR", "AUTHOR"],
    ["EDITOR", "ADMIN"],
  ] as [Role, Role][])(
    "gives nobody more if a role was changing from %s to %s",
    async (from, to) => {
      // Out of the old group, and no further.
      await group("REMOVE_MEMBER", from, editor);
      await reconcileMembers(room.publicationId);
      await expect(placesOf(editor)).resolves.toEqual(POWERLESS);
      await expect(
        reactor.run("mastheadMe", { driveId: room.driveId }, editor),
      ).resolves.toMatchObject({
        member: null,
        reason: expect.stringMatching(/Ask an admin/) as string,
      });
      // And with the new one, but not yet in the list.
      await list(setMemberRole({ id: editor, role: from }));
      await group("ADD_MEMBER", to, editor);
      await reconcileMembers(room.publicationId);
      const left = to === "AUTHOR" ? ALL("AUTHOR") : POWERLESS;
      await expect(placesOf(editor)).resolves.toEqual(left);
      // An admin repeats it.
      await room.run("mastheadSetMemberRole", { id: editor, role: to });
      await expect(placesOf(editor)).resolves.toEqual(ALL(to));
    },
  );

  it.runIf(ENFORCES)("counts for nothing until it is repaired", async () => {
    // The list says more than the group, and the API writes by the list.
    await list(setMemberRole({ id: editor, role: "ADMIN" }));
    await expect(
      reactor.run(
        "mastheadUpdateSettings",
        { driveId: room.driveId, name: "Mine" },
        editor,
      ),
    ).rejects.toMatchObject(refusal("NOT_A_MEMBER", /Ask an admin/));
  });

  it("isn't left alone when it is just an entry in the list", async () => {
    await list(addMember({ id: stranger, name: "Sam", role: "ADMIN", at }));
    await reconcileMembers(room.publicationId);
    await expect(placesOf(stranger)).resolves.toEqual(NOTHING);
  });

  it("never costs a publication its only admin", async () => {
    await reactor.permissions.revokePermission(room.driveId, admin);
    await reconcileMembers(room.publicationId);
    await expect(placesOf(admin)).resolves.toMatchObject({
      groups: ["ADMIN"],
      listed: "ADMIN",
    });
  });

  it("isn't judged by the grants of an open drive", async () => {
    await reactor.permissions.setDocumentProtection(room.driveId, false);
    await reactor.permissions.revokePermission(room.driveId, author);
    await reconcileMembers(room.publicationId);
    await expect(placesOf(author)).resolves.toMatchObject({ listed: "AUTHOR" });
  });
});

it("changes nothing when all is well", async () => {
  const before = await Promise.all(Object.values(PEOPLE).map(placesOf));
  const execute = vi.spyOn(reactor.client.write, "execute");
  await reconcileMembers(room.publicationId);
  expect(execute).not.toHaveBeenCalled();
  await expect(
    Promise.all(Object.values(PEOPLE).map(placesOf)),
  ).resolves.toEqual(before);
});

// ── a step that fails ─────────────────────────────────────────────────────

describe("a change of which one step fails", () => {
  const GRANT = 0;
  /** The grant comes first, then the groups, and the list is last. */
  function fail(step: number) {
    const gone = () => Promise.reject(new Error("database is gone"));
    const { client, permissions } = reactor;
    if (step === GRANT) {
      vi.spyOn(permissions, "grantPermission").mockImplementationOnce(gone);
      vi.spyOn(permissions, "revokePermission").mockImplementationOnce(gone);
      return;
    }
    const execute = client.write.execute.bind(client.write);
    let count = 0;
    vi.spyOn(client.write, "execute").mockImplementation((...call) =>
      ++count === step ? gone() : execute(...call),
    );
  }

  // Without groups, the list is the first step after the grant.
  it.each(
    (
      [
        ["mastheadAddMember", GRANT, SAM, NOTHING, ALL("EDITOR")],
        ["mastheadAddMember", 1, SAM, NOTHING, ALL("EDITOR")],
        ["mastheadAddMember", 2, SAM, NOTHING, ALL("EDITOR")],
        ["mastheadRemoveMember", GRANT, { id: editor }, ALL("EDITOR"), NOTHING],
        ["mastheadRemoveMember", 1, { id: editor }, NOTHING, null],
        ["mastheadRemoveMember", 2, { id: editor }, NOTHING, null],
        [
          "mastheadSetMemberRole",
          1,
          { id: author, role: "ADMIN" },
          ALL("AUTHOR"),
          ALL("ADMIN"),
        ],
        [
          "mastheadSetMemberRole",
          2,
          { id: author, role: "ADMIN" },
          POWERLESS,
          ALL("ADMIN"),
        ],
        [
          "mastheadSetMemberRole",
          3,
          { id: author, role: "ADMIN" },
          POWERLESS,
          ALL("ADMIN"),
        ],
        [
          "mastheadSetMemberRole",
          3,
          { id: editor, role: "AUTHOR" },
          ALL("AUTHOR"),
          ALL("AUTHOR"),
        ],
      ] as const
    ).filter(([, step]) => ENFORCES || step <= 1),
  )("%s, step %i", async (name, step, args, left, again) => {
    fail(step);
    await expect(room.run(name, args)).rejects.toMatchObject(
      refusal("INCOMPLETE", /Reload the page.*try again/),
    );
    vi.restoreAllMocks();
    await expect(placesOf(args.id)).resolves.toEqual(left);
    if (!again) return;
    await room.run(name, args);
    await expect(placesOf(args.id)).resolves.toEqual(again);
  });
});
