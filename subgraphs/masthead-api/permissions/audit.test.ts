import { PGlite } from "@electric-sql/pglite";
import {
  removeGrant,
  setGrant,
  type Action,
  type Grant,
  type Operation,
} from "document-model";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { withLock } from "../locks.js";
import { PEOPLE } from "../testing.js";
import { Permissions } from "../testing-permissions.js";
import {
  attempt,
  createTestReactor,
  ENFORCES,
  dated,
  newSigner,
  SWITCHBOARD_WALLET,
  type Newsroom,
  type Step,
  type TestReactor,
} from "../testing-reactor.js";
import { rehearse, write } from "../writes.js";
import { checkHistory, judgedAnew } from "./audit.js";

const { actions } = Post;

/** Ada writes, the others are editors. */
const ada = { id: PEOPLE.author };
const bo = { id: PEOPLE.editor };
const cy = { id: `0x${"c7".repeat(20)}` };
const di = { id: `0x${"d1".repeat(20)}` };
const rules = {
  requiredApprovals: 1,
  allowSelfApproval: false,
  reviewers: [PEOPLE.admin, bo.id, cy.id, di.id],
};

let database: PGlite;
let reactor: TestReactor;
let room: Newsroom;
const log = vi.spyOn(console, "error").mockImplementation(() => {});
beforeAll(async () => {
  database = new PGlite();
  reactor = await createTestReactor({ database });
  room = await reactor.newsroom();
  await room.run("mastheadAddMember", { ...cy, name: "Cy", role: "EDITOR" });
  await room.run("mastheadAddMember", { ...di, name: "Di", role: "EDITOR" });
}, 60_000);
afterEach(() => log.mockClear());
afterAll(() => reactor.stop());

// ── a post on a day in the near future, so that all dates can be told ─────

/** Replaced by `on`. */
const at = "2026-01-01T00:00:00.000Z";
const x = { channelId: "x" };
const goTo = (by: { id: string }, text: string, delayMinutes = 0) =>
  actions.setDestinations({
    destinations: [{ ...x, role: "POST", text, delayMinutes }],
    by,
    at,
  });
const edit = (by: { id: string }, input: object) =>
  actions.editContent({ ...input, by, at });
let count = 0;
const review =
  (by: { id: string }, verdict: "APPROVE" | "REQUEST_CHANGES" = "APPROVE") =>
  (post: Parameters<typeof fingerprint>[0]) =>
    actions.review({
      id: `review-${++count}`,
      verdict,
      comment: verdict === "APPROVE" ? null : "Too long",
      contentHash: fingerprint(post),
      rules,
      by,
      at,
    });

/** A new post by Ada. `on` dates a step with a time of the day it plays on. */
async function newPost() {
  const postId = await room.post(ada.id);
  const day = Date.now() + 1000;
  const on = (clock: string, step: Step): Step => {
    const [hours, minutes, seconds = 0] = clock.split(":").map(Number);
    // The day begins at nine, just after the post was made.
    const when = day + ((hours - 9) * 3600 + minutes * 60 + seconds) * 1000;
    return (post) =>
      dated(typeof step === "function" ? step(post) : step, when);
  };
  const play = (...steps: Step[]) => reactor.play(postId, ...steps);
  return { postId, on, play };
}

/** Whether the scheduler's own checks would let the post go out. */
async function mayStart(postId: string): Promise<boolean> {
  const post = await reactor.readPost(postId);
  const slotAt = new Date(Date.now() + 86_400_000).toISOString();
  try {
    rehearse(Post, post, [
      actions.schedule({ slotAt, by: bo, at: slotAt }),
      actions.startPublishing({
        deliveries: post.state.global.destinations.map(({ channelId }) => ({
          channelId,
          status: "QUEUED",
        })),
        contentHash: fingerprint(post.state.global),
        rules,
        at: slotAt,
      }),
    ]);
    return true;
  } catch {
    return false;
  }
}

const REFUSED = {
  ok: false,
  reason: expect.stringMatching(/history was changed .*new post/) as string,
};

describe("an honest post", () => {
  it("passes, with everything that people do", async () => {
    const { postId, on, play } = await newPost();
    await play(
      on("9:01", goTo(ada, "One")),
      on("9:02", edit(ada, { title: "News", body: "Text" })),
      on("9:03", actions.addComment({ id: "1", text: "Hm", by: bo, at })),
      on("9:04", actions.submit({ by: ada, at })),
      on("9:05", review(cy, "REQUEST_CHANGES")),
      on("9:06", edit(bo, { body: "Better" })),
      on("9:07", actions.submit({ by: ada, at })),
      on("9:08", review(cy)),
    );
    await expect(mayStart(postId)).resolves.toBe(true);
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual({
      ok: true,
    });
    expect(log).not.toHaveBeenCalled();
  });
});

describe("a history that somebody wrote into", () => {
  type Plan = [clock: string, step: Step][];

  /**
   * Plays the steps, and then those with a date that is long gone. The post
   * itself looks as if it may go out, and only its history tells.
   */
  async function expectFound(honest: Plan, late: Plan) {
    const { postId, on, play } = await newPost();
    await play(...honest.map(([clock, step]) => on(clock, step)));
    await expect(mayStart(postId)).resolves.toBe(false);
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual({
      ok: true,
    });
    await play(...late.map(([clock, step]) => on(clock, step)));
    await expect(mayStart(postId)).resolves.toBe(true);
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual(
      REFUSED,
    );
  }

  it("is found when Bo's words then count as Ada's", () =>
    expectFound(
      [
        ["9:01", goTo(ada, "Ada's")],
        ["9:03", actions.editDestination({ ...x, text: "Bo's", by: bo, at })],
        ["9:04", goTo(ada, "Bo's", 30)],
        ["9:05", actions.submit({ by: ada, at })],
        ["9:06", review(bo)],
      ],
      [["9:02:30", actions.removeDestination({ ...x, by: bo, at })]],
    ));

  it("is found when Bo's body then counts as Ada's", () =>
    expectFound(
      [
        ["9:01", goTo(ada, "One")],
        ["9:02", edit(ada, { body: "Ada's" })],
        ["9:03", edit(bo, { body: "Bo's" })],
        ["9:04", edit(ada, { body: "Bo's", title: "News" })],
        ["9:05", actions.submit({ by: ada, at })],
        ["9:06", review(bo)],
      ],
      [
        ["9:02:59", actions.archive({ by: bo, at })],
        ["9:03:01", actions.restore({ by: bo, at })],
      ],
    ));

  it("is found when Ada claims Bo's words, who approved them", () =>
    expectFound(
      [
        ["9:01", goTo(ada, "One")],
        ["9:03", edit(bo, { body: "Bo's" })],
        ["9:05", actions.submit({ by: ada, at })],
        ["9:06", review(bo)],
      ],
      [["9:02:59", edit(ada, { body: "Bo's" })]],
    ));

  it("is found when a request for changes is undone", () =>
    expectFound(
      [
        ["9:01", goTo(ada, "One")],
        ["9:05", actions.submit({ by: ada, at })],
        ["9:06", review(di)],
        ["9:07", actions.withdraw({ by: ada, at })],
        ["9:08", actions.submit({ by: ada, at })],
        ["9:09", review(cy, "REQUEST_CHANGES")],
      ],
      [["9:08:30", review(bo)]],
    ));

  /** An approved post, and a harmless comment to put in somewhere. */
  async function approved() {
    const post = await newPost();
    const { on, play } = post;
    await play(
      on("9:01", goTo(ada, "One")),
      on("9:02", actions.submit({ by: ada, at })),
      on("9:03", review(bo)),
    );
    const comment = (clock: string, by = ada) =>
      on(
        clock,
        actions.addComment({ id: `c${++count}`, text: "Hm", by, at }),
      ) as (post: object) => Action;
    return { ...post, comment: (clock: string) => comment(clock)({}) };
  }
  const check = (postId: string) =>
    expect(checkHistory(postId, room.publicationId)).resolves;

  it("is found when it came in one batch with something new", async () => {
    const { postId, comment } = await approved();
    const person = await reactor.person(ada.id);
    await expect(
      person.attempt(postId, [comment("9:04"), comment("9:02:30")]),
    ).resolves.toBe("applied");
    await check(postId).toEqual(REFUSED);
  });

  it("is found when it has the same date as what it goes before", async () => {
    const { postId, comment } = await approved();
    const person = await reactor.person(ada.id);
    // The reactor then goes by the action's id, which its sender chooses too.
    const first = {
      ...comment("9:03"),
      id: "00000000-0000-7000-8000-000000000000",
    };
    await expect(person.attempt(postId, [first])).resolves.toBe("applied");
    await check(postId).toEqual(REFUSED);
  });

  it("is found when it came by sync", async () => {
    const { postId, comment } = await approved();
    const person = await reactor.person(ada.id);
    await reactor.sync(postId, person, comment("9:04"));
    await check(postId).toEqual({ ok: true });
    await reactor.sync(postId, person, comment("9:05"), comment("9:02:30"));
    await check(postId).toEqual(REFUSED);
  });

  it("is found on whatever page of the log", async () => {
    const { postId, comment, play } = await approved();
    for (let n = 0; n < 210; n++) await play(comment(`9:04:${n / 10}`));
    await check(postId).toEqual({ ok: true });
    await play(comment("9:04:20.85"));
    await check(postId).toEqual(REFUSED);
  }, 30_000);

  it.runIf(ENFORCES)("isn't changed by what the reactor refused", async () => {
    const { postId, comment } = await approved();
    const stranger = await reactor.person(PEOPLE.stranger);
    await reactor.sync(postId, stranger, comment("9:02:30"));
    const rows = await reactor.operations(postId);
    expect(rows.some(({ deniedReason }) => deniedReason)).toBe(true);
    await check(postId).toEqual({ ok: true });
  });

  it.runIf(ENFORCES)(
    "isn't changed by a refused action that names two dates either",
    async () => {
      const { postId, comment } = await approved();
      const stranger = await reactor.person(PEOPLE.stranger);
      const claimed = comment("9:04");
      (claimed.input as { at: string }).at = "2020-01-01T00:00:00.000Z";
      await reactor.sync(postId, stranger, claimed);
      const rows = await reactor.operations(postId);
      expect(rows.at(-1)?.deniedReason).toBeTruthy();
      await check(postId).toEqual({ ok: true });
    },
  );

  it("is found when a review claims another date than it has", async () => {
    const { postId, on, play } = await newPost();
    await play(
      on("9:01", goTo(ada, "One")),
      on("9:02", actions.submit({ by: ada, at })),
    );
    const { global } = (await reactor.readPost(postId)).state;
    const late = (on("9:30", review(bo)) as (post: object) => Action)(global);
    const claimed = dated(late, late.timestampUtcMs).input as { at: string };
    claimed.at = new Date(Date.parse(claimed.at) - 1_200_000).toISOString();
    await play({ ...late, input: claimed });
    await expect(mayStart(postId)).resolves.toBe(true);
    await check(postId).toEqual(REFUSED);
  });
});

describe("an honest post that had bad luck", () => {
  /** One at a time, and nothing dated before what is there: sign again then. */
  async function throughTheDoor(
    postId: string,
    by: { id: string },
    make: Step,
    delay = 0,
  ): Promise<number> {
    const person = await reactor.person(by.id);
    for (let tries = 1; ; tries++) {
      const { state } = await reactor.readPost(postId);
      const action = dated(
        typeof make === "function" ? make(state.global) : make,
        Date.now(),
      );
      // The way to the Switchboard.
      if (tries === 1) await new Promise((go) => setTimeout(go, delay));
      const outcome = await withLock(postId, async () => {
        const { header } = await reactor.readPost(postId);
        return action.timestampUtcMs > header.lastModifiedAtUtcIso
          ? person.attempt(postId, [action])
          : "too old";
      });
      if (outcome === "applied") return tries;
      if (outcome !== "too old") throw new Error(outcome);
    }
  }

  it("passes when many act at the same moment, over slow connections", async () => {
    const postId = await room.post(ada.id);
    await throughTheDoor(postId, ada, goTo(ada, "One"));
    const everyone = [ada, bo, cy, di];
    const tries = await Promise.all(
      Array.from({ length: 12 }, (_, n) =>
        throughTheDoor(
          postId,
          everyone[n % 4],
          actions.addComment({
            id: `m${n}`,
            text: "Hm",
            by: everyone[n % 4],
            at,
          }),
          // The first to act is the last to arrive.
          120 - n * 10,
        ),
      ),
    );
    expect(Math.max(...tries)).toBeGreaterThan(1);
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual({
      ok: true,
    });
  });

  it("passes when the Switchboard acts after somebody whose clock is fast", async () => {
    const postId = await room.post(ada.id);
    const soon = Date.now() + 1500;
    await reactor.play(postId, dated(goTo(ada, "One"), soon));
    const post = await reactor.readPost(postId);
    const slotAt = new Date(soon).toISOString();
    await write({ clients: reactor.client }, Post, post, [
      actions.schedule({ slotAt, by: bo, at }),
      actions.unschedule({ by: bo, at }),
    ]);
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual({
      ok: true,
    });
  });
});

describe("a verdict that isn't what it was", () => {
  /** A row as in the log. The ids of its actions are all that is looked at. */
  const row = (index: number, id: string, more: Partial<Operation> = {}) =>
    ({ index, skip: 0, action: { id }, ...more }) as Operation;
  const [no, wrong] = [{ deniedReason: "no" }, { error: "no" }];

  it("is found whether the reactor or the reducer has changed its mind", () => {
    const before = [row(0, "a"), row(1, "b")];
    for (const now of [no, wrong]) {
      const after = [row(2, "a", { skip: 2 }), row(3, "b", now)];
      expect(judgedAnew([...before, ...after])).toBe(before[1]);
    }
    // It isn't there at all any more.
    expect(judgedAnew([...before, row(2, "a", { skip: 2 })])).toBe(before[1]);
  });

  it("is found the other way round, too", () => {
    for (const once of [no, wrong]) {
      const refused = row(0, "a", once);
      expect(judgedAnew([refused, row(1, "a", { skip: 1 })])).toBe(refused);
    }
  });

  it("isn't found where it only was repeated", () => {
    const log = [row(0, "a"), row(1, "b", no), row(2, "c", wrong)];
    const again = [
      row(3, "a", { skip: 3 }),
      row(4, "b", no),
      row(5, "c", wrong),
    ];
    expect(judgedAnew(log)).toBeUndefined();
    expect(judgedAnew([...log, ...again])).toBeUndefined();
  });
});

describe("a post of which something was taken back", () => {
  const LOST = {
    ok: false,
    reason: expect.stringMatching(/no longer counts.* new post/) as string,
  };
  const eve = { id: `0x${"e7".repeat(20)}` };
  beforeEach(() =>
    room.run("mastheadAddMember", { ...eve, name: "Eve", role: "EDITOR" }),
  );
  /** Past the door, which lets nobody be that far ahead. */
  const soon = (ms = 0) => Date.now() + 60_000 + ms;

  it.runIf(ENFORCES)(
    "is found when somebody was removed just after they did something",
    async () => {
      const postId = await room.post(ada.id);
      const hello = actions.addComment({ id: "1", text: "Hello", by: eve, at });
      const bye = actions.addComment({ id: "2", text: "Bye", by: ada, at });
      await reactor.play(postId, dated(hello, soon()));
      await reactor.play(postId, dated(bye, soon(10)));
      // By Eve's clock, that was before what she wrote. The reactor takes it back.
      await room.run("mastheadRemoveMember", eve);
      await reactor.quiet();
      const { comments } = (await reactor.readPost(postId)).state.global;
      expect(comments).toMatchObject([{ id: "2" }]);
      await expect(checkHistory(postId, room.publicationId)).resolves.toEqual(
        LOST,
      );
      // Which one it was, and not a word of it.
      expect(log).toHaveBeenLastCalledWith(
        expect.stringMatching(/ADD_COMMENT .*doesn't any more/),
      );
      expect(JSON.stringify(log.mock.calls)).not.toContain("Hello");
    },
  );

  it.runIf(ENFORCES)(
    "is found when a request for changes falls with it",
    async () => {
      const { postId, on, play } = await newPost();
      await play(
        on("9:01", goTo(ada, "Ada's")),
        on("9:02", actions.submit({ by: ada, at })),
        on("9:03", review(cy)),
        on(
          "9:04",
          actions.editDestination({ ...x, text: "Eve's", by: eve, at }),
        ),
        on("9:05", review(bo, "REQUEST_CHANGES")),
      );
      const { status } = (await reactor.readPost(postId)).state.global;
      expect(status).toBe("CHANGES_REQUESTED");
      // Dated before the last two.
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 210_000 });
      await room.run("mastheadRemoveMember", eve);
      vi.useRealTimers();
      await reactor.quiet();
      const { global } = (await reactor.readPost(postId)).state;
      expect(global.status).toBe("APPROVED");
      await expect(mayStart(postId)).resolves.toBe(true);
      await expect(checkHistory(postId, room.publicationId)).resolves.toEqual(
        LOST,
      );
    },
  );
});

describe("a post that isn't what it seems", () => {
  it("is found when somebody else created it", async () => {
    const { postId, on, play } = await newPost();
    await play(on("9:01", goTo(ada, "One")));
    const original = await reactor.readPost(postId);
    const copy = await reactor.client.read.newDocument("masthead/post");
    Object.assign(copy.state, structuredClone(original.state));
    copy.header.sig.publicKey = original.header.sig.publicKey;
    // Through an open door the Switchboard even signs it, and puts it there.
    const { write } = reactor.client;
    await (
      await write.create(copy)
    ).readable;
    await (
      await write.addRelationship(room.driveId, copy.header.id, "child")
    ).readable;
    // And its creator can have the Switchboard sign operations on its policy.
    if (ENFORCES) {
      const [grant] = original.state.auth.grants;
      await expect(
        attempt(reactor.client, copy.header.id, [setGrant({ grant })]),
      ).resolves.toBe("applied");
    }
    await expect(
      checkHistory(copy.header.id, room.publicationId),
    ).resolves.toMatchObject({
      ok: false,
      reason: expect.stringMatching(/wasn't created with Masthead/) as string,
    });
  });

  /** Waits, so that the next action is dated after the one before. */
  const later = async (postId: string, step: Step) => {
    await new Promise((go) => setTimeout(go, 5));
    const { global } = (await reactor.readPost(postId)).state;
    return dated(typeof step === "function" ? step(global) : step, Date.now());
  };
  const hole: Grant = {
    id: "hole",
    description: "",
    effect: "allow",
    principal: { address: PEOPLE.stranger },
    capability: { can: "execute" },
  };

  it.runIf(ENFORCES)(
    "is found when its policy was opened and closed again, and nothing else",
    async () => {
      const postId = await room.post(ada.id);
      await reactor.play(postId, await later(postId, goTo(ada, "One")));
      const { auth } = (await reactor.readPost(postId)).state;
      const check = () => checkHistory(postId, room.publicationId);
      await expect(check()).resolves.toEqual({ ok: true });
      // What an unsigned action does that gets through an open door.
      await attempt(reactor.client, postId, [setGrant({ grant: hole })]);
      await expect(check()).resolves.toEqual(REFUSED);
      await attempt(reactor.client, postId, [removeGrant({ id: "hole" })]);
      expect((await reactor.readPost(postId)).state.auth.grants).toEqual(
        auth.grants,
      );
      await expect(check()).resolves.toEqual(REFUSED);
    },
  );

  it.runIf(ENFORCES)(
    "is found when its creation has left out the first grants",
    async () => {
      const postId = await room.post(ada.id);
      // Without them, the reactor doesn't look at the policy for old dates. No
      // creation ends like that any more, so they are taken out of the log here.
      await database.query(
        `delete from reactor."Operation" where "documentId" = $1 and scope = 'auth'`,
        [postId],
      );
      await expect(reactor.operations(postId, "auth")).resolves.toEqual([]);
      await expect(checkHistory(postId, room.publicationId)).resolves.toEqual(
        REFUSED,
      );
    },
  );

  it.runIf(ENFORCES)(
    "is found when a grant was only set once more",
    async () => {
      const postId = await room.post(ada.id);
      const [grant] = (await reactor.readPost(postId)).state.auth.grants;
      await expect(
        attempt(reactor.client, postId, [setGrant({ grant })]),
      ).resolves.toBe("applied");
      await expect(checkHistory(postId, room.publicationId)).resolves.toEqual(
        REFUSED,
      );
    },
  );

  it("is found when somebody hung something under it", async () => {
    const postId = await room.post(ada.id);
    const other = await room.post(ada.id);
    const { write: send } = reactor.client;
    await (
      await send.addRelationship(postId, other, "other")
    ).readable;
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual(
      REFUSED,
    );
  });

  it("is found when its publication's drive is open", async () => {
    const elsewhere = await reactor.newsroom();
    const postId = await elsewhere.post(ada.id);
    const check = () => checkHistory(postId, elsewhere.publicationId);
    await expect(check()).resolves.toEqual({ ok: true });
    await reactor.permissions.setDocumentProtection(elsewhere.driveId, false);
    await expect(check()).resolves.toMatchObject({
      ok: false,
      reason: expect.stringMatching(/Open its drive in Masthead/) as string,
    });
  });

  it("is found when it is no post at all", async () => {
    await expect(
      checkHistory(room.publicationId, room.publicationId),
    ).resolves.toMatchObject({
      ok: false,
    });
  });
});

it("passes after a restart", async () => {
  const database = new PGlite();
  const permissions = new Permissions();
  const server = await newSigner(SWITCHBOARD_WALLET, "switchboard");
  const before = await createTestReactor({ database, permissions, server });
  const daily = await before.newsroom();
  const postId = await daily.post(ada.id);
  const now = () => Date.now();
  await before.play(postId, dated(goTo(ada, "One"), now()));
  await before.stop();
  const after = await createTestReactor({ database, permissions, server });
  await after.play(postId, dated(actions.submit({ by: ada, at }), now()));
  await expect(checkHistory(postId, daily.publicationId)).resolves.toEqual({
    ok: true,
  });
  await after.stop();
}, 60_000);
