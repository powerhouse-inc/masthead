/**
 * The door on a real reactor. Everything that is refused here has a signature
 * that the reactor would take, unless the test is about the signature.
 */
import { createAction, hashActionV2, type Action } from "document-model";
import {
  destinationFingerprint,
  fingerprint,
} from "../../document-models/post/fingerprint.js";
import { Post } from "../../document-models/post/index.js";
import { Publication } from "../../document-models/publication/index.js";
import { LIMITS } from "../../lib/limits.js";
import { rulesOf } from "../../lib/publication.js";
import * as approved from "./approved.js";
import type { ApprovedVersion } from "./approved.js";
import { AHEAD_MS } from "./door-checks.js";
import { withLock } from "./locks.js";
import { checkHistory } from "./permissions/audit.js";
import { findPublication } from "./permissions/find.js";
import {
  DISCUSS,
  EDIT_POSTS,
  SERVER_ONLY,
  WRITE_POST,
} from "./permissions/policy.js";
import { postLock } from "./post-access.js";
import { PEOPLE, refusal } from "./testing.js";
import {
  attempt,
  createTestReactor,
  ENFORCES,
  dated,
  newSigner,
  signed,
  type Changed,
  type Newsroom,
  type Step,
  type TestReactor,
} from "./testing-reactor.js";

const { actions } = Post;

/** Bo writes. Eli, Cy and Di are editors, Ada is the admin. */
const bo = { id: PEOPLE.author };
const eli = { id: PEOPLE.editor };
const ada = { id: PEOPLE.admin };
const cy = { id: `0x${"c7".repeat(20)}` };
const di = { id: `0x${"d1".repeat(20)}` };
/** Another author. */
const rae = { id: PEOPLE.reader };
const SECRET = "Merger with Acme on Friday";

let reactor: TestReactor;
let room: Newsroom;
let letter: string;
/** Takes posts that stand on their own. */
let toots: string;
const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
const log = vi.spyOn(console, "error").mockImplementation(() => {});
beforeAll(async () => {
  reactor = await createTestReactor({ admins: [`0x${"99".repeat(20)}`] });
  room = await reactor.newsroom();
  await room.run("mastheadAddMember", { ...cy, name: "Cy", role: "EDITOR" });
  await room.run("mastheadAddMember", { ...di, name: "Di", role: "EDITOR" });
  letter = (await room.run("mastheadAddChannel", {
    moduleId: "substack",
    name: "Letter",
    address: "https://daily.substack.com",
  })) as string;
  toots = (await room.run("mastheadAddChannel", {
    moduleId: "mastodon",
    name: "Toots",
  })) as string;
  // As if somebody had signed in there.
  await attempt(reactor.client, room.publicationId, [
    Publication.actions.setChannelConnection({ id: toots, state: "CONNECTED" }),
  ]);
}, 60_000);
afterEach(() => {
  // What a person does wrong isn't a failure of ours. The reactor does say on
  // the console whom it refuses.
  expect(JSON.stringify(log.mock.calls)).not.toContain("[masthead]");
  log.mockClear();
});
afterAll(() => {
  warn.mockRestore();
  log.mockRestore();
  return reactor.stop();
});

// ── what people do. The date is replaced when it is sent ──────────────────

const at = "2026-01-01T00:00:00.000Z";
const slugs = () => `news-${crypto.randomUUID().slice(0, 8)}`;
const edit = (by: { id: string }, input: object) =>
  actions.editContent({ ...input, by, at });
const goTo = (by: { id: string }, ...places: object[]) =>
  actions.setDestinations({
    destinations: places.map((place) => ({
      channelId: "blog",
      role: "MAIN" as const,
      delayMinutes: 0,
      ...place,
    })),
    by,
    at,
  });
const submit = (by: { id: string }) => actions.submit({ by, at });
const comment = (by: { id: string }, id: string = crypto.randomUUID()) =>
  actions.addComment({ id, text: "Hm", by, at });
const rulesNow = async () => {
  const publication = await findPublication(room.driveId);
  if (!publication) throw new Error("There is no publication");
  return rulesOf(publication.state.global);
};
let rules: Awaited<ReturnType<typeof rulesNow>>;
beforeEach(async () => {
  rules = await rulesNow();
});
const review =
  (by: { id: string }, more: object = {}): Step =>
  (post) =>
    actions.review({
      id: crypto.randomUUID(),
      verdict: "APPROVE",
      contentHash: fingerprint(post),
      rules: { ...rules, reviewers: [...rules.reviewers] },
      by,
      at,
      ...more,
    });
const askForChanges = (by: { id: string }) =>
  review(by, { verdict: "REQUEST_CHANGES", comment: "Too long" });

// ── posts ─────────────────────────────────────────────────────────────────

const newPost = () => room.post(bo.id);
/** One that has all it needs for a review. */
async function writtenPost() {
  const postId = await newPost();
  await reactor.send(postId, bo.id, [
    edit(bo, { title: "News", slug: slugs(), body: "Text" }),
    goTo(bo, {}),
  ]);
  return postId;
}
async function submittedPost() {
  const postId = await writtenPost();
  await reactor.send(postId, bo.id, [submit(bo)]);
  return postId;
}
async function approvedPost() {
  const postId = await submittedPost();
  await reactor.send(postId, eli.id, [review(eli)]);
  return postId;
}
const stateOf = async (postId: string) =>
  (await reactor.readPost(postId)).state.global;
const send = (
  postId: string,
  by: { id: string },
  list: Action[],
  more: object = {},
) =>
  reactor.run<Changed>(
    "mastheadSend",
    { postId, actions: list, ...more },
    by.id,
  );
const signerOf = async ({ id }: { id: string }) =>
  (await reactor.person(id)).signer;
/** Steps with their dates, signed by this person for this post. */
const signedBy = async (
  by: { id: string },
  postId: string,
  steps: readonly Step[],
  from?: number,
) =>
  signed(await signerOf(by), postId, await reactor.made(postId, steps, from));

/** Expects this answer, and a post that is exactly as it was. */
async function expectRefused(
  postId: string,
  call: () => Promise<unknown>,
  code: string,
  message = /\. ?[A-Z].*\.$/,
) {
  const before = await reactor.operations(postId);
  const error = await call().catch((thrown: unknown) => thrown);
  expect(error).toMatchObject(refusal(code, message));
  expect(await reactor.operations(postId)).toEqual(before);
  return (error as { extensions: Record<string, unknown> }).extensions;
}

describe("the door", () => {
  it("passes on what somebody signed, unchanged", async () => {
    const postId = await newPost();
    const list = await signedBy(bo, postId, [
      edit(bo, { title: "News", body: "Text" }),
      comment(bo),
    ]);
    await expect(send(postId, bo, list)).resolves.toEqual({
      postId,
      revision: 2,
      changedAt: list[1].timestampUtcMs,
      madeOn: 0,
      contentRevision: 1,
      status: "DRAFT",
    });
    const log = await reactor.operations(postId);
    expect(log.map(({ action }) => action)).toEqual(list);
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual({
      ok: true,
    });
  });

  it("carries a post from the first word to its approval", async () => {
    const postId = await approvedPost();
    await expect(stateOf(postId)).resolves.toMatchObject({
      status: "APPROVED",
      reviews: [{ reviewer: eli }],
    });
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual({
      ok: true,
    });
  });

  it("takes back an approved post and submits it again in one go", async () => {
    const postId = await approvedPost();
    await expect(
      reactor.send(postId, bo.id, [
        actions.withdraw({ by: bo, at }),
        submit(bo),
      ]),
    ).resolves.toMatchObject({ status: "IN_REVIEW" });
  });

  it("refuses the whole batch if one action fails", async () => {
    const postId = await newPost();
    const list = await signedBy(bo, postId, [
      edit(bo, { title: "News" }),
      actions.withdraw({ by: bo, at }),
    ]);
    const seen = { expectedRevision: 0, seenReviews: 0 };
    await expectRefused(
      postId,
      () => send(postId, bo, list, seen),
      "WRONG_STATUS",
    );
    await expect(stateOf(postId)).resolves.toMatchObject({ title: "Hello" });
  });

  it("refuses a batch that is empty", async () => {
    const postId = await newPost();
    await expectRefused(postId, () => send(postId, bo, []), "BAD_ACTION");
  });
});

describe("how much gets in at once", () => {
  const code = "TOO_MUCH";

  it("is counted before anybody looks at it", async () => {
    const postId = await newPost();
    const look = vi.fn(() => "global");
    const trap = Object.defineProperty({}, "scope", {
      get: look,
      enumerable: true,
    }) as Action;
    const many = Array.from({ length: 101 }, () => trap);
    const { what, most } = await expectRefused(
      postId,
      () => send(postId, bo, many),
      code,
      /in parts, 100 at most/,
    );
    expect({ what, most }).toEqual({ what: "actions", most: 100 });
    expect(look).not.toHaveBeenCalled();
    const list = await signedBy(
      bo,
      postId,
      Array.from({ length: 100 }, () => comment(bo)),
    );
    await expect(send(postId, bo, list)).resolves.toMatchObject({
      revision: 100,
    });
  });

  it("is a megabyte, in whatever form it comes", async () => {
    const postId = await newPost();
    const [honest] = await signedBy(bo, postId, [comment(bo)]);
    let deep: unknown = [];
    for (let n = 0; n < 1_000_000; n++) deep = [deep];
    for (const more of [
      { text: "x".repeat(1_000_000) },
      { text: "ü".repeat(500_000) },
      { text: Array.from({ length: 1_000_000 }, () => 0) },
      { ["x".repeat(1_000_000)]: 1 },
      { text: deep },
    ]) {
      const input = { ...(honest.input as object), ...more };
      const { what } = await expectRefused(
        postId,
        () => send(postId, bo, [{ ...honest, input }]),
        code,
        /1 MB\. Save it in parts/,
      );
      expect(what).toBe("bytes");
    }
  });

  it("is the same for people without any business here", async () => {
    const stranger = { id: PEOPLE.stranger };
    const many = Array.from({ length: 101 }, () => ({}) as Action);
    const answers = await Promise.all(
      [await newPost(), "gone"].map((postId) =>
        send(postId, stranger, many).catch((error: unknown) => error),
      ),
    );
    expect(answers[0]).toMatchObject(refusal(code, /in parts/));
    expect(answers[0]).toEqual(answers[1]);
  });

  it("isn't more than an id, for whatever has no limit of its own", async () => {
    const postId = await writtenPost();
    const long = "x".repeat(LIMITS.plain + 1);
    const image = actions.addMedia({
      id: "m",
      ref: `attachment://v1:${"0".repeat(64)}`,
      kind: "IMAGE",
      alt: "",
      mimeType: `image/${long}`,
      bytes: 1,
      aiGenerated: false,
      by: bo,
      at,
    });
    const signer = await signerOf(bo);
    const app = { ...signer.app, name: long };
    const other = Object.create(signer, {
      app: { value: app },
    }) as typeof signer;
    const [step] = await reactor.made(postId, [comment(bo)]);
    for (const list of [
      await signedBy(bo, postId, [comment(bo, long)]),
      await signedBy(bo, postId, [image]),
      await signed(other, postId, [step]),
    ]) {
      await expectRefused(
        postId,
        () => send(postId, bo, list),
        code,
        /too long.*(Reload|Shorten)/,
      );
    }
    const id = "x".repeat(LIMITS.plain);
    await reactor.send(postId, bo.id, [comment(bo, id)]);
  });

  it("isn't more than a post can hold", async () => {
    const postId = await newPost();
    const long = "x".repeat(LIMITS.body);
    await reactor.send(postId, bo.id, [edit(bo, { body: long })]);
    const text = await signedBy(bo, postId, [edit(bo, { body: `${long}x` })]);
    const { what, most } = await expectRefused(
      postId,
      () => send(postId, bo, text),
      code,
      /The text is too long\. Shorten it to 200,000/,
    );
    expect({ what, most }).toEqual({ what: "body", most: 200_000 });
    const media = Array.from({ length: LIMITS.media + 1 }, (_, n) =>
      actions.addMedia({
        id: `m${n}`,
        ref: `attachment://v1:${"0".repeat(64)}`,
        kind: "IMAGE",
        alt: "",
        mimeType: "image/png",
        bytes: 1,
        aiGenerated: false,
        by: bo,
        at,
      }),
    );
    const images = await signedBy(bo, postId, media);
    await expectRefused(
      postId,
      () => send(postId, bo, images),
      code,
      /Remove one before/,
    );
    await reactor.send(postId, bo.id, media.slice(1));
  });
});

describe("the post has to be ours", () => {
  const code = "POST_NOT_FOUND";

  it("refuses what is no post, or isn't there, in the same words", async () => {
    const postId = await newPost();
    const list = await signedBy(bo, postId, [comment(bo)]);
    const answers = await Promise.all(
      ["gone", room.publicationId, room.driveId, room.groups.admins].map((id) =>
        send(id, bo, list).catch((error: unknown) => error as Error),
      ),
    );
    for (const answer of answers) {
      expect(answer).toMatchObject(refusal(code, /ask an admin/));
    }
    const stranger = { id: PEOPLE.stranger };
    const theirs = await signedBy(stranger, postId, [comment(stranger)]);
    await expect(send(postId, stranger, theirs)).rejects.toEqual(answers[0]);
  });

  it("takes as long to say so whether there is such a post or not", async () => {
    const stranger = { id: PEOPLE.stranger };
    const there = await newPost();
    const list = await signedBy(stranger, there, [comment(stranger)]);
    for (const postId of [there, "gone"]) {
      for (const ask of [
        () => send(postId, stranger, list),
        () => reactor.run("mastheadApproved", { postId }, stranger.id),
      ]) {
        const start = performance.now();
        await expect(ask()).rejects.toMatchObject(
          refusal(code, /ask an admin/),
        );
        // Looking for one that is there takes some ten times as long.
        expect(performance.now() - start).toBeGreaterThan(49);
      }
    }
  });

  it("asks who isn't signed in to sign in", async () => {
    const postId = await newPost();
    const list = await signedBy(bo, postId, [comment(bo)]);
    await expectRefused(
      postId,
      () => reactor.run("mastheadSend", { postId, actions: list }),
      "UNAUTHENTICATED",
      /^Sign in to /,
    );
  });

  it("refuses a post that somebody has put in the drive, or hung elsewhere", async () => {
    const postId = await newPost();
    const copy = await reactor.client.read.newDocument("masthead/post");
    const original = await reactor.readPost(postId);
    Object.assign(copy.state, structuredClone(original.state));
    const { write } = reactor.client;
    await (
      await write.create(copy, room.driveId)
    ).readable;
    const { id } = copy.header;
    const list = await signedBy(bo, id, [comment(bo)]);
    await expectRefused(id, () => send(id, bo, list), code);

    const real = await signedBy(bo, postId, [comment(bo)]);
    const elsewhere = await reactor.addDrive(PEOPLE.stranger);
    await (
      await write.addRelationship(elsewhere, postId, "child")
    ).readable;
    await expectRefused(postId, () => send(postId, bo, real), code);
  });

  it("refuses everybody while the drive is open, and who has left", async () => {
    const own = await reactor.newsroom();
    const postId = await own.post(bo.id);
    const list = await signedBy(bo, postId, [comment(bo)]);
    await reactor.permissions.setDocumentProtection(own.driveId, false);
    await expectRefused(postId, () => send(postId, bo, list), "DRIVE_OPEN");
    await reactor.permissions.setDocumentProtection(own.driveId, true);
    await own.run("mastheadRemoveMember", bo);
    await expectRefused(postId, () => send(postId, bo, list), code);
  });
});

describe("every action has to be signed by the caller, for this post", () => {
  const code = "SIGNATURE";
  /** What is sent instead of an honest comment by Bo. */
  type Forge = (
    honest: Action,
    postId: string,
    step: Action,
  ) => Action | Promise<Action>;
  const withSigner = (action: Action, more: object): Action => {
    const signer = { ...action.context?.signer, ...more };
    return { ...action, context: { signer } } as Action;
  };

  it.each<[string, Forge]>([
    ["isn't signed at all", (_, __, step) => step],
    [
      "names a signer without a key, for whom the Switchboard would sign",
      (honest) => withSigner(honest, { app: { name: "masthead", key: "" } }),
    ],
    [
      "has a signature without a key, too",
      (honest) => {
        const [date, , ...rest] = honest.context?.signer?.signatures[0] ?? [];
        return withSigner(honest, { signatures: [[date, "", ...rest]] });
      },
    ],
    [
      "brings along the signed-in person's credential",
      (honest) => {
        const user = { ...honest.context?.signer?.user, credential: "secret" };
        return withSigner(honest, { user });
      },
    ],
    ["has no signature", (honest) => withSigner(honest, { signatures: [] })],
    [
      "has two, of which only the last one would be looked at",
      (honest) => {
        const [one] = honest.context?.signer?.signatures ?? [];
        return withSigner(honest, { signatures: [one, one] });
      },
    ],
    [
      "is somebody else's",
      async (_, postId, step) =>
        (await signed(await signerOf(eli), postId, [step]))[0],
    ],
    [
      "has no key anywhere, and a hash that fits",
      async (_, postId, step) => {
        // Nobody needs a secret for this one. To the reactor it is unsigned, so
        // it would sign it with the Switchboard's key.
        const { user } = await signerOf(bo);
        if (!user) throw new Error("Bo isn't signed in");
        const app = { name: "masthead", key: "" };
        const target = { documentId: postId, branch: "main" };
        const hash = await hashActionV2(step, target, { user, app });
        const signature = ["0", "", hash, "", "0x00"];
        const signer = { user, app, signatures: [signature] };
        return { ...step, context: { signer } } as unknown as Action;
      },
    ],
    [
      "has the address with capitals, as Connect's own signer writes it",
      async (_, postId, step) => {
        const signer = await signerOf(bo);
        const address = bo.id.toUpperCase().replace("0X", "0x");
        const loud = Object.create(signer, {
          user: { value: { ...signer.user, address } },
        }) as typeof signer;
        return (await signed(loud, postId, [step]))[0];
      },
    ],
    [
      "is by a key that isn't the caller's",
      async (_, postId, step) =>
        (await signed(await newSigner(bo.id), postId, [step]))[0],
    ],
    [
      "is for another post",
      async (_, __, step) =>
        (await signed(await signerOf(bo), await newPost(), [step]))[0],
    ],
    [
      "is for another branch",
      async (_, postId, step) =>
        (await signed(await signerOf(bo), postId, [step], "draft"))[0],
    ],
    [
      "was changed afterwards",
      (honest) => ({
        ...honest,
        input: { ...(honest.input as object), text: "Fine by me" },
      }),
    ],
    [
      "has a signature that is made up",
      (honest) => {
        const tuple = honest.context?.signer?.signatures[0] ?? [];
        const made = [...tuple.slice(0, 4), `0x${"ab".repeat(64)}`];
        return withSigner(honest, { signatures: [made] });
      },
    ],
  ])("refuses one that %s", async (_, forge) => {
    const postId = await newPost();
    const [step] = await reactor.made(postId, [comment(bo)]);
    const [honest] = await signed(await signerOf(bo), postId, [step]);
    const forged = await forge(honest, postId, step);
    await expectRefused(postId, () => send(postId, bo, [forged]), code);
    // The honest one would have been fine.
    await send(postId, bo, [honest]);
  });

  it("refuses the caller's own among somebody else's", async () => {
    const postId = await newPost();
    const steps = await reactor.made(postId, [comment(bo), comment(eli)]);
    const list = [
      ...(await signed(await signerOf(bo), postId, [steps[0]])),
      ...(await signed(await signerOf(eli), postId, [steps[1]])),
    ];
    await expectRefused(postId, () => send(postId, bo, list), code);
  });

  it("refuses what the signature doesn't cover", async () => {
    const postId = await newPost();
    const [honest] = await signedBy(bo, postId, [comment(bo)]);
    for (const more of [
      { attachments: [] },
      { skip: 3 },
      { input: "text" },
      { id: "" },
    ]) {
      const list = [{ ...honest, ...more }] as unknown as Action[];
      await expectRefused(postId, () => send(postId, bo, list), "BAD_ACTION");
    }
    const context = { ...honest.context, prevOpIndex: 0 };
    const list = [{ ...honest, context }] as Action[];
    await expectRefused(postId, () => send(postId, bo, list), code);
  });
});

describe("what isn't a part of the change", () => {
  /** Each of them signed by Bo as it is. */
  async function expectNoted(input: object, code: string) {
    const postId = await writtenPost();
    const [step] = await reactor.made(postId, [input as Action]);
    const list = await signed(await signerOf(bo), postId, [step]);
    await expectRefused(postId, () => send(postId, bo, list), code);
  }

  it("is refused, and doesn't get into the history unnoticed", async () => {
    const extra = { credential: SECRET };
    const honest = edit(bo, { body: "Text" });
    const place = { channelId: "blog", role: "MAIN", delayMinutes: 0 };
    for (const input of [
      { ...honest.input, ...extra },
      { ...honest.input, by: { ...bo, ...extra } },
      // It belongs to another operation.
      { ...honest.input, brief: "Text" },
    ]) {
      await expectNoted({ ...honest, input }, "BAD_ACTION");
    }
    // Nor anything within a plain value.
    for (const title of [{ ...extra }, [[SECRET]], [extra]]) {
      const input = { ...honest.input, title };
      await expectNoted({ ...honest, input }, "BAD_ACTION");
    }
    for (const destinations of [[{ ...place, ...extra }], [[place]]]) {
      const input = { destinations, by: bo, at };
      await expectNoted({ ...goTo(bo, {}), input }, "BAD_ACTION");
    }
  });

  it("is refused in every operation that people have", async () => {
    const all = [...WRITE_POST, ...DISCUSS, ...EDIT_POSTS];
    const postId = await newPost();
    const steps = await reactor.made(
      postId,
      all.map((type) =>
        createAction(
          type,
          { by: bo, at, x: 1 },
          undefined,
          undefined,
          "global",
        ),
      ),
    );
    for (const step of steps) {
      const list = await signed(await signerOf(bo), postId, [step]);
      await expectRefused(postId, () => send(postId, bo, list), "BAD_ACTION");
    }
  });
});

describe("only what people may send gets in", () => {
  const global = (type: string, input: object) =>
    createAction(type, input, undefined, undefined, "global");

  it.each([...SERVER_ONLY, "SET_NAME", "UNDO", "REDO", "NOOP", "RETRACT", "X"])(
    "not %s",
    async (type) => {
      const postId = await approvedPost();
      const step = global(type, { by: ada, at, slotAt: at, name: "X" });
      const list = await signedBy(ada, postId, [step]);
      await expectRefused(postId, () => send(postId, ada, list), "NOT_ALLOWED");
    },
  );

  it("nor anything in another scope", async () => {
    const postId = await newPost();
    for (const scope of ["document", "auth", "local"]) {
      const step = { ...comment(ada), scope };
      const list = await signedBy(ada, postId, [step]);
      await expectRefused(postId, () => send(postId, ada, list), "NOT_ALLOWED");
    }
  });

  it.each<[string, { id: string }, () => Step]>([
    ["an author changing somebody else's post", rae, () => edit(rae, {})],
    [
      "an author archiving their own",
      bo,
      () => actions.archive({ by: bo, at }),
    ],
    ["a member naming somebody else", eli, () => comment(bo)],
  ])("nor %s", async (_, by, step) => {
    const postId = await submittedPost();
    const list = await signedBy(by, postId, [step()]);
    await expectRefused(
      postId,
      () => send(postId, by, list),
      "FORBIDDEN",
      /Ask an editor or admin/,
    );
  });

  it("nor a review by somebody who may not review", async () => {
    const postId = await submittedPost();
    for (const by of [rae, bo]) {
      const list = await signedBy(by, postId, [review(by)]);
      await expectRefused(
        postId,
        () => send(postId, by, list),
        "NOT_A_REVIEWER",
      );
    }
  });

  it("nor what somebody was allowed to a moment ago, however often they sign", async () => {
    const eve = { id: `0x${"e7".repeat(20)}` };
    await room.run("mastheadAddMember", {
      ...eve,
      name: "Eve",
      role: "EDITOR",
    });
    const postId = await newPost();
    const list = await signedBy(eve, postId, [
      actions.archive({ by: eve, at }),
    ]);
    await room.run("mastheadSetMemberRole", { ...eve, role: "AUTHOR" });
    // Without groups, their role alone tells.
    const why = ENFORCES ? "CLOCK" : "FORBIDDEN";
    await expectRefused(postId, () => send(postId, eve, list), why);
    const anew = await signedBy(eve, postId, [
      actions.archive({ by: eve, at }),
    ]);
    await expectRefused(postId, () => send(postId, eve, anew), "FORBIDDEN");
  });
});

describe("the date of an action", () => {
  /** Sends a comment with this date, and expects to be told the time. */
  async function expectStale(date: (last: number) => number | string) {
    const postId = await newPost();
    await reactor.send(postId, bo.id, [comment(bo)]);
    const { header } = await reactor.readPost(postId);
    const last = Date.parse(header.lastModifiedAtUtcIso);
    const step = dated(comment(bo), 0);
    const when = date(last);
    const written = typeof when === "string" ? when : new Date(when).toJSON();
    const list = await signed(await signerOf(bo), postId, [
      {
        ...step,
        timestampUtcMs: written,
        input: { ...step.input, at: written },
      },
    ]);
    const { time, after, contentRevision } = await expectRefused(
      postId,
      () => send(postId, bo, list),
      "CLOCK",
    );
    expect(contentRevision).toBe(0);
    expect(Math.abs(Date.parse(time as string) - Date.now())).toBeLessThan(500);
    expect(after).toBe(header.lastModifiedAtUtcIso);
  }

  it("has to be later than the post's last change", async () => {
    await expectStale((last) => last - 1);
    await expectStale((last) => last);
  });

  it("has to be later than how the post began", async () => {
    const postId = await newPost();
    const scopes = ["document", "auth", "global"];
    const all = await Promise.all(
      scopes.map((scope) => reactor.operations(postId, scope)),
    );
    const dates = all.flat().map(({ timestampUtcMs }) => timestampUtcMs);
    const { header } = await reactor.readPost(postId);
    expect(header.lastModifiedAtUtcIso).toBe(dates.sort().at(-1));
  });

  it("can't be more than a minute behind, though nothing has happened since", async () => {
    // Its clock is put back afterwards.
    const own = await reactor.newsroom();
    const postId = await own.post(bo.id);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const later = Date.now() + 120_000;
      const list = await signedBy(bo, postId, [comment(bo)], later - 60_500);
      const young = await signedBy(bo, postId, [comment(bo)], later - 58_000);
      vi.setSystemTime(later);
      await expectRefused(postId, () => send(postId, bo, list), "CLOCK");
      await send(postId, bo, young);
    } finally {
      vi.useRealTimers();
    }
    const now = await signedBy(bo, postId, [comment(bo)], Date.now());
    const wait = /clock was put back.* before 2\d{3}-.*Z\. Try again then\.$/;
    await expectRefused(postId, () => send(postId, bo, now), "CLOCK", wait);
  });

  it("can't be more than a tenth of a second ahead", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await expectStale(() => Date.now() + 101);
      const postId = await newPost();
      const from = Date.now() + 100;
      await reactor.send(postId, bo.id, [comment(bo)], { from });
    } finally {
      vi.useRealTimers();
    }
  });

  it("has to be written the one way that everybody compares the same", async () => {
    const now = () => new Date().toISOString();
    await expectStale(() => now().replace("Z", "+00:00"));
    await expectStale(() => now().replace("Z", "999Z"));
    await expectStale(() => new Date().toUTCString());
    await expectStale(() => "soon");
    await expectStale(() => "");
  });

  it("is the same in the action and its input", async () => {
    const postId = await submittedPost();
    const [step] = await reactor.made(postId, [review(eli)]);
    const input = step.input as { at: string };
    for (const claimed of [
      new Date(Date.parse(input.at) - 1).toISOString(),
      input.at.replace("Z", "0Z"),
      undefined,
    ]) {
      const list = await signed(await signerOf(eli), postId, [
        JSON.parse(
          JSON.stringify({ ...step, input: { ...input, at: claimed } }),
        ) as Action,
      ]);
      await expectRefused(postId, () => send(postId, eli, list), "CLOCK");
    }
  });

  it("rises within a batch", async () => {
    const postId = await newPost();
    const [one, two] = await reactor.made(postId, [comment(bo), comment(bo)]);
    const same = { ...one, id: crypto.randomUUID() };
    for (const pair of [
      [two, one],
      [one, same],
    ]) {
      const list = await signed(await signerOf(bo), postId, pair);
      await expectRefused(postId, () => send(postId, bo, list), "CLOCK");
    }
  });

  it("gets a device through whose clock is ten minutes off", async () => {
    for (const minutes of [-10, 10]) {
      const postId = await newPost();
      const from = Date.now() + minutes * 60_000;
      await expect(
        reactor.act(postId, bo.id, [comment(bo), comment(bo)], { from }),
      ).resolves.toMatchObject({ tries: 2, revision: 2 });
      await expect(checkHistory(postId, room.publicationId)).resolves.toEqual({
        ok: true,
      });
    }
  });

  // Without enforcement a change takes a few milliseconds only, and somebody who
  // sends without a pause, twice at once, is always there first.
  it.runIf(ENFORCES)(
    "lets nobody keep the others out by being ahead all the time",
    async () => {
      const postId = await newPost();
      let isOver = false;
      const loop = async () => {
        while (!isOver) {
          const from = Date.now() + AHEAD_MS - 10;
          await reactor.act(postId, bo.id, [comment(bo)], { from });
        }
      };
      const loops = [loop(), loop()];
      try {
        for (let n = 0; n < 4; n++) {
          const from = Date.now();
          await reactor.act(postId, eli.id, [comment(eli)], { from });
        }
      } finally {
        isOver = true;
        await Promise.allSettled(loops);
      }
    },
  );

  it("gets somebody through right after one whose clock is fast", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const postId = await newPost();
      const from = Date.now() + 90;
      await reactor.send(postId, eli.id, [comment(eli)], { from });
      await expect(
        reactor.act(postId, bo.id, [comment(bo)], { from: Date.now() }),
      ).resolves.toMatchObject({ tries: 2 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the date of an approval, and the post's time", () => {
  /** A post in review whose time comes in a moment, and Eli's approval of it. */
  async function planned(ms: number) {
    const postId = await submittedPost();
    const slotAt = new Date(Date.now() + ms).toISOString();
    await reactor.run("mastheadSchedule", { postId, slotAt }, eli.id);
    return { postId, slotAt: Date.parse(slotAt) };
  }
  const until = (time: number) =>
    new Promise((go) => setTimeout(go, time - Date.now()));

  it("can't say it came before the time if it came after it", async () => {
    const { postId, slotAt } = await planned(400);
    // Nothing happens to the post in between, and it is seconds old at most.
    const list = await signedBy(eli, postId, [review(eli)], slotAt - 50);
    await until(slotAt + 50);
    await expectRefused(postId, () => send(postId, eli, list), "CLOCK");
    await reactor.act(postId, eli.id, [review(eli)], { from: slotAt - 50 });
    const { approvedAt } = await stateOf(postId);
    expect(Date.parse(approvedAt ?? "")).toBeGreaterThan(slotAt);
  });

  it("comes before a post that is published right after it", async () => {
    const postId = await submittedPost();
    const from = Date.now() + 90;
    await reactor.send(postId, eli.id, [review(eli)], { from });
    await reactor.run("mastheadPublishNow", { postId }, eli.id);
    const { approvedAt, schedule } = await stateOf(postId);
    expect(approvedAt).toBe(new Date(from).toISOString());
    expect(Date.parse(schedule?.slotAt ?? "")).toBeGreaterThan(from);
  });

  it("isn't counted as late because a device's clock is fast", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { postId, slotAt } = await planned(60);
      const from = slotAt + 20;
      await expect(
        reactor.act(postId, eli.id, [review(eli)], { from }),
      ).resolves.toMatchObject({ tries: 2, status: "APPROVED" });
      const { approvedAt } = await stateOf(postId);
      expect(Date.parse(approvedAt ?? "")).toBeLessThan(slotAt);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the rules in a review", () => {
  /** With each part of the rules bent a little. */
  const LIES: [string, (real: typeof rules) => unknown][] = [
    ["fewer approvals", (real) => ({ ...real, requiredApprovals: 0 })],
    ["one's own approval", (real) => ({ ...real, allowSelfApproval: true })],
    [
      "one more reviewer",
      (real) => ({ ...real, reviewers: [...real.reviewers, bo.id] }),
    ],
    [
      "a reviewer less",
      (real) => ({ ...real, reviewers: real.reviewers.slice(1) }),
    ],
    [
      "a reviewer twice",
      (real) => ({
        ...real,
        reviewers: [real.reviewers[1], ...real.reviewers.slice(1)],
      }),
    ],
    ["no rules", () => undefined],
    ["no reviewers", (real) => ({ ...real, reviewers: null })],
  ];

  it.each(LIES)("can't be %s", async (_, bend) => {
    const postId = await submittedPost();
    const list = await signedBy(eli, postId, [
      (post) => {
        const honest = (review(eli) as (post: object) => Action)(post);
        const input = { ...(honest.input as object), rules: bend(rules) };
        return JSON.parse(JSON.stringify({ ...honest, input })) as Action;
      },
    ]);
    const extensions = await expectRefused(
      postId,
      () => send(postId, eli, list),
      "RULES",
    );
    expect(extensions.rules).toEqual(rules);
  });

  it("are the same in whatever order the reviewers come", async () => {
    const postId = await submittedPost();
    const turned = { ...rules, reviewers: rules.reviewers.toReversed() };
    await expect(
      reactor.send(postId, eli.id, [review(eli, { rules: turned })]),
    ).resolves.toMatchObject({ status: "APPROVED" });
  });

  it("are those of this moment", async () => {
    const own = await reactor.newsroom();
    const postId = await own.post(bo.id);
    const past = {
      requiredApprovals: 1,
      allowSelfApproval: false,
      reviewers: [ada.id, eli.id],
    };
    await reactor.send(postId, bo.id, [
      edit(bo, { title: "News", slug: slugs(), body: "Text" }),
      goTo(bo, {}),
      submit(bo),
    ]);
    await own.run("mastheadSetReviewRules", {
      requiredApprovals: 2,
      allowSelfApproval: false,
    });
    const list = await signedBy(eli, postId, [review(eli, { rules: past })]);
    await expectRefused(postId, () => send(postId, eli, list), "RULES");
    await expect(
      reactor.send(postId, eli.id, [
        review(eli, { rules: { ...past, requiredApprovals: 2 } }),
      ]),
    ).resolves.toMatchObject({ status: "IN_REVIEW" });
  });

  it("are checked for a place that was changed later, too", async () => {
    const postId = await refusedPlace();
    await reactor.send(postId, eli.id, [
      actions.reopenDestination({
        channelId: letter,
        text: "New",
        by: eli,
        at,
      }),
    ]);
    const own = { ...rules, allowSelfApproval: true };
    const alone = await signedBy(eli, postId, [reviewPlace(eli, own)]);
    await expectRefused(postId, () => send(postId, eli, alone), "RULES");
  });
});

/** A post that is going out, and whose copy for the letter was refused. */
async function refusedPlace() {
  const postId = await writtenPost();
  await reactor.send(postId, bo.id, [
    goTo(bo, {}, { channelId: letter, role: "COPY" }),
    submit(bo),
  ]);
  await reactor.send(postId, eli.id, [review(eli)]);
  await reactor.run("mastheadPublishNow", { postId }, eli.id);
  // What the scheduler will do.
  const now = new Date().toISOString();
  await expect(
    attempt(reactor.client, postId, [
      actions.startPublishing({
        deliveries: [
          { channelId: "blog", status: "QUEUED" },
          { channelId: letter, status: "FAILED", error: "Too long" },
        ],
        contentHash: fingerprint(await stateOf(postId)),
        rules: { ...rules, reviewers: [...rules.reviewers] },
        at: now,
      }),
    ]),
  ).resolves.toBe("applied");
  return postId;
}
const reviewPlace =
  (by: { id: string }, given = rules): Step =>
  (post) =>
    actions.reviewDestination({
      channelId: letter,
      verdict: "APPROVE",
      contentHash: destinationFingerprint(post, letter),
      rules: { ...given, reviewers: [...given.reviewers] },
      by,
      at,
    });

describe("the revision that an edit was made on", () => {
  it("has to be the current one, or nothing is changed", async () => {
    const postId = await writtenPost();
    const { contentRevision } = await stateOf(postId);
    await reactor.send(postId, eli.id, [edit(eli, { body: "Eli's" })], {
      expectedRevision: contentRevision,
    });
    const list = await signedBy(bo, postId, [edit(bo, { body: "Bo's" })]);
    const extensions = await expectRefused(
      postId,
      () => send(postId, bo, list, { expectedRevision: contentRevision }),
      "CONFLICT",
    );
    expect(extensions.contentRevision).toBe(contentRevision + 1);
  });

  it("doesn't change with a comment, the brief or the time", async () => {
    const postId = await writtenPost();
    const { contentRevision: expectedRevision } = await stateOf(postId);
    await reactor.send(postId, eli.id, [
      comment(eli),
      actions.editBrief({ brief: "Short", by: eli, at }),
    ]);
    const slotAt = new Date(Date.now() + 86_400_000).toISOString();
    await reactor.run("mastheadSchedule", { postId, slotAt }, eli.id);
    await expect(
      reactor.send(postId, bo.id, [edit(bo, { body: "Bo's" })], {
        expectedRevision,
      }),
    ).resolves.toMatchObject({ contentRevision: expectedRevision + 1 });
  });
});

describe("whoever takes a post back", () => {
  const again = (by: { id: string }) => [
    actions.withdraw({ by, at }),
    submit(by),
  ];

  it("doesn't take back a review that they haven't seen", async () => {
    for (const verdict of ["APPROVE", "REQUEST_CHANGES"]) {
      const postId = await submittedPost();
      const { contentRevision, reviews } = await stateOf(postId);
      const seen = {
        expectedRevision: contentRevision,
        seenReviews: reviews.length,
      };
      // Eli's review lands while the call is on its way.
      const comment = verdict === "APPROVE" ? null : "Too long";
      await reactor.send(postId, eli.id, [review(eli, { verdict, comment })]);
      const list = await signedBy(bo, postId, again(bo));
      const more = await expectRefused(
        postId,
        () => send(postId, bo, list, seen),
        "CONFLICT",
        /reviewed .*Read the review/,
      );
      expect(more).toMatchObject({ contentRevision, reviews: 1 });
    }
  });

  it("isn't kept from it by a comment, or by a review that they have seen", async () => {
    const postId = await approvedPost();
    const { contentRevision: expectedRevision } = await stateOf(postId);
    await reactor.send(postId, eli.id, [comment(eli)]);
    const list = await signedBy(bo, postId, again(bo));
    const seen = { expectedRevision, seenReviews: 1 };
    const once = await send(postId, bo, list, seen);
    expect(once).toMatchObject({ status: "IN_REVIEW" });
    // The very same call gets the same answer, though Cy has approved it since.
    await reactor.send(postId, cy.id, [review(cy)]);
    await expect(send(postId, bo, list, seen)).resolves.toMatchObject({
      madeOn: once.madeOn,
      status: "APPROVED",
    });
  });

  it("can't do it in a roundabout way that asks nothing", async () => {
    const postId = await approvedPost();
    const [archive, restore] = [
      actions.archive({ by: eli, at }),
      actions.restore({ by: eli, at }),
    ];
    for (const steps of [
      [archive, restore, submit(eli)],
      [archive, comment(eli), restore],
      [restore, archive],
    ]) {
      const list = await signedBy(eli, postId, steps);
      await expectRefused(
        postId,
        () => send(postId, eli, list),
        "BAD_ACTION",
        /Reload the page/,
      );
    }
    await reactor.send(postId, eli.id, [archive]);
    await reactor.send(postId, eli.id, [restore, submit(eli)]);
  });

  it("can say with any other change what they have seen, too", async () => {
    const steps = [
      edit(bo, { body: "New" }),
      goTo(bo, { delayMinutes: 5 }),
      actions.archive({ by: eli, at }),
      actions.addMedia({
        ...{ id: "m", ref: `attachment://v1:${"0".repeat(64)}`, kind: "IMAGE" },
        ...{ alt: "", mimeType: "image/png", bytes: 1, aiGenerated: false },
        ...{ by: bo, at },
      }),
    ];
    for (const step of steps) {
      const { by } = step.input;
      const postId = await submittedPost();
      await reactor.send(postId, eli.id, [review(eli)]);
      const list = await signedBy(by, postId, [step]);
      const { contentRevision, reviews } = await expectRefused(
        postId,
        () => send(postId, by, list, { seenReviews: 0 }),
        "CONFLICT",
        /Read the review/,
      );
      expect(reviews).toBe(1);
      const seen = { seenReviews: 1, expectedRevision: contentRevision };
      await send(postId, by, list, seen);
    }
  });

  it("has to say what they have seen", async () => {
    const postId = await approvedPost();
    const { contentRevision: expectedRevision } = await stateOf(postId);
    const list = await signedBy(bo, postId, again(bo));
    for (const seen of [{}, { expectedRevision }, { seenReviews: 1 }]) {
      await expectRefused(
        postId,
        () => send(postId, bo, list, seen),
        "BAD_ACTION",
        /Reload the page/,
      );
    }
  });
});

describe("whoever changes the brief", () => {
  const brief = (by: { id: string }, text: string) =>
    actions.editBrief({ brief: text, by, at });

  it("says which one it was made from, and overwrites no other", async () => {
    const postId = await writtenPost();
    await reactor.send(postId, eli.id, [brief(eli, "Eli's ")], {
      seenBrief: "",
    });
    const mine = await signedBy(bo, postId, [brief(bo, "Bo's")]);
    const more = await expectRefused(
      postId,
      () => send(postId, bo, mine, { seenBrief: "" }),
      "CONFLICT",
      /brief .*Compare both/,
    );
    const { contentRevision, reviews } = await stateOf(postId);
    expect(more).toMatchObject({
      ...{ contentRevision, reviews: reviews.length, brief: true },
    });
    // Exactly as it was stored, with its spaces.
    const again = await signedBy(bo, postId, [brief(bo, "Bo's")]);
    await expectRefused(
      postId,
      () => send(postId, bo, again, { seenBrief: "Eli's" }),
      "CONFLICT",
      /brief/,
    );
    await send(postId, bo, again, { seenBrief: "Eli's " });
    await expect(stateOf(postId)).resolves.toMatchObject({ brief: "Bo's" });
  });

  it("has to say so", async () => {
    const postId = await writtenPost();
    const list = await signedBy(bo, postId, [brief(bo, "Bo's")]);
    await expectRefused(postId, () => send(postId, bo, list), "BAD_ACTION");
  });

  it("isn't held up by what others do to the text, nor by a lost answer", async () => {
    const postId = await writtenPost();
    await reactor.send(postId, eli.id, [edit(eli, { body: "Eli's" })]);
    const list = await signedBy(bo, postId, [brief(bo, "Bo's")]);
    const once = await send(postId, bo, list, { seenBrief: "" });
    await expect(send(postId, bo, list, { seenBrief: "" })).resolves.toEqual(
      once,
    );
  });
});

describe("whoever changes a place", () => {
  const reopen = (by: { id: string }, text: string) =>
    actions.reopenDestination({ channelId: letter, text, by, at });
  const requestForPlace = (by: { id: string }): Step => {
    const approval = reviewPlace(by) as (post: object) => Action;
    return (post) => {
      const { input, ...step } = approval(post);
      const no = { verdict: "REQUEST_CHANGES", comment: "Name the source" };
      return { ...step, input: { ...(input as object), ...no } };
    };
  };
  const placeOf = async (postId: string) => {
    const { deliveries } = await stateOf(postId);
    const found = deliveries.find(({ channelId }) => channelId === letter);
    if (!found) throw new Error("It goes nowhere");
    return found;
  };
  /** What somebody's page says that they have seen. */
  const seenBy = async (postId: string) => {
    const { contentRevision, reviews } = await stateOf(postId);
    const { channelId, at: when } = await placeOf(postId);
    return {
      expectedRevision: contentRevision,
      seenReviews: reviews.length,
      seenPlaces: [{ channelId, at: when }],
    };
  };

  it("doesn't undo a change or a review of it that they haven't seen", async () => {
    const postId = await refusedPlace();
    const seen = await seenBy(postId);
    const late = async () => {
      const list = await signedBy(di, postId, [reopen(di, "Di's")]);
      const more = await expectRefused(
        postId,
        () => send(postId, di, list, seen),
        "CONFLICT",
        /place .*Look at it again/,
      );
      expect(more).toMatchObject({ channelId: letter });
    };
    await reactor.send(postId, eli.id, [reopen(eli, "Eli's")]);
    await late();
    // It can be changed again now, and looks as it did to Di's page.
    await reactor.send(postId, cy.id, [requestForPlace(cy)]);
    await late();
    await expect(placeOf(postId)).resolves.toMatchObject({
      status: "FAILED",
      error: "Name the source",
      reviews: [{ reviewer: cy }],
    });

    const list = await signedBy(di, postId, [reopen(di, "Di's")]);
    const now = await seenBy(postId);
    const once = await send(postId, di, list, now);
    await reactor.send(postId, eli.id, [comment(eli)]);
    await expect(send(postId, di, list, now)).resolves.toMatchObject({
      contentRevision: once.contentRevision,
    });
  });

  it("has to say which state of a refused place they have seen", async () => {
    const postId = await refusedPlace();
    const list = await signedBy(di, postId, [reopen(di, "Di's")]);
    const { seenPlaces, ...seen } = await seenBy(postId);
    for (const places of [
      undefined,
      [],
      [{ channelId: letter }],
      [{ ...seenPlaces[0], channelId: "blog" }],
    ]) {
      await expectRefused(
        postId,
        () => send(postId, di, list, { ...seen, seenPlaces: places }),
        "BAD_ACTION",
        /Reload the page/,
      );
    }
  });

  it("can't name more places than a post can have", async () => {
    const postId = await newPost();
    const list = await signedBy(bo, postId, [comment(bo)]);
    const seenPlaces = Array.from({ length: LIMITS.places + 1 }, () => ({
      channelId: "blog",
    }));
    await expectRefused(
      postId,
      () => send(postId, bo, list, { seenPlaces }),
      "TOO_MUCH",
      /30 at most/,
    );
  });

  it("doesn't bring back a place that a colleague has just taken out, or its delay", async () => {
    const copy = { channelId: letter, role: "COPY" as const };
    for (const change of [
      actions.removeDestination({ channelId: letter, by: eli, at }),
      actions.editDestination({
        ...{ channelId: letter, delayMinutes: 60, by: eli, at },
      }),
    ]) {
      const postId = await writtenPost();
      await reactor.send(postId, bo.id, [goTo(bo, {}, copy)]);
      const { contentRevision, destinations } = await stateOf(postId);
      const seen = {
        // It doesn't go up when a place goes, or with a delay.
        expectedRevision: contentRevision,
        seenPlaces: destinations.map(({ channelId, delayMinutes }) => ({
          channelId,
          delayMinutes,
        })),
      };
      await reactor.send(postId, eli.id, [change]);
      const { contentRevision: now } = await stateOf(postId);
      expect(now).toBe(contentRevision);
      const list = await signedBy(bo, postId, [
        goTo(bo, { delayMinutes: 5 }, copy),
      ]);
      await expectRefused(
        postId,
        () => send(postId, bo, list, seen),
        "CONFLICT",
        /place .*Look at it again/,
      );
    }
  });
});

describe("the revision that a change was applied to", () => {
  const image = (id: string) =>
    actions.addMedia({
      ...{ id, ref: `attachment://v1:${"ab".repeat(32)}`, kind: "IMAGE" },
      ...{ alt: "", mimeType: "image/png", bytes: 9, aiGenerated: false },
      ...{ by: bo, at },
    });
  const describeIt = (by: { id: string }, alt: string) =>
    actions.updateMedia({ id: "m", alt, by, at });

  it("tells somebody that they haven't seen the text yet", async () => {
    const postId = await writtenPost();
    const { contentRevision: open } = await reactor.send(postId, bo.id, [
      image("m"),
    ]);
    // Bo and Eli both have this one open. Bo saves a paragraph.
    const saved = await reactor.send(
      postId,
      bo.id,
      [edit(bo, { body: "Bo's paragraph" })],
      { expectedRevision: open },
    );
    expect(saved).toMatchObject({ madeOn: open, contentRevision: open + 1 });
    // Eli describes the image, which names no revision.
    const described = await reactor.send(postId, eli.id, [
      describeIt(eli, "A harbour"),
    ]);
    expect(described).toMatchObject({
      madeOn: open + 1,
      contentRevision: open + 2,
    });
    // As the app does it: hers is still the one she has seen.
    const seen = described.madeOn === open ? described.contentRevision : open;
    const list = await signedBy(eli, postId, [edit(eli, { body: "Eli's" })]);
    await expectRefused(
      postId,
      () => send(postId, eli, list, { expectedRevision: seen }),
      "CONFLICT",
    );
    await expect(stateOf(postId)).resolves.toMatchObject({
      body: "Bo's paragraph",
    });
  });

  it("goes along if nobody else was there", async () => {
    const postId = await writtenPost();
    let { contentRevision: seen } = await reactor.send(postId, bo.id, [
      image("m"),
    ]);
    for (const step of [
      describeIt(bo, "A harbour"),
      edit(bo, { body: "More" }),
      comment(bo),
    ]) {
      const answer = await reactor.send(postId, bo.id, [step]);
      expect(answer.madeOn).toBe(seen);
      seen = answer.contentRevision;
    }
  });

  it("is told by whatever plans a post, too", async () => {
    const postId = await approvedPost();
    const { contentRevision } = await stateOf(postId);
    const same = { madeOn: contentRevision, contentRevision };
    const slotAt = new Date(Date.now() + 86_400_000).toISOString();
    for (const [name, args] of [
      ["mastheadSchedule", { postId, slotAt }],
      ["mastheadUnschedule", { postId }],
      ["mastheadPublishNow", { postId }],
    ] as const) {
      await expect(reactor.run(name, args, eli.id)).resolves.toMatchObject(
        same,
      );
    }
  });
});

describe("what a post needs before others review it", () => {
  it("is told, problem by problem", async () => {
    const postId = await newPost();
    await reactor.send(postId, bo.id, [
      edit(bo, { title: SECRET, slug: slugs(), body: "" }),
      goTo(bo, {}, { channelId: letter, role: "COPY" }),
    ]);
    const list = await signedBy(bo, postId, [submit(bo)]);
    const { problems } = await expectRefused(
      postId,
      () => send(postId, bo, list),
      "PROBLEMS",
    );
    expect(problems).toMatchObject([
      { channelId: "blog", level: "stop", code: "no-text" },
      { channelId: letter, level: "stop", code: "no-text" },
    ]);
    expect(JSON.stringify(problems)).not.toContain(SECRET);
  });

  it("is looked at as the post is by then, within a batch, too", async () => {
    const postId = await newPost();
    await expect(
      reactor.send(postId, bo.id, [
        edit(bo, { title: "News", slug: slugs(), body: "Text" }),
        goTo(bo, {}),
        submit(bo),
      ]),
    ).resolves.toMatchObject({ status: "IN_REVIEW" });
    const other = await writtenPost();
    const list = await signedBy(bo, other, [
      edit(bo, { body: "" }),
      submit(bo),
    ]);
    await expectRefused(other, () => send(other, bo, list), "PROBLEMS");
  });

  it("is a channel that is switched on", async () => {
    const postId = await writtenPost();
    const own = await signedBy(bo, postId, [submit(bo)]);
    await room.run("mastheadSetChannelEnabled", { id: "blog", enabled: false });
    const { problems } = await expectRefused(
      postId,
      () => send(postId, bo, own),
      "PROBLEMS",
    );
    expect(problems).toMatchObject([{ code: "channel-off" }]);
    await room.run("mastheadSetChannelEnabled", { id: "blog", enabled: true });
  });

  it("is an address, if it goes to the blog", async () => {
    const postId = await newPost();
    await reactor.send(postId, bo.id, [
      edit(bo, { title: "News", body: "Text" }),
      goTo(bo, {}),
    ]);
    const list = await signedBy(bo, postId, [submit(bo)]);
    const { problems } = await expectRefused(
      postId,
      () => send(postId, bo, list),
      "PROBLEMS",
    );
    expect(problems).toMatchObject([
      { channelId: "blog", code: "address-missing" },
    ]);
    await reactor.send(postId, bo.id, [
      goTo(bo, { channelId: toots, role: "POST" }),
      submit(bo),
    ]);
  });

  it("isn't an address, if it is a letter", async () => {
    const postId = await newPost();
    await reactor.send(postId, bo.id, [
      edit(bo, { title: "Letter 42", body: "Text" }),
      goTo(bo, { channelId: letter }),
      submit(bo),
    ]);
    const list = await signedBy(eli, postId, [review(eli)]);
    await send(postId, eli, list);
    expect((await stateOf(postId)).status).toBe("APPROVED");
  });
});

describe("an approval of a post that can't go out", () => {
  it("is refused with what is missing, if it was changed during the review", async () => {
    const postId = await submittedPost();
    await reactor.send(postId, bo.id, [edit(bo, { body: "" })]);
    const list = await signedBy(eli, postId, [review(eli)]);
    const { problems } = await expectRefused(
      postId,
      () => send(postId, eli, list),
      "PROBLEMS",
    );
    expect(problems).toMatchObject([
      { channelId: "blog", level: "stop", code: "no-text" },
    ]);
    // Whoever reads it can still say so.
    await reactor.send(postId, eli.id, [askForChanges(eli)]);
  });

  it("is refused if it has lost its address, or a channel is off", async () => {
    const postId = await submittedPost();
    await reactor.send(postId, bo.id, [edit(bo, { slug: null })]);
    const list = await signedBy(eli, postId, [review(eli)]);
    const { problems } = await expectRefused(
      postId,
      () => send(postId, eli, list),
      "PROBLEMS",
    );
    expect(problems).toMatchObject([
      { channelId: "blog", level: "stop", code: "address-missing" },
    ]);
    const other = await submittedPost();
    await room.run("mastheadSetChannelEnabled", { id: "blog", enabled: false });
    const late = await signedBy(eli, other, [review(eli)]);
    await expectRefused(other, () => send(other, eli, late), "PROBLEMS");
    await room.run("mastheadSetChannelEnabled", { id: "blog", enabled: true });
  });

  it("is refused for what is wrong with the review itself first", async () => {
    const postId = await room.post(eli.id);
    await reactor.send(postId, eli.id, [
      edit(eli, { title: "News", slug: slugs(), body: "Eli's" }),
      goTo(eli, {}),
      submit(eli),
      edit(eli, { body: "" }),
    ]);
    const alone = await signedBy(eli, postId, [review(eli)]);
    await expectRefused(postId, () => send(postId, eli, alone), "OWN_WORDS");
  });

  it("is about the one place only that was changed later", async () => {
    const postId = await refusedPlace();
    await reactor.send(postId, eli.id, [
      actions.reopenDestination({
        channelId: letter,
        text: "New",
        by: eli,
        at,
      }),
    ]);
    const turn = (id: string, enabled: boolean) =>
      room.run("mastheadSetChannelEnabled", { id, enabled });
    await turn(letter, false);
    const list = await signedBy(cy, postId, [reviewPlace(cy)]);
    const { problems } = await expectRefused(
      postId,
      () => send(postId, cy, list),
      "PROBLEMS",
    );
    expect(problems).toMatchObject([{ channelId: letter }]);
    await turn(letter, true);
    // The blog has its post already.
    await turn("blog", false);
    await reactor.send(postId, cy.id, [reviewPlace(cy)]);
    await turn("blog", true);
  });
});

describe("a post's address", () => {
  it("is told how long it can be, however long it is", async () => {
    const postId = await newPost();
    for (const length of [81, 201, 5000]) {
      const slug = "x".repeat(length);
      const list = await signedBy(bo, postId, [edit(bo, { slug })]);
      await expectRefused(
        postId,
        () => send(postId, bo, list),
        "INVALID_SLUG",
        /up to 80 lowercase letters/,
      );
    }
  });

  it("belongs to one post of the publication", async () => {
    const slug = slugs();
    const first = await newPost();
    await reactor.send(first, bo.id, [edit(bo, { slug })]);
    // Its own once more is fine.
    await reactor.send(first, bo.id, [edit(bo, { slug, title: "New" })]);
    const second = await newPost();
    const list = await signedBy(bo, second, [edit(bo, { slug })]);
    const { postId } = await expectRefused(
      second,
      () => send(second, bo, list),
      "REFUSED",
      /has this address already\. Choose another/,
    );
    expect(postId).toBe(first);

    const own = await reactor.newsroom();
    const elsewhere = await own.post(bo.id);
    await reactor.send(elsewhere, bo.id, [edit(bo, { slug })]);

    await reactor.send(first, bo.id, [edit(bo, { slug: slugs() })]);
    await reactor.send(second, bo.id, [edit(bo, { slug })]);
  });

  it("goes to one of two who take it at the same time", async () => {
    const slug = slugs();
    const posts = await Promise.all([newPost(), newPost()]);
    const outcomes = await Promise.allSettled(
      posts.map((id) => reactor.act(id, bo.id, [edit(bo, { slug })])),
    );
    expect(outcomes.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
  });
});

describe("where a post goes", () => {
  it("is a channel that exists, in a role it offers", async () => {
    const postId = await newPost();
    for (const [place, code] of [
      [{ channelId: "gone", role: "POST" }, "CHANNEL_NOT_FOUND"],
      [{ channelId: letter, role: "TEASER" }, "INVALID"],
    ] as const) {
      const list = await signedBy(bo, postId, [goTo(bo, {}, place)]);
      await expectRefused(postId, () => send(postId, bo, list), code);
    }
  });

  it("can only be left once the channel is gone", async () => {
    const channelId = (await room.run("mastheadAddChannel", {
      moduleId: "substack",
      name: "Second",
      address: "https://second.substack.com",
    })) as string;
    const postId = await writtenPost();
    const both = goTo(bo, {}, { channelId, role: "COPY" });
    await reactor.send(postId, bo.id, [both]);
    await room.run("mastheadRemoveChannel", { id: channelId });
    const change = actions.editDestination({
      channelId,
      text: "T",
      by: bo,
      at,
    });
    for (const step of [both, change]) {
      const list = await signedBy(bo, postId, [step]);
      await expectRefused(
        postId,
        () => send(postId, bo, list),
        "CHANNEL_NOT_FOUND",
        /Remove it from the post/,
      );
    }
    await reactor.send(postId, bo.id, [
      actions.removeDestination({ channelId, by: bo, at }),
    ]);
  });
});

describe("what the document refuses", () => {
  it("reaches the caller with its name and in plain words", async () => {
    const postId = await writtenPost();
    await reactor.send(postId, eli.id, [edit(eli, { body: "Eli's" })]);
    await reactor.send(postId, bo.id, [submit(bo)]);
    await reactor.send(postId, cy.id, [askForChanges(cy)]);
    await reactor.send(postId, bo.id, [
      edit(bo, { body: "Eli's" }),
      submit(bo),
    ]);
    const alone = await writtenPost();
    await reactor.send(alone, eli.id, [edit(eli, { title: "T", body: "B" })]);
    await reactor.send(alone, eli.id, [submit(eli)]);
    const [first, second] = [
      await signedBy(eli, alone, [review(eli, { contentHash: "0" })]),
      await signedBy(bo, alone, [submit(bo)]),
    ];
    const other = await expectRefused(
      alone,
      () => send(alone, eli, first),
      "OTHER_TEXT",
      /Read it again/,
    );
    expect(other.errorName).toBe("OtherText");
    await expectRefused(
      alone,
      () => send(alone, bo, second),
      "WRONG_STATUS",
      /faster/,
    );
  });

  it("is somebody's own approval of their words", async () => {
    const postId = await room.post(eli.id);
    await reactor.send(postId, eli.id, [
      edit(eli, { title: "News", slug: slugs(), body: "Eli's" }),
      goTo(eli, {}),
      submit(eli),
    ]);
    const alone = await signedBy(eli, postId, [review(eli)]);
    await expectRefused(
      postId,
      () => send(postId, eli, alone),
      "OWN_WORDS",
      /Somebody else has to approve/,
    );
  });

  it("without a word of the post in the answer or the log", async () => {
    const postId = await writtenPost();
    for (const step of [
      { title: SECRET, slug: SECRET },
      { title: [SECRET] },
      { title: SECRET, body: `${SECRET}\0` },
      { title: SECRET, tags: SECRET },
    ].map((input) => ({ ...edit(bo, {}), input: { ...input, by: bo, at } }))) {
      const list = await signedBy(bo, postId, [step]);
      const error = await send(postId, bo, list).catch(
        (thrown: unknown) => thrown as Error,
      );
      expect(error).toBeInstanceOf(Error);
      expect(JSON.stringify(error)).not.toContain(SECRET);
      expect((error as Error).stack).not.toContain(SECRET);
    }
    const said = JSON.stringify([...log.mock.calls, ...warn.mock.calls]);
    expect(said).not.toContain(SECRET);
  });

  it("says which character can't be stored", async () => {
    const postId = await writtenPost();
    const list = await signedBy(bo, postId, [edit(bo, { body: "A\0B" })]);
    await expectRefused(postId, () => send(postId, bo, list), "INVALID");
    // Wherever it is, the database would refuse it, and the reactor log it all.
    const [step] = await reactor.made(postId, [edit(bo, { body: SECRET })]);
    const signer = await signerOf(bo);
    const app = { ...signer.app, name: "mast\0head" };
    const other = Object.create(signer, {
      app: { value: app },
    }) as typeof signer;
    for (const bad of [
      await signed(signer, postId, [{ ...step, id: "a\0b" }]),
      await signed(other, postId, [step]),
    ]) {
      await expectRefused(postId, () => send(postId, bo, bad), "INVALID");
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
    // The six characters that stand for it in code are fine.
    await reactor.send(postId, bo.id, [edit(bo, { body: "A\\u0000B" })]);
  });
});

describe("whoever comes in between", () => {
  it("past the API isn't mistaken for a success", async () => {
    const postId = await writtenPost();
    const { write } = reactor.client;
    const execute = write.execute.bind(write);
    const spy = vi.spyOn(write, "execute");
    spy.mockImplementationOnce(async (...args) => {
      const [first] = await signedBy(bo, postId, [submit(bo)], Date.now());
      await (
        await execute(postId, "main", [first])
      ).readable;
      return execute(...args);
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const from = Date.now() + 90;
      await expect(
        reactor.send(postId, bo.id, [submit(bo)], { from }),
      ).rejects.toMatchObject(refusal("REFUSED", /same moment\. Reload/));
    } finally {
      vi.useRealTimers();
      spy.mockRestore();
    }
  });

  it("without any business here can't make others wait", async () => {
    const postId = await newPost();
    const stranger = { id: PEOPLE.stranger };
    const list = await signedBy(stranger, postId, [comment(stranger)]);
    await withLock(postLock(postId), () =>
      expect(send(postId, stranger, list)).rejects.toMatchObject(
        refusal("POST_NOT_FOUND", /ask an admin/),
      ),
    );
  });
});

describe("the order of the checks", () => {
  it("is always the same, whatever else is wrong", async () => {
    const postId = await writtenPost();
    const signer = await signerOf(eli);
    /** Wrong in every way, and better by one thing each time. */
    const wrong = {
      ...actions.submit({ by: eli, at }),
      type: "SCHEDULE",
      timestampUtcMs: at,
    };
    const lie = (post: Parameters<typeof fingerprint>[0]) => ({
      ...(
        review(eli, { rules: { ...rules, requiredApprovals: 0 } }) as (
          given: typeof post,
        ) => Action
      )(post),
      timestampUtcMs: at,
    });
    const { global } = (await reactor.readPost(postId)).state;
    const revision = { expectedRevision: 99 };
    const sign = (action: Action) => signed(signer, postId, [action]);
    // Signed by Eli, but for another post.
    const elsewhere = await signed(signer, await newPost(), [wrong]);
    await expectRefused(
      postId,
      () => send(postId, eli, elsewhere, revision),
      "SIGNATURE",
    );
    const dateOf = (action: Action) => dated(action, Date.now());
    await expectRefused(
      postId,
      () => send("gone", eli, [wrong], revision),
      "POST_NOT_FOUND",
    );
    await expectRefused(
      postId,
      () => send(postId, eli, [wrong], revision),
      "SIGNATURE",
    );
    for (const [action, code] of [
      [wrong, "NOT_ALLOWED"],
      [lie(global), "CLOCK"],
      [dateOf(lie(global)), "RULES"],
      [dateOf((review(eli) as (post: object) => Action)(global)), "CONFLICT"],
    ] as const) {
      const list = await sign(action);
      await expectRefused(
        postId,
        () => send(postId, eli, list, revision),
        code,
      );
    }
    const { contentRevision } = global;
    const last = await sign(
      dateOf((review(eli) as (post: object) => Action)(global)),
    );
    await expectRefused(
      postId,
      () => send(postId, eli, last, { expectedRevision: contentRevision }),
      "WRONG_STATUS",
    );
  });
});

describe("somebody on a slow connection", () => {
  it("can send the very same thing twice, and it happens once", async () => {
    const postId = await writtenPost();
    const { contentRevision } = await stateOf(postId);
    const list = await signedBy(bo, postId, [
      edit(bo, { body: "New" }),
      comment(bo),
    ]);
    const expected = { expectedRevision: contentRevision };
    const both = await Promise.all([
      send(postId, bo, list, expected),
      send(postId, bo, list, expected),
    ]);
    expect(both[0]).toEqual(both[1]);
    expect(both[0]).toMatchObject({ contentRevision: contentRevision + 1 });
    const { comments } = await stateOf(postId);
    expect(comments).toHaveLength(1);
    // Also after somebody has said something in between.
    await reactor.send(postId, eli.id, [comment(eli)]);
    const again = await send(postId, bo, list, expected);
    expect(again).toEqual({
      ...both[0],
      revision: both[0].revision + 1,
      changedAt: (await reactor.readPost(postId)).header.lastModifiedAtUtcIso,
    });
  });

  it("gets the answer of the first time, though the text has changed since", async () => {
    const postId = await writtenPost();
    const { contentRevision: open } = await stateOf(postId);
    const list = await signedBy(bo, postId, [
      edit(bo, { body: "New" }),
      edit(bo, { title: "Newer" }),
    ]);
    const expected = { expectedRevision: open };
    await send(postId, bo, list, expected);
    await reactor.send(postId, eli.id, [edit(eli, { body: "Eli's" })]);
    const { madeOn, contentRevision } = await send(postId, bo, list, expected);
    expect([madeOn, contentRevision]).toEqual([open, open + 2]);
    // So the next save finds out.
    const next = await signedBy(bo, postId, [edit(bo, { body: "Next" })]);
    await expectRefused(
      postId,
      () => send(postId, bo, next, { expectedRevision: contentRevision }),
      "CONFLICT",
    );
  });

  it("isn't told that something is done that the reactor has refused", async () => {
    const postId = await writtenPost();
    // Only editors may do that, and only the reactor knows it.
    const list = await signedBy(bo, postId, [actions.archive({ by: bo, at })]);
    await expectRefused(postId, () => send(postId, bo, list), "FORBIDDEN");
    await reactor.send(postId, eli.id, [comment(eli)]);
    await expectRefused(postId, () => send(postId, bo, list), "CLOCK");
  });

  it("isn't told so either if only the same thing signed anew got in", async () => {
    const postId = await writtenPost();
    const step = comment(bo, "same");
    const lost = await signedBy(bo, postId, [step]);
    vi.spyOn(reactor.client.write, "execute").mockRejectedValueOnce(
      new Error("the process is gone"),
    );
    await expect(send(postId, bo, lost)).rejects.toMatchObject(
      refusal("INTERNAL_SERVER_ERROR", /Try again/),
    );
    log.mockClear();
    await reactor.send(postId, bo.id, [step], { from: Date.now() + 50 });
    await expectRefused(postId, () => send(postId, bo, lost), "CLOCK");
  });

  it("can't bring back what was refused, or half of something", async () => {
    const postId = await writtenPost();
    const [one, two] = await signedBy(bo, postId, [comment(bo), comment(bo)]);
    await send(postId, bo, [one]);
    await reactor.send(postId, bo.id, [comment(bo)]);
    await expectRefused(postId, () => send(postId, bo, [one, two]), "CLOCK");
    await expectRefused(postId, () => send(postId, bo, [two]), "CLOCK");
    // The same id with other words is another action.
    const changed = {
      ...one,
      input: { ...(one.input as object), text: "Other" },
    };
    const again = await signed(await signerOf(bo), postId, [changed]);
    await expectRefused(postId, () => send(postId, bo, again), "CLOCK");
    const later = dated(changed, Date.now() + 5);
    const reused = await signed(await signerOf(bo), postId, [later]);
    await expectRefused(
      postId,
      () => send(postId, bo, reused),
      "DUPLICATE_COMMENT",
    );
  });
});

describe("two people at the same moment", () => {
  it("both approve, and both count", async () => {
    await room.run("mastheadSetReviewRules", {
      requiredApprovals: 2,
      allowSelfApproval: false,
    });
    rules = await rulesNow();
    try {
      const postId = await submittedPost();
      await Promise.all(
        [cy, di].map((by) => reactor.act(postId, by.id, [review(by)])),
      );
      await expect(stateOf(postId)).resolves.toMatchObject({
        status: "APPROVED",
        reviews: [{}, {}],
      });
    } finally {
      await room.run("mastheadSetReviewRules", {
        requiredApprovals: 1,
        allowSelfApproval: false,
      });
    }
  });

  it("edit and approve, and whoever has to sign again learns that the text has changed", async () => {
    const postId = await submittedPost();
    const { contentRevision: read } = await stateOf(postId);
    const list = await signedBy(eli, postId, [review(eli)]);
    const from = Date.now() + 90;
    await reactor.send(postId, bo.id, [edit(bo, { body: "Unread" })], { from });
    const { contentRevision } = await expectRefused(
      postId,
      () => send(postId, eli, list),
      "CLOCK",
    );
    expect(contentRevision).toBe(read + 1);
  });

  it("edit and approve, and it is never approved with words nobody read", async () => {
    for (const delay of [0, 0, 5, 10, 20, 40]) {
      const postId = await submittedPost();
      const read = fingerprint(await stateOf(postId));
      const outcomes = await Promise.allSettled([
        reactor.act(postId, bo.id, [edit(bo, { body: "Unread" })], { delay }),
        reactor.act(postId, eli.id, [review(eli, { contentHash: read })], {
          delay: 20 - delay / 2,
        }),
      ]);
      expect(outcomes[0].status).toBe("fulfilled");
      const post = await stateOf(postId);
      expect(post).toMatchObject({ body: "Unread", status: "IN_REVIEW" });
      await expect(checkHistory(postId, room.publicationId)).resolves.toEqual({
        ok: true,
      });
    }
  });
});

describe("the version that was approved last", () => {
  const approvedOf = (postId: string, by = bo) =>
    reactor.run<ApprovedVersion | null>("mastheadApproved", { postId }, by.id);

  it("stays while people write a new one, with who wrote and approved it", async () => {
    const postId = await submittedPost();
    await expect(approvedOf(postId)).resolves.toBeNull();
    const text = await stateOf(postId);
    await reactor.send(postId, eli.id, [review(eli)]);
    const approved = await approvedOf(postId);
    expect(approved).toMatchObject({
      title: "News",
      body: "Text",
      slug: text.slug,
      destinations: [{ channelId: "blog", role: "MAIN", withoutMedia: false }],
      contentRevision: text.contentRevision,
      contentHash: fingerprint(text),
      contributors: [bo],
      reviews: [{ reviewer: eli, verdict: "APPROVE" }],
      changedPlaces: [],
    });
    await reactor.send(postId, eli.id, [edit(eli, { body: "Eli's" })]);
    await reactor.send(postId, eli.id, [edit(eli, { body: "Eli's own" })]);
    await expect(approvedOf(postId)).resolves.toEqual(approved);
    await reactor.send(postId, cy.id, [review(cy)]);
    await expect(approvedOf(postId)).resolves.toMatchObject({
      body: "Eli's own",
      contributors: [{ id: bo.id }, { id: eli.id }],
    });
  });

  it("is kept, too, if somebody approves and changes it in one go", async () => {
    const postId = await submittedPost();
    await reactor.send(postId, eli.id, [
      review(eli),
      edit(eli, { body: "Eli's" }),
    ]);
    await expect(stateOf(postId)).resolves.toMatchObject({
      status: "IN_REVIEW",
    });
    await expect(approvedOf(postId)).resolves.toMatchObject({ body: "Text" });
  });

  it("doesn't stop the approval if it can't be kept", async () => {
    const postId = await submittedPost();
    const keep = vi.spyOn(approved, "keepApproved");
    keep.mockResolvedValueOnce(false);
    keep.mockRejectedValueOnce(new Error("database is gone"));
    await expect(
      reactor.send(postId, eli.id, [review(eli)]),
    ).resolves.toMatchObject({ status: "APPROVED" });
    expect(log).toHaveBeenLastCalledWith(
      expect.stringMatching(/approved version isn't kept yet/),
    );
    log.mockClear();
    keep.mockRestore();
    await reactor.send(postId, eli.id, [edit(eli, { body: "Eli's" })]);
    await expect(approvedOf(postId)).resolves.toMatchObject({ body: "Text" });
  });

  it("is what is there if keeping it has failed", async () => {
    const postId = await submittedPost();
    // Past the API, so that nobody notes it.
    await reactor.play(postId, ...(await reactor.made(postId, [review(eli)])));
    await expect(approvedOf(postId)).resolves.toMatchObject({ body: "Text" });
    await reactor.send(postId, eli.id, [edit(eli, { body: "Eli's" })]);
    await expect(approvedOf(postId)).resolves.toMatchObject({ body: "Text" });
  });

  it("has a place that was changed later as it was approved then", async () => {
    const postId = await refusedPlace();
    const textFor = async () =>
      (await approvedOf(postId))?.destinations.map(({ text }) => text);
    await reactor.send(postId, eli.id, [
      actions.reopenDestination({
        channelId: letter,
        text: "Short",
        by: eli,
        at,
      }),
    ]);
    await expect(textFor()).resolves.toEqual([null, null]);
    await reactor.send(postId, cy.id, [reviewPlace(cy)]);
    await expect(textFor()).resolves.toEqual([null, "Short"]);
    await expect(approvedOf(postId)).resolves.toMatchObject({
      reviews: [{ reviewer: eli }],
      changedPlaces: [
        {
          channelId: letter,
          contentHash: destinationFingerprint(await stateOf(postId), letter),
          contributors: [{ id: bo.id }, { id: eli.id }],
          reviews: [{ reviewer: cy }],
        },
      ],
    });
  });

  it("is for members", async () => {
    const postId = await approvedPost();
    await expect(
      approvedOf(postId, { id: PEOPLE.stranger }),
    ).rejects.toMatchObject(refusal("POST_NOT_FOUND", /ask an admin/));
  });
});

/**
 * The orders that `audit.test.ts` finds afterwards. Through the door, what
 * comes late doesn't get in.
 */
describe("a history that somebody wants to write into", () => {
  type Plan = [by: { id: string }, step: Step][];

  async function expectShut(honest: Plan, late: Plan, before: number) {
    const postId = await newPost();
    const dates: number[] = [];
    for (const [by, step] of honest) {
      // Leaves room for something in between.
      await new Promise((go) => setTimeout(go, 6));
      await reactor.send(postId, by.id, [step]);
      const { header } = await reactor.readPost(postId);
      dates.push(Date.parse(header.lastModifiedAtUtcIso));
    }
    let from = dates[before] - 4;
    for (const [by, step] of late) {
      const list = await signedBy(by, postId, [step], from++);
      await expectRefused(postId, () => send(postId, by, list), "CLOCK");
    }
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual({
      ok: true,
    });
  }
  const post = (by: { id: string }, text: string, delayMinutes = 0) =>
    goTo(by, { channelId: toots, role: "POST", text, delayMinutes });
  const place = () => ({ channelId: toots });

  it("can't make Bo's words count as somebody else's", () =>
    expectShut(
      [
        [bo, post(bo, "Bo's")],
        [
          eli,
          actions.editDestination({ ...place(), text: "Eli's", by: eli, at }),
        ],
        [bo, post(bo, "Eli's", 30)],
        [bo, submit(bo)],
        [eli, review(eli)],
      ],
      [[eli, actions.removeDestination({ ...place(), by: eli, at })]],
      1,
    ));

  it("can't make a body count as somebody else's", () =>
    expectShut(
      [
        [bo, post(bo, "One")],
        [bo, edit(bo, { body: "Bo's" })],
        [eli, edit(eli, { body: "Eli's" })],
        [bo, edit(bo, { body: "Eli's", title: "News" })],
        [bo, submit(bo)],
        [eli, review(eli)],
      ],
      [
        [eli, actions.archive({ by: eli, at })],
        [eli, actions.restore({ by: eli, at })],
      ],
      2,
    ));

  it("can't claim the words of whoever approved them", () =>
    expectShut(
      [
        [bo, post(bo, "One")],
        [eli, edit(eli, { body: "Eli's" })],
        [bo, submit(bo)],
        [eli, review(eli)],
      ],
      [[bo, edit(bo, { body: "Eli's" })]],
      1,
    ));

  it("can't undo a request for changes", () =>
    expectShut(
      [
        [bo, post(bo, "One")],
        [bo, submit(bo)],
        [di, review(di)],
        [bo, actions.withdraw({ by: bo, at })],
        [bo, submit(bo)],
        [cy, askForChanges(cy)],
      ],
      [[eli, review(eli)]],
      5,
    ));

  it("can't get something old in with something new", async () => {
    const postId = await approvedPost();
    const { header } = await reactor.readPost(postId);
    const last = Date.parse(header.lastModifiedAtUtcIso);
    const [fresh] = await reactor.made(postId, [comment(bo)]);
    const [old] = await reactor.made(postId, [comment(bo)], last - 1);
    for (const list of [
      [fresh, old],
      [old, fresh],
    ]) {
      const sent = await signed(await signerOf(bo), postId, list);
      await expectRefused(postId, () => send(postId, bo, sent), "CLOCK");
    }
    // Nor with the same date, and an id that would come first.
    const id = "00000000-0000-7000-8000-000000000000";
    const [same] = await reactor.made(postId, [{ ...comment(bo), id }], last);
    const sent = await signed(await signerOf(bo), postId, [same]);
    await expectRefused(postId, () => send(postId, bo, sent), "CLOCK");
  });
});
