/**
 * What the door has let in stays in, whoever gets another role afterwards. The
 * reactor judges an action by the date on it whenever it judges it again, and
 * so does every other reactor that gets it, so these tests ask both.
 */
import type { Operation } from "document-model";
import { fingerprint } from "../../document-models/post/fingerprint.js";
import { Post } from "../../document-models/post/index.js";
import { rulesOf } from "../../lib/publication.js";
import * as accepted from "./accepted.js";
import { checkHistory } from "./permissions/audit.js";
import { findPublication } from "./permissions/find.js";
import * as groups from "./permissions/groups.js";
import { PEOPLE, refusal } from "./testing.js";
import {
  createTestReactor,
  type Newsroom,
  type Step,
  type TestReactor,
} from "./testing-reactor.js";

const { actions } = Post;

/** Bo and Rae write. Eli and Cy are editors, Ada is the admin. */
const bo = { id: PEOPLE.author };
const rae = { id: PEOPLE.reader };
const eli = { id: PEOPLE.editor };
const cy = { id: `0x${"c7".repeat(20)}` };

let reactor: TestReactor;
let replica: Awaited<ReturnType<TestReactor["replica"]>>;
let room: Newsroom;
const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
const log = vi.spyOn(console, "error").mockImplementation(() => {});
beforeAll(async () => {
  reactor = await createTestReactor();
  replica = await reactor.replica();
}, 60_000);
beforeEach(async () => {
  room = await reactor.newsroom();
  await room.run("mastheadAddMember", { ...cy, name: "Cy", role: "EDITOR" });
});
afterAll(async () => {
  warn.mockRestore();
  log.mockRestore();
  await replica.stop();
  await reactor.stop();
});

const at = "2026-01-01T00:00:00.000Z";
const wait = (ms: number) => new Promise((go) => setTimeout(go, ms));
const setRole = (who: { id: string }, role: string) =>
  room.run("mastheadSetMemberRole", { ...who, role });
const comment = (by: { id: string }) =>
  actions.addComment({ id: crypto.randomUUID(), text: "Hm", by, at });
const write = (by: { id: string }, body: string, more: object = {}) =>
  actions.editContent({ title: "News", body, by, at, ...more });
async function review(by: { id: string }, more: object = {}): Promise<Step> {
  const publication = await findPublication(room.driveId);
  if (!publication) throw new Error("There is no publication");
  const { reviewers, ...rules } = rulesOf(publication.state.global);
  return (post) =>
    actions.review({
      id: crypto.randomUUID(),
      verdict: "APPROVE",
      contentHash: fingerprint(post),
      rules: { ...rules, reviewers: [...reviewers] },
      by,
      at,
      ...more,
    });
}
const stateOf = async (postId: string) =>
  (await reactor.readPost(postId)).state.global;

async function submittedPost(): Promise<string> {
  const postId = await room.post(bo.id);
  await reactor.act(postId, bo.id, [
    write(bo, "Bo's text", { slug: `news-${crypto.randomUUID().slice(0, 8)}` }),
    actions.setDestinations({
      destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
      by: bo,
      at,
    }),
    actions.submit({ by: bo, at }),
  ]);
  return postId;
}

/** What each reactor makes of the post, once it has judged all it wants to. */
async function expectAgreement(postId: string): Promise<void> {
  await reactor.quiet();
  const here = await stateOf(postId);
  await copy(postId, ...Object.values(room.groups));
  const there = await replica.client.read.get(postId, {
    subject: { address: PEOPLE.admin },
  });
  expect(there.state).toMatchObject({ global: here });
  // By this the app knows what its copy holds. The number of operations can be
  // another one, since the copy may have got the post before the groups.
  const { header } = await reactor.readPost(postId);
  expect(there.header.lastModifiedAtUtcIso).toBe(header.lastModifiedAtUtcIso);
  await expect(checkHistory(postId, room.publicationId)).resolves.toEqual({
    ok: true,
  });
}

/** Loads the documents as they are now, one after the other. */
async function copy(...documentIds: string[]): Promise<void> {
  for (const id of documentIds) {
    for (const scope of ["document", "auth", "global"]) {
      const rows: Operation[] = await reactor.operations(id, scope);
      if (rows.length > 0) await replica.load(id, rows);
    }
  }
  await replica.quiet();
}

describe("what somebody did right after they got another role", () => {
  it("stays, and with it the request for changes that was about it", async () => {
    const postId = await submittedPost();
    const slotAt = new Date(Date.now() + 3_600_000).toISOString();
    await room.run("mastheadSchedule", { postId, slotAt });
    await reactor.act(postId, cy.id, [await review(cy)]);
    await wait(100);
    const before = Date.now();
    await wait(100);
    await setRole(rae, "EDITOR");
    // The clock of her device is behind.
    await reactor.act(postId, rae.id, [write(rae, "Rae's text")], {
      from: before,
    });
    await reactor.act(postId, eli.id, [
      await review(eli, {
        verdict: "REQUEST_CHANGES",
        comment: "Don't send this",
      }),
    ]);
    const { status, body } = await stateOf(postId);
    expect({ status, body }).toEqual({
      status: "CHANGES_REQUESTED",
      body: "Rae's text",
    });
    // His clock is fast, and the reactor judges again what is later than a
    // change of members.
    await reactor.act(postId, bo.id, [comment(bo)], {
      from: Date.now() + 90,
    });
    await room.run("mastheadAddMember", {
      id: `0x${"77".repeat(20)}`,
      name: "Gus",
      role: "AUTHOR",
    });
    await reactor.quiet();
    await expect(stateOf(postId)).resolves.toMatchObject({ status, body });
    await expectAgreement(postId);
  });

  it("stays if it was an approval", async () => {
    const postId = await submittedPost();
    const before = Date.now();
    await wait(100);
    await setRole(rae, "EDITOR");
    await reactor.act(postId, rae.id, [await review(rae)], { from: before });
    await expect(stateOf(postId)).resolves.toMatchObject({
      status: "APPROVED",
    });
    await expectAgreement(postId);
  });
});

describe("if the door went by the dates of the post alone", () => {
  it("a request for changes would be gone, and the post still not go out", async () => {
    const around = [
      vi.spyOn(groups, "lastChangeOf").mockResolvedValue(at),
      vi.spyOn(accepted, "afterAccepted").mockResolvedValue(0),
    ];
    try {
      const postId = await submittedPost();
      await reactor.act(postId, cy.id, [await review(cy)]);
      await wait(100);
      const before = Date.now();
      await wait(100);
      await setRole(rae, "EDITOR");
      const early = { from: before };
      await reactor.act(postId, rae.id, [write(rae, "Rae's text")], early);
      const no = { verdict: "REQUEST_CHANGES", comment: "Don't send this" };
      await reactor.act(postId, eli.id, [await review(eli, no)]);
      await expect(stateOf(postId)).resolves.toMatchObject({
        status: "CHANGES_REQUESTED",
      });
      vi.useFakeTimers({ toFake: ["Date"] });
      const from = Date.now() + 90;
      await reactor.act(postId, bo.id, [comment(bo)], { from });
      const gus = { id: `0x${"77".repeat(20)}`, name: "Gus", role: "AUTHOR" };
      await room.run("mastheadAddMember", gus);
      vi.useRealTimers();
      await reactor.quiet();
      // Approved once more, by nobody.
      await expect(stateOf(postId)).resolves.toMatchObject({
        status: "APPROVED",
        body: "Bo's text",
      });
      await expect(checkHistory(postId, room.publicationId)).resolves.toEqual({
        ok: false,
        reason: expect.stringMatching(/no longer counts/) as string,
      });
    } finally {
      vi.useRealTimers();
      for (const spy of around) spy.mockRestore();
    }
  });
});

describe("what somebody did right before they got another role", () => {
  it("stays, though their clock is fast", async () => {
    const postId = await room.post(bo.id);
    await reactor.act(postId, cy.id, [write(cy, "Cy's text")], {
      from: Date.now() + 90,
    });
    const other = await room.post(bo.id);
    await setRole(cy, "AUTHOR");
    // Nobody has to wait for the date of that change.
    await reactor.send(other, bo.id, [comment(bo)], { from: Date.now() });
    await reactor.quiet();
    await expect(stateOf(postId)).resolves.toMatchObject({ body: "Cy's text" });
    await expectAgreement(postId);
  });

  it("stays, too, if they have to leave", async () => {
    const postId = await room.post(bo.id);
    await reactor.act(postId, cy.id, [write(cy, "Cy's text")], {
      from: Date.now() + 90,
    });
    await room.run("mastheadRemoveMember", cy);
    await reactor.quiet();
    await expect(stateOf(postId)).resolves.toMatchObject({ body: "Cy's text" });
    await expectAgreement(postId);
  });
});

describe("a copy that has got a post before its groups", () => {
  it("has the date of a change that it doesn't hold yet, but not its operation", async () => {
    const postId = await room.post(bo.id);
    await setRole(rae, "EDITOR");
    const { changedAt } = await reactor.act(postId, rae.id, [
      write(rae, "Rae's text"),
    ]);
    const own = (await reactor.operations(postId)).at(-1)?.action.id;
    const subject = { address: PEOPLE.admin };
    /** What the app of whoever has written it can tell. */
    const look = async () => {
      const { header, state } = await replica.client.read.get(postId, {
        subject,
      });
      const rows = await replica.operations(postId);
      return {
        body: (state as { global?: { body: string } }).global?.body,
        hasDate: header.lastModifiedAtUtcIso >= changedAt,
        hasOwn: rows.some(
          ({ action, error, deniedReason }) =>
            action.id === own && !error && !deniedReason,
        ),
      };
    };
    // Rae isn't in it yet.
    const { admins, editors, authors } = room.groups;
    await copy(postId, admins, authors);
    await expect(look()).resolves.toEqual({
      body: "",
      hasDate: true,
      hasOwn: false,
    });
    await copy(editors);
    await expect(look()).resolves.toEqual({
      body: "Rae's text",
      hasDate: true,
      hasOwn: true,
    });
  });
});

describe("whoever gets another role at this moment", () => {
  it("is never told that they aren't a member", async () => {
    const postId = await submittedPost();
    let isOver = false;
    const changing = (async () => {
      for (const role of ["EDITOR", "ADMIN", "AUTHOR"]) {
        await setRole(rae, role);
      }
      isOver = true;
    })();
    const ask = async (name: string, args: Record<string, unknown>) => {
      const wrong: unknown[] = [];
      let count = 0;
      while (!isOver) {
        await reactor.run(name, args, rae.id).then(
          (answer) => {
            const { member } = Object(answer) as { member?: unknown };
            if (member === null) wrong.push(answer);
          },
          (error: unknown) => wrong.push(error),
        );
        count++;
      }
      expect(count).toBeGreaterThan(1);
      return wrong;
    };
    const send = async () => {
      const wrong: unknown[] = [];
      while (!isOver) {
        await reactor
          .act(postId, rae.id, [comment(rae)])
          .catch((error: unknown) => wrong.push(error));
      }
      return wrong;
    };
    const { driveId } = room;
    const all = await Promise.all([
      ask("mastheadMe", { driveId }),
      ask("mastheadApproved", { postId }),
      send(),
      changing,
    ]);
    expect(all.flat()).toEqual([undefined]);
  });

  it("is told so if they really aren't one any more", async () => {
    const postId = await submittedPost();
    await room.run("mastheadRemoveMember", rae);
    const { driveId } = room;
    await expect(
      reactor.run("mastheadMe", { driveId }, rae.id),
    ).resolves.toMatchObject({ member: null });
    await expect(
      reactor.run("mastheadApproved", { postId }, rae.id),
    ).rejects.toMatchObject(refusal("POST_NOT_FOUND", /ask an admin/));
  });
});
