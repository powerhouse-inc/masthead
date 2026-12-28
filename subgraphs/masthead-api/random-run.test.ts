/**
 * Many people at once, honest and not, whose roles change all the time and
 * whose clocks are off, as the Switchboard's is now and then. Whatever happens:
 *
 * - what the door has let in counts for good, and what it refused is nowhere;
 * - another reactor that gets the same operations in another order agrees.
 *
 * `MASTHEAD_ROUNDS` makes the run longer, and `MASTHEAD_SEED` another one.
 */
import type { Action, Operation } from "document-model";
import { fingerprint } from "../../document-models/post/fingerprint.js";
import { Post } from "../../document-models/post/index.js";
import { rulesOf } from "../../lib/publication.js";
import { checkHistory } from "./permissions/audit.js";
import { findPublication } from "./permissions/find.js";
import { PEOPLE } from "./testing.js";
import {
  createTestReactor,
  signed,
  type Newsroom,
  type Step,
} from "./testing-reactor.js";

const ROUNDS = Number(process.env.MASTHEAD_ROUNDS ?? 14);
const SEED = Number(process.env.MASTHEAD_SEED ?? 26);
/**
 * How many calls get in depends on the moment as well. It goes on until enough
 * have, or the run would say nothing.
 */
const MOST_ROUNDS = 2 * ROUNDS;

const { actions } = Post;
const at = "2026-01-01T00:00:00.000Z";

/** Always the same numbers for the same seed. */
function randomFrom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  const upTo = (most: number) => Math.floor(next() * most);
  const pick = <T>(list: readonly T[]): T => list[upTo(list.length)];
  const shuffled = <T>(list: readonly T[]): T[] =>
    list
      .map((one) => [next(), one] as const)
      .sort(([a], [b]) => a - b)
      .map(([, one]) => one);
  return { next, upTo, pick, shuffled };
}

interface Call {
  postId: string;
  ids: string[];
  isIn: boolean;
  /** For when it fails. */
  what: string;
}

it(
  `lets in for good what it lets in, for ${ROUNDS} rounds from ${SEED}`,
  async () => {
    const silent = [
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
    ];
    // The clock runs, and can be put forward and back.
    vi.useFakeTimers({
      toFake: ["Date"],
      now: Date.now(),
      shouldAdvanceTime: true,
      advanceTimeDelta: 2,
    });
    const reactor = await createTestReactor();
    try {
      const { upTo, pick, shuffled } = randomFrom(SEED);
      const room: Newsroom = await reactor.newsroom();
      const people = [
        PEOPLE.editor,
        PEOPLE.author,
        PEOPLE.reader,
        `0x${"c7".repeat(20)}`,
        `0x${"d1".repeat(20)}`,
      ];
      const members = new Set(people.slice(0, 3));
      // So many that some are quiet for a while.
      const posts: string[] = [];
      for (const author of [...people.slice(0, 3), ...people.slice(0, 3)]) {
        posts.push(await room.post(author));
      }
      const calls: Call[] = [];
      const sent: { postId: string; list: Action[] }[] = [];

      const rulesNow = async () => {
        const publication = await findPublication(room.driveId);
        if (!publication) throw new Error("There is no publication");
        const rules = rulesOf(publication.state.global);
        return { ...rules, reviewers: [...rules.reviewers] };
      };
      async function stepBy(id: string): Promise<Step> {
        const by = { id };
        const rules = await rulesNow();
        const review =
          (verdict: "APPROVE" | "REQUEST_CHANGES"): Step =>
          (post) =>
            actions.review({
              id: crypto.randomUUID(),
              verdict,
              comment: verdict === "APPROVE" ? null : "No",
              contentHash: fingerprint(post),
              rules,
              by,
              at,
            });
        const comment: Step = actions.addComment({
          id: crypto.randomUUID(),
          text: "Hm",
          by,
          at,
        });
        const edit = actions.editContent({
          title: "News",
          body: `Text ${upTo(1000)}`,
          slug: `news-${crypto.randomUUID().slice(0, 8)}`,
          by,
          at,
        });
        const goTo = actions.setDestinations({
          destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
          by,
          at,
        });
        const submit = actions.submit({ by, at });
        const isUsual = upTo(5) > 0;
        const [any, small] = [upTo(100), upTo(12)];
        // Mostly what one can do with a post as it is.
        return (post) => {
          const usual: Record<string, Step[]> = {
            DRAFT: post.destinations.length === 0 ? [goTo] : [edit, submit],
            CHANGES_REQUESTED: [edit, submit, submit],
            IN_REVIEW: [
              review("APPROVE"),
              review("APPROVE"),
              review("REQUEST_CHANGES"),
              edit,
            ],
            APPROVED: [edit, comment, review("REQUEST_CHANGES")],
            ARCHIVED: [actions.restore({ by, at })],
          };
          const all = [...Object.values(usual).flat(), comment];
          const some = usual[post.status] ?? all;
          const chosen =
            small === 0
              ? actions.archive({ by, at })
              : small < 3
                ? comment
                : isUsual
                  ? some[any % some.length]
                  : all[any % all.length];
          return typeof chosen === "function" ? chosen(post) : chosen;
        };
      }

      /** Sends it as `caller`, and keeps in mind what the door says. */
      async function send(caller: string, postId: string, list: Action[]) {
        sent.push({ postId, list });
        const ids = list.map(({ id }) => id);
        const what = list.map(({ type }) => type).join();
        const args = { postId, actions: list };
        try {
          await reactor.run("mastheadSend", args, caller);
          calls.push({ postId, ids, isIn: true, what });
          return undefined;
        } catch (error) {
          const { code, time, after } = (
            error as { extensions: Record<string, string> }
          ).extensions;
          calls.push({ postId, ids, isIn: false, what: `${what} ${code}` });
          expect(code).not.toBe("INTERNAL_SERVER_ERROR");
          return code === "CLOCK"
            ? Math.max(Date.parse(time), Date.parse(after) + 1)
            : undefined;
        }
      }

      async function make(id: string, postId: string, from: number) {
        const { signer } = await reactor.person(id);
        const steps = [await stepBy(id)];
        if (upTo(4) === 0) steps.push(await stepBy(id));
        return signed(signer, postId, await reactor.made(postId, steps, from));
      }

      /** Dates and signs once more if the clock was wrong, as the app does. */
      async function honest(
        id = pick(people),
        off = pick([-59_000, -30_000, -3000, -200, 0, 0, 40, 90]),
      ) {
        const postId = pick(posts);
        let from: number | undefined = Date.now() + off;
        for (let tries = 0; from !== undefined && tries < 5; tries++) {
          from = await send(id, postId, await make(id, postId, from));
          // The server's clock was put back, and has to catch up first.
          const early = (from ?? 0) - Date.now();
          if (early > 0) await new Promise((go) => setTimeout(go, early));
        }
      }

      async function dishonest() {
        const [id, postId] = [pick(people), pick(posts)];
        const old = sent.length > 0 ? pick(sent) : undefined;
        if (old && upTo(2) === 0) {
          // Again, as somebody else, or to another post.
          await send(id, upTo(2) === 0 ? old.postId : postId, old.list);
          return;
        }
        const from =
          Date.now() + pick([-90_000, -20_000, -50, 99, 500, 60_000]);
        await send(id, postId, await make(id, postId, from));
      }

      async function changeRole(id = pick(people)) {
        const role = pick(["AUTHOR", "EDITOR", "EDITOR", "ADMIN"]);
        if (!members.has(id)) {
          members.add(id);
          await room.run("mastheadAddMember", { id, name: "New", role });
        } else if (upTo(4) === 0) {
          members.delete(id);
          await room.run("mastheadRemoveMember", { id });
        } else await room.run("mastheadSetMemberRole", { id, role });
      }

      /** Somebody whose clock is behind uses their new role at once. */
      async function begin() {
        const id = pick(people);
        await changeRole(id);
        const off = -20 - upTo(400);
        await Promise.all([honest(id, off), honest(id, off), honest(id, off)]);
      }

      /** Somebody whose clock is fast loses the role that they have just used. */
      async function end() {
        const id = pick(people);
        const off = 99 - upTo(60);
        await Promise.all([honest(id, off), honest(id, off), honest(id, off)]);
        await changeRole(id);
      }

      const standing = (rows: Operation[]) => {
        const last = new Map(rows.map((row) => [row.action.id, row]));
        return new Set(
          [...last.values()]
            .filter(({ error, deniedReason }) => !error && !deniedReason)
            .map(({ action }) => action.id),
        );
      };

      /** Loads what there is in any order, and returns what it makes of it. */
      async function elsewhere(): Promise<unknown[]> {
        const replica = await reactor.replica();
        const documents = [...Object.values(room.groups), ...posts];
        const chunks: [string, Operation[]][] = [];
        for (const id of shuffled(documents)) {
          // Nothing can be done with a document before there is one.
          await replica.load(id, await reactor.operations(id, "document"));
          // The reactor takes a policy in its own order only.
          chunks.push([id, await reactor.operations(id, "auth")]);
          const rows = await reactor.operations(id);
          while (rows.length > 0) {
            chunks.push([id, rows.splice(0, 1 + upTo(5))]);
          }
        }
        for (const [id, rows] of shuffled(chunks)) await replica.load(id, rows);
        await replica.quiet();
        const subject = { address: PEOPLE.admin };
        const states = await Promise.all(
          posts.map((id) => replica.client.read.get(id, { subject })),
        );
        await replica.stop();
        return states.map(({ state }) => (state as { global?: object }).global);
      }

      async function check() {
        await reactor.quiet();
        for (const postId of posts) {
          const counts = standing(await reactor.operations(postId));
          const all = calls.filter((call) => call.postId === postId);
          const isIn = new Set(
            all.filter((call) => call.isIn).flatMap(({ ids }) => ids),
          );
          for (const { ids, what } of all) {
            for (const id of ids) {
              expect([what, counts.has(id)]).toEqual([what, isIn.has(id)]);
            }
          }
          expect(counts.size).toBe(isIn.size);
          await expect(
            checkHistory(postId, room.publicationId),
          ).resolves.toEqual({ ok: true });
        }
        const here = await Promise.all(posts.map((id) => reactor.readPost(id)));
        expect(await elsewhere()).toEqual(
          here.map(({ state }) => state.global),
        );
      }

      const countIn = () => calls.filter(({ isIn }) => isIn).length;
      for (
        let round = 1;
        round <= ROUNDS || (countIn() <= ROUNDS && round <= MOST_ROUNDS);
        round++
      ) {
        const calling = Array.from({ length: 4 }, () =>
          pick([
            () => honest(),
            () => honest(),
            dishonest,
            () => changeRole(),
            begin,
            end,
          ])(),
        );
        await Promise.all(calling);
        if (upTo(3) === 0) vi.setSystemTime(Date.now() + upTo(55_000));
        // Nor does it always go forward.
        else if (upTo(2) === 0) {
          vi.setSystemTime(Date.now() - 300 - upTo(700));
          await changeRole();
        }
        if (round % 7 === 0 || round >= ROUNDS) await check();
      }
      if (process.env.MASTHEAD_ROUNDS) {
        const tally = Object.groupBy(calls, ({ isIn, what }) =>
          isIn ? "in" : (what.split(" ").pop() ?? ""),
        );
        const counts = Object.entries(tally).map(
          ([code, list]) => `${code} ${list?.length}`,
        );
        process.stdout.write(`${counts.join(", ")}\n`);
      }
      expect(countIn()).toBeGreaterThan(ROUNDS);
    } finally {
      vi.useRealTimers();
      for (const spy of silent) spy.mockRestore();
      await reactor.stop();
    }
  },
  60_000 + MOST_ROUNDS * 10_000,
);
