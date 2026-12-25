import {
  driveDocumentModelModule,
  setDriveName,
} from "@powerhousedao/shared/document-drive";
import { createAction, decide, type Action } from "document-model";
import {
  destinationFingerprint,
  fingerprint,
} from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import { can, type Action as Doing, type Role } from "../../../lib/roles.js";
import { PEOPLE } from "../testing.js";
import {
  attempt,
  createTestReactor,
  newSigner,
  now,
  type Newsroom,
  type Outcome,
  type Step,
  type TestReactor,
} from "../testing-reactor.js";
import {
  DISCUSS,
  DRIVE_OPERATIONS,
  EDIT_POSTS,
  GROUP_OPERATIONS,
  groupPolicy,
  groupsOf,
  postPolicy,
  PUBLICATION_OPERATIONS,
  publicationPolicy,
  SERVER_ONLY,
  WRITE_POST,
} from "./policy.js";

const { actions } = Post;

const operationsOf = (model: {
  documentModel: {
    global: {
      specifications: {
        modules: { operations: { name: string | null }[] }[];
      }[];
    };
  };
}) =>
  (model.documentModel.global.specifications.at(-1)?.modules ?? []).flatMap(
    ({ operations }) => operations.map(({ name }) => name),
  );

/** The same names, each once, in whatever order. */
function expectSame(listed: string[], operations: (string | null)[]) {
  expect(new Set(listed).size).toBe(listed.length);
  expect(new Set(listed)).toEqual(new Set(operations));
}

const GROUPS = { admins: "group-1", editors: "group-2", authors: "group-3" };
const KEY = "did:key:server";

describe("the lists", () => {
  it("name every operation of a post once", () => {
    const listed = [...WRITE_POST, ...DISCUSS, ...EDIT_POSTS, ...SERVER_ONLY];
    expectSame(listed, operationsOf(Post));
  });

  it("name every operation of a publication", () => {
    expectSame(PUBLICATION_OPERATIONS, operationsOf(Publication));
  });

  it("give each role what lib/roles.ts says", () => {
    const needs: Record<string, Doing> = {
      ...Object.fromEntries(WRITE_POST.map((type) => [type, "editPost"])),
      SUBMIT: "submitPost",
      WITHDRAW: "submitPost",
      ADD_COMMENT: "comment",
      REVIEW: "review",
      REVIEW_DESTINATION: "review",
      REOPEN_DESTINATION: "handleDelivery",
      ARCHIVE: "archive",
      RESTORE: "archive",
    };
    const group = { ADMIN: "admins", EDITOR: "editors", AUTHOR: "authors" };
    const { grants } = postPolicy(KEY, GROUPS);
    for (const [operation, doing] of Object.entries(needs)) {
      for (const role of ["ADMIN", "EDITOR", "AUTHOR"] as Role[]) {
        for (const own of [true, false]) {
          const id = PEOPLE.author;
          const answer = decide(
            { version: 1, grants },
            { address: id, key: "did:key:theirs" },
            { verb: "execute", scope: "global", operation },
            {
              "group-1": { members: [] },
              "group-2": { members: [] },
              "group-3": { members: [] },
              [GROUPS[group[role] as keyof typeof GROUPS]]: { members: [id] },
            },
            {
              scopeState: { author: { id: own ? id : PEOPLE.admin } },
              actionInput: { by: { id } },
            },
          );
          expect([operation, role, own, answer]).toEqual([
            operation,
            role,
            own,
            can(role, doing, own) ? "allow" : "deny",
          ]);
        }
      }
    }
  });
});

describe("the policies", () => {
  it("name no person", () => {
    const all = [
      publicationPolicy(KEY, GROUPS),
      postPolicy(KEY, GROUPS),
      groupPolicy(KEY),
    ];
    expect(JSON.stringify(all)).not.toMatch(/0x|"address"/);
  });

  it("tell their groups", () => {
    expect(groupsOf(postPolicy(KEY, GROUPS).grants)).toEqual(GROUPS);
    expect(groupsOf(publicationPolicy(KEY, GROUPS).grants)).toEqual(GROUPS);
    expect(groupsOf(groupPolicy(KEY).grants)).toBeUndefined();
  });
});

// ── what the reactor makes of them ────────────────────────────────────────

const at = "2026-01-01T00:00:00.000Z";
type By = { id: string };
const ada = { id: PEOPLE.author };
const admin = { id: PEOPLE.admin };

let reactor: TestReactor;
let room: Newsroom;
beforeAll(async () => {
  reactor = await createTestReactor();
  room = await reactor.newsroom();
}, 60_000);
afterAll(() => reactor.stop());

/** Lets anyone review, so that only the policy says no. */
const rules = {
  requiredApprovals: 1,
  allowSelfApproval: true,
  reviewers: Object.values(PEOPLE),
};
const c = { channelId: "blog" };
const image = {
  id: "m",
  ref: "attachment://v1:abc",
  kind: "IMAGE",
  mimeType: "image/jpeg",
  bytes: 1000,
  alt: "x",
  aiGenerated: false,
} as const;
let count = 0;

const write = actions.editContent({ title: "T", body: "B", by: ada, at });
const goTo = (by: By) =>
  actions.setDestinations({
    destinations: [{ ...c, role: "MAIN", delayMinutes: 0 }],
    by,
    at,
  });
const review =
  (by: By): Step =>
  (post) =>
    actions.review({
      id: `r${++count}`,
      verdict: "APPROVE",
      contentHash: fingerprint(post),
      rules,
      by,
      at,
    });
const start: Step = (post) =>
  actions.startPublishing({
    deliveries: [{ ...c, status: "QUEUED" }],
    contentHash: fingerprint(post),
    rules,
    at: "2026-01-03T00:00:00.000Z",
  });
const delivered = (status: "SENT" | "FAILED") =>
  actions.recordDelivery({
    ...c,
    status,
    url: status === "SENT" ? "https://a.example/x" : null,
    error: status === "SENT" ? null : "No",
    attempts: 1,
    at,
  });
const addImage = actions.addMedia({ ...image, by: ada, at });
const comment = (by: By) => actions.addComment({ id: "c", text: "Hm", by, at });

const written = [goTo(ada), write];
const submitted = [...written, actions.submit({ by: ada, at })];
const slot = actions.schedule({
  slotAt: "2026-01-02T00:00:00.000Z",
  by: admin,
  at,
});
const approved = [...submitted, review(admin), slot];
const started = [...approved, start];
const failed = [...started, delivered("FAILED")];
const reopen = (by: By) =>
  actions.reopenDestination({ ...c, text: "Again", by, at });

/** For each operation: what happened before, and an action that then works. */
const POST: Record<string, [Step[], (by: By) => Step]> = {
  SET_UP: [
    [],
    (by) =>
      actions.setUp({
        publicationId: "p",
        driveId: "d",
        title: "",
        status: "DRAFT",
        by,
        at,
      }),
  ],
  EDIT_CONTENT: [written, (by) => actions.editContent({ body: "New", by, at })],
  EDIT_BRIEF: [written, (by) => actions.editBrief({ brief: "New", by, at })],
  ADD_MEDIA: [written, (by) => actions.addMedia({ ...image, by, at })],
  UPDATE_MEDIA: [
    [addImage],
    (by) => actions.updateMedia({ id: "m", alt: "y", by, at }),
  ],
  REMOVE_MEDIA: [[addImage], (by) => actions.removeMedia({ id: "m", by, at })],
  SET_COVER: [[addImage], (by) => actions.setCover({ mediaId: "m", by, at })],
  SET_DESTINATIONS: [[], goTo],
  EDIT_DESTINATION: [
    written,
    (by) => actions.editDestination({ ...c, text: "t", by, at }),
  ],
  REMOVE_DESTINATION: [
    written,
    (by) => actions.removeDestination({ ...c, by, at }),
  ],
  SUBMIT: [written, (by) => actions.submit({ by, at })],
  WITHDRAW: [submitted, (by) => actions.withdraw({ by, at })],
  REVIEW: [submitted, review],
  RETURN_TO_REVIEW: [
    approved,
    () => actions.returnToReview({ reason: "r", at }),
  ],
  SCHEDULE: [written, (by) => actions.schedule({ slotAt: at, by, at })],
  UNSCHEDULE: [[slot], (by) => actions.unschedule({ by, at })],
  MARK_MISSED: [[slot], () => actions.markMissed({ reason: "TOO_LATE", at })],
  START_PUBLISHING: [approved, () => start],
  RECORD_DELIVERY: [started, () => delivered("SENT")],
  REOPEN_DESTINATION: [failed, reopen],
  REVIEW_DESTINATION: [
    [...failed, reopen(admin)],
    (by) => (post) =>
      actions.reviewDestination({
        ...c,
        verdict: "APPROVE",
        contentHash: destinationFingerprint(post, "blog"),
        rules,
        by,
        at,
      }),
  ],
  TAKE_OFF_BLOG: [
    [...started, delivered("SENT")],
    (by) => actions.takeOffBlog({ by, at }),
  ],
  ADD_COMMENT: [[], comment],
  REMOVE_COMMENT: [
    [comment(ada)],
    (by) => actions.removeComment({ id: "c", by, at }),
  ],
  REMOVE_OWN_COMMENT: [
    [],
    (by) => actions.removeOwnComment({ id: "own", by, at }),
  ],
  ARCHIVE: [written, (by) => actions.archive({ by, at })],
  RESTORE: [
    [actions.archive({ by: admin, at })],
    (by) => actions.restore({ by, at }),
  ],
};

/** What a comment's own author is to remove must be there, for each caller. */
const before = (operation: string, by: By): Step[] =>
  operation === "REMOVE_OWN_COMMENT"
    ? [actions.addComment({ id: "own", text: "Hm", by, at })]
    : POST[operation][0];

/** Straight to the reactor, without the client that signs. */
async function unsigned(postId: string, action: Action): Promise<Outcome> {
  const { id } = await reactor.reactor.execute(postId, "main", [action]);
  const { error } = await reactor.client.read.waitForJob(id);
  if (!error) return "applied";
  return /unsigned|denied/i.test(error.message)
    ? "denied"
    : `refused: ${error.message}`;
}

const MEMBERS = [...WRITE_POST, ...DISCUSS];
const CALLERS = {
  admin: { by: admin, may: [...MEMBERS, ...EDIT_POSTS] },
  editor: { by: { id: PEOPLE.editor }, may: [...MEMBERS, ...EDIT_POSTS] },
  "author, on their own": { by: ada, may: MEMBERS },
  "author, on another's": { by: { id: PEOPLE.reader }, may: DISCUSS },
  stranger: { by: { id: PEOPLE.stranger }, may: [] as string[] },
  nobody: { by: null, may: [] as string[] },
  Switchboard: { by: null, may: SERVER_ONLY },
};

type Caller = keyof typeof CALLERS;

async function send(who: Caller, postId: string, step: Step): Promise<Outcome> {
  const { global } = (await reactor.readPost(postId)).state;
  const action = (now(step) as (post: object) => Action)(global);
  const { by } = CALLERS[who];
  if (who === "nobody") return unsigned(postId, action);
  if (!by) return attempt(reactor.client, postId, [action]);
  return (await reactor.person(by.id)).attempt(postId, [action]);
}

describe("the reactor lets do", () => {
  it.each(Object.keys(POST))("%s only who may", async (operation) => {
    const make = POST[operation][1];
    const prepared = async (by: By) => {
      const postId = await room.post(ada.id);
      await reactor.play(postId, ...before(operation, by).map(now));
      return postId;
    };
    const shared = await prepared(ada);
    const { state } = await reactor.readPost(shared);
    for (const who of Object.keys(CALLERS) as Caller[]) {
      const by = CALLERS[who].by ?? ada;
      if (CALLERS[who].may.includes(operation)) continue;
      const outcome = await send(who, shared, make(by));
      expect([who, outcome]).toEqual([who, "denied"]);
    }
    expect((await reactor.readPost(shared)).state).toEqual(state);

    for (const who of Object.keys(CALLERS) as Caller[]) {
      const by = CALLERS[who].by ?? ada;
      if (!CALLERS[who].may.includes(operation)) continue;
      const outcome = await send(who, await prepared(by), make(by));
      // The post is set up already, says the reducer, and not the policy.
      const expected = operation === "SET_UP" ? /set up/ : /^applied$/;
      expect([who, outcome]).toEqual([who, expect.stringMatching(expected)]);
    }
  });

  it.each(Object.keys(CALLERS) as Caller[])(
    "the %s nothing that no list names",
    async (who) => {
      const postId = await room.post(ada.id);
      await reactor.play(postId, ...written.map(now));
      const { header, state } = await reactor.readPost(postId);
      const [last] = (await reactor.operations(postId)).slice(-1);
      const by = CALLERS[who].by ?? ada;
      const raw = (type: string, input: object) =>
        createAction(type, input, undefined, undefined, "global");
      const unknown = [
        actions.setSlug("evil"),
        actions.setPreferredEditor("evil"),
        actions.noop(),
        // What undo and redo come down to.
        raw("RETRACT", { target: last.action.id }),
        raw("WHATEVER", { by }),
        // Everyone who can open the drive sees a name.
        actions.setName("evil"),
      ];
      for (const action of unknown) {
        const outcome = await send(who, postId, action);
        expect([action.type, outcome]).toEqual([action.type, "denied"]);
      }
      const after = await reactor.readPost(postId);
      expect(after.state).toEqual(state);
      expect(after.header).toEqual(header);
    },
  );
});

describe("the reactor lets nobody but the Switchboard", () => {
  const people = ["admin", "editor", "author", "stranger"] as const;

  it.each(["publication", "group"])("change a %s", async (kind) => {
    const isGroup = kind === "group";
    const id = isGroup ? room.groups.editors : room.publicationId;
    const { state } = await reactor.client.read.get(id);
    for (const type of isGroup ? GROUP_OPERATIONS : PUBLICATION_OPERATIONS) {
      const action = () =>
        createAction(
          type,
          { address: PEOPLE.stranger, by: ada, id: "x", name: "x" },
          undefined,
          undefined,
          "global",
        );
      for (const who of people) {
        const person = await reactor.person(PEOPLE[who]);
        const outcome = await person.attempt(id, [action()]);
        expect([type, who, outcome]).toEqual([type, who, "denied"]);
      }
      await expect(unsigned(id, action())).resolves.toBe("denied");
    }
    expect((await reactor.client.read.get(id)).state).toEqual(state);
  });

  it("undo anything in them, and not even the Switchboard", async () => {
    const { write } = reactor.client;
    for (const id of [room.publicationId, room.groups.editors]) {
      await expect(
        write.undo(id).then((handle) => handle.readable),
      ).rejects.toThrow(/Authorization denied/);
    }
  });
});

describe("a publication's drive", () => {
  const people = [...Object.values(PEOPLE), undefined];

  it("has a list for each operation of its model", () => {
    const { specifications } = driveDocumentModelModule.documentModel.global;
    const operations = (specifications.at(-1)?.modules ?? []).flatMap(
      (one) => one.operations,
    );
    const shared = operations.filter(({ scope }) => scope !== "local");
    expect(new Set(shared.map(({ name }) => name))).toEqual(
      new Set(DRIVE_OPERATIONS),
    );
  });

  /** What a workflow of anybody's can ask, without the Switchboard's tables. */
  it("can be changed by nobody, whoever asks the reactor alone", async () => {
    const id = room.driveId;
    const link = { sourceId: id, targetId: room.publicationId };
    const attempts: [scope: string, type: string, input: unknown][] = [
      ...DRIVE_OPERATIONS.map((type): [string, string, unknown] => [
        "global",
        type,
        { id: "x", name: "x" },
      ]),
      ["global", "SET_NAME", "x"],
      ["global", "SET_PREFERRED_EDITOR", "x"],
      ["global", "UNDO", {}],
      ["local", "SET_SHARING_TYPE", { type: "public" }],
      ["local", "ADD_LISTENER", {}],
      ["document", "DELETE_DOCUMENT", { documentId: id }],
      ["document", "UPGRADE_DOCUMENT", { documentId: id }],
      ["document", "ADD_RELATIONSHIP", { ...link, relationshipType: "child" }],
      ["document", "REMOVE_RELATIONSHIP", link],
      ["auth", "INITIALIZE_AUTH", { version: 1, grants: [] }],
      ["auth", "SET_GRANT", {}],
      ["auth", "REMOVE_GRANT", { id: "server" }],
    ];
    const candidates = attempts.map(([scope, type, input]) => ({
      scope,
      type,
      input,
    }));
    for (const address of people) {
      const { evaluations } = await reactor.client.write.evaluateActions(
        id,
        "main",
        candidates,
        { address },
      );
      expect(
        evaluations.map(({ decision }, n) => [candidates[n].type, decision]),
      ).toEqual(candidates.map(({ type }) => [type, "deny"]));
    }
    // It has no name of its own, and even the Switchboard can't give it one.
    await expect(
      attempt(reactor.client, id, [actions.setName("x")]),
    ).resolves.toBe("denied");
    // And one of them for real, signed by the person.
    const { state } = await reactor.client.read.get(id);
    for (const address of Object.values(PEOPLE)) {
      const person = await reactor.person(address);
      await expect(
        person.attempt(id, [setDriveName({ name: "Mine" })]),
      ).resolves.toBe("denied");
    }
    expect((await reactor.client.read.get(id)).state).toEqual(state);
  });

  it("shows members all of it, and the others not even its name", async () => {
    for (const address of people) {
      const { header, state } = await reactor.client.read.get(room.driveId, {
        subject: { address },
      });
      const isMember = address !== undefined && address !== PEOPLE.stranger;
      expect(JSON.stringify([header, state]).includes("The Daily")).toBe(
        isMember,
      );
      // Connect can't show a drive without its local part.
      expect("local" in state).toBe(isMember);
    }
  });
});

it("doesn't take what the Switchboard signs for its wallet's owner's", async () => {
  // Whoever ran `ph login` is an admin of the publication, too.
  const server = await newSigner(PEOPLE.admin, "switchboard");
  const other = await createTestReactor({ server });
  const daily = await other.newsroom();
  const postId = await daily.post(ada.id);
  await other.play(postId, ...submitted.map(now));
  const { global } = (await other.readPost(postId)).state;
  const approval = (review(admin) as (post: object) => Action)(global);
  await expect(attempt(other.client, postId, [approval])).resolves.toBe(
    "denied",
  );
  await expect(
    (await other.newPerson(PEOPLE.admin)).attempt(postId, [approval]),
  ).resolves.toBe("applied");
  await other.stop();
  reactor.activate();
}, 30_000);

it("shows a draft to members only", async () => {
  const postId = await room.post(ada.id);
  const seenBy = async (address?: string) => {
    const post = await reactor.client.read.get(postId, {
      subject: { address },
    });
    return Post.utils.isDocumentOfType(post);
  };
  for (const [who, address] of Object.entries(PEOPLE)) {
    await expect(seenBy(address)).resolves.toBe(who !== "stranger");
  }
  await expect(seenBy()).resolves.toBe(false);
});
