/**
 * People change posts, roles, settings and slots at the same time, and others
 * only watch. Whatever happens:
 *
 * - whoever asks only for what has changed ends with the same as somebody who
 *   asks for everything, and with what the documents say;
 * - no revision ever goes back, and everybody's own change is in the very next
 *   answer;
 * - no answer holds half of what changes together, and nobody who is a member
 *   all the time is ever told that they are none.
 *
 * `MASTHEAD_ROUNDS` makes the run longer, and `MASTHEAD_SEED` another one.
 */
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import {
  withAnswer,
  type PageCopy,
  type RoomAnswer,
} from "../../../lib/page-copy.js";
import { clockOf, plannedIn, seenIn } from "../../../lib/planned.js";
import { rulesOf } from "../../../lib/publication.js";
import { replanned } from "../../../lib/replan.js";
import { slotTimes } from "../../../lib/slots.js";
import { findPublication } from "../permissions/find.js";
import { postTables } from "../post-tables.js";
import { PEOPLE, testDatabase } from "../testing.js";
import { createTestReactor, type Step } from "../testing-reactor.js";
import { forgetRooms } from "./rooms.js";

const ROUNDS = Number(process.env.MASTHEAD_ROUNDS ?? 8);
const SEED = Number(process.env.MASTHEAD_SEED ?? 11);

const { actions } = Post;
const at = "2026-01-01T00:00:00.000Z";
const DAY = 86_400_000;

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
  return { upTo, pick: <T>(list: readonly T[]): T => list[upTo(list.length)] };
}

const WORDS = ["harbour", "gull", "tide", "rope", "lamp", "ferry", "net"];

it(
  `gives watchers the same as those who ask for everything, for ${ROUNDS} rounds from ${SEED}`,
  async () => {
    const silent = [
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
    ];
    const reactor = await createTestReactor({ relationalDb: testDatabase });
    try {
      const { upTo, pick } = randomFrom(SEED);
      const room = await reactor.newsroom();
      const { driveId } = room;
      const extra = `0x${"c7".repeat(20)}`;
      /** Members all the time, whose roles change. */
      const people = [PEOPLE.editor, PEOPLE.author, PEOPLE.reader];
      const counts = { done: 0, refused: 0, asked: 0, sent: 0 };

      const ask = async (who: string, args: object = {}) => {
        counts.asked++;
        // Here, a database answers without letting any timer go off.
        await new Promise((go) => setTimeout(go, 1));
        return reactor.run<RoomAnswer>(
          "mastheadRoom",
          { driveId, ...args },
          who,
        );
      };

      // ── those who watch ─────────────────────────────────────────────────

      const copies = new Map<string, PageCopy>();
      /** The times that two posts have traded, which no answer may see half. */
      let traded: [string, string] | undefined;
      /** Two posts in a weekly slot, which move along with it. */
      let inSlot: string[] | undefined;

      /** One question at a time, as a page does it. */
      async function look(who: string): Promise<PageCopy> {
        const before = copies.get(who) ?? null;
        const answer = await ask(who, before ? { since: before.mark } : {});
        counts.sent += answer.posts.length;
        const copy = withAnswer(before, answer);
        for (const [id, post] of copy.posts) {
          const had = before?.posts.get(id);
          if (had) expect(post.revision).toBeGreaterThanOrEqual(had.revision);
        }
        if (before) {
          expect(copy.publication.revision).toBeGreaterThanOrEqual(
            before.publication.revision,
          );
        }
        // Members and roles are from the same moment as the rules.
        expect(copy.publication.rules).toEqual(rulesOf(copy.publication.state));
        if (traded) {
          const times = traded.map(
            (id) => copy.posts.get(id)?.state.schedule?.slotAt,
          );
          expect(new Set(times).size).toBe(2);
        }
        if (inSlot) {
          const { slots, timezone } = copy.publication.state;
          for (const id of inSlot) {
            const { slotAt, slotId } = copy.posts.get(id)!.state.schedule!;
            const from = new Date(slotAt);
            const falls = slotTimes(
              ...([slots, timezone ?? "UTC", from] as const),
              new Date(from.getTime() + 1),
            );
            // Its slot has never moved without it.
            expect(falls.map((time) => time.slotId)).toContain(slotId);
          }
        }
        copies.set(who, copy);
        return copy;
      }

      let isOver = false;
      const watch = async (who: string) => {
        while (!isOver) {
          await look(who);
          await new Promise((go) => setTimeout(go, 5 + upTo(40)));
        }
      };

      // ── those who change something ──────────────────────────────────────

      const posts: string[] = [];
      async function create() {
        const origin = crypto.randomUUID();
        const { postId } = await reactor.run<{ postId: string }>(
          "mastheadCreatePost",
          {
            ...{ driveId, origin, title: pick(WORDS), brief: pick(WORDS) },
            status: "DRAFT",
            destinations: [
              { channelId: "blog", role: "MAIN", delayMinutes: 0 },
            ],
          },
          pick(people),
        );
        posts.push(postId);
        return postId;
      }

      async function stepBy(id: string): Promise<Step> {
        const by = { id };
        const publication = await findPublication(driveId);
        const { reviewers, ...rest } = rulesOf(publication!.state.global);
        const rules = { ...rest, reviewers: [...reviewers] };
        const words = Array.from({ length: 1 + upTo(4) }, () => pick(WORDS));
        const [choice, place] = [upTo(10), upTo(3)];
        const slug = `news-${crypto.randomUUID().slice(0, 8)}`;
        return (post) => {
          const text = post.body.split(" ").filter(Boolean);
          text.splice(place, choice % 3, ...words);
          const review = (verdict: "APPROVE" | "REQUEST_CHANGES") =>
            actions.review({
              ...{ id: crypto.randomUUID(), verdict, rules, by, at },
              comment: verdict === "APPROVE" ? null : "No",
              contentHash: fingerprint(post),
            });
          const write = actions.editContent({
            ...{ title: post.title, slug, body: text.join(" "), by, at },
          });
          if (choice === 0) {
            return actions.addComment({
              ...{ id: crypto.randomUUID(), text: "Hm", by, at },
            });
          }
          if (choice === 1) {
            return actions.editBrief({ brief: words.join(" "), by, at });
          }
          if (post.status === "IN_REVIEW") {
            return review(choice < 8 ? "APPROVE" : "REQUEST_CHANGES");
          }
          if (post.status === "ARCHIVED") return actions.restore({ by, at });
          if (choice === 2) return actions.archive({ by, at });
          return choice < 7 || !post.slug ? write : actions.submit({ by, at });
        };
      }

      /** Does it, and looks at once whether the page has it. */
      async function change() {
        const who = pick(people);
        const postId = pick(posts);
        const steps = [await stepBy(who)];
        try {
          const { revision } = await reactor.act(postId, who, steps);
          counts.done++;
          const answer = await ask(who);
          const mine = answer.posts.find(({ id }) => id === postId);
          expect(mine?.revision).toBeGreaterThanOrEqual(revision);
        } catch (error) {
          if (!(error as { extensions?: object }).extensions) throw error;
          counts.refused++;
        }
      }

      async function changeRole() {
        const id = pick(people);
        const role = pick(["AUTHOR", "EDITOR", "ADMIN"]);
        await room.run("mastheadSetMemberRole", { id, role });
        expect((await ask(id)).me.role).toBe(role);
      }
      let isIn = false;
      // One after the other, or nobody could tell who is in.
      let going: Promise<void> = Promise.resolve();
      const comeAndGo = () => (going = going.then(comeOrGo));
      async function comeOrGo() {
        isIn = !isIn;
        await (isIn
          ? room.run("mastheadAddMember", {
              ...{ id: extra, name: "Cy", role: "AUTHOR" },
            })
          : room.run("mastheadRemoveMember", { id: extra }));
        const answer = ask(extra).then(
          () => true,
          () => false,
        );
        expect(await answer).toBe(isIn);
      }
      const settings = async () => {
        const tagline = `${pick(WORDS)} ${upTo(1000)}`;
        await room.run("mastheadUpdateSettings", { tagline });
        const { publication } = await ask(PEOPLE.admin);
        expect(publication!.state.tagline).toBe(tagline);
      };
      const slots = async () => {
        const time = `0${upTo(10)}:${10 + upTo(50)}`;
        const slot = { weekday: 1 + upTo(7), time };
        const id = await room.run("mastheadSaveSlot", slot);
        if (upTo(2) === 0) await room.run("mastheadRemoveSlot", { id });
      };
      const rules = () =>
        room.run("mastheadSetReviewRules", {
          ...{ requiredApprovals: 1, allowSelfApproval: upTo(2) === 0 },
        });
      async function trade() {
        const [postA, postB] = traded!;
        await room.run("mastheadSwapSlots", { postA, postB });
      }

      /** Moves the slot of the two, as an admin who has just looked does it. */
      async function move() {
        const { posts: all, publication } = await ask(PEOPLE.admin);
        const { state } = publication!;
        const time = `${10 + upTo(10)}:${10 + upTo(50)}`;
        const slot = { id: moving, weekday: 1 + upTo(7), time };
        const slots = state.slots.map((one) =>
          one.id === moving ? { ...one, ...slot } : one,
        );
        const now = Date.now();
        const { posts: plan, taken } = plannedIn(all, rulesOf(state), now);
        const after = clockOf({ ...state, slots });
        const fates = replanned(plan, clockOf(state), after, now, taken);
        const seen = seenIn(fates).map(({ postId, at, to }) => ({
          ...{ postId, at: at.toISOString(), to: to?.toISOString() },
        }));
        // Two at once, and the second has seen what isn't so any more.
        await room
          .run("mastheadReplan", { slot, seen })
          .catch((error: { extensions?: { code?: string } }) => {
            expect(error.extensions?.code).toBe("REFUSED");
            counts.refused++;
          });
      }

      // ── what has to be so in the end ────────────────────────────────────

      /** Without what only the order in which it came can change. */
      const sorted = (all: Iterable<RoomAnswer["posts"][number]>) =>
        [...all].toSorted((one, other) => one.id.localeCompare(other.id));

      async function check() {
        for (const who of people) {
          const copy = await look(who);
          const all = await ask(who);
          expect(sorted(copy.posts.values())).toEqual(sorted(all.posts));
          expect(copy.publication).toEqual(all.publication);
          expect(copy.me).toEqual(all.me);
          expect(copy.around).toEqual(all.around);
        }
        const all = await ask(PEOPLE.admin);
        expect(all.posts).toHaveLength(posts.length);
        for (const post of all.posts) {
          const { header, state } = await reactor.readPost(post.id);
          expect(post.revision).toBe(header.revision.global);
          expect(post.state).toEqual(state.global);
          expect(post.approved).toEqual(
            await reactor.run(
              "mastheadApproved",
              { postId: post.id },
              PEOPLE.admin,
            ),
          );
        }
        // Whose words they are, read from the very beginning.
        const db = await postTables({ relationalDb: testDatabase });
        const { publicationId } = room;
        for (const table of ["room", "room_filled"] as const) {
          await db
            .deleteFrom(table)
            .where("publication_id", "=", publicationId)
            .execute();
        }
        forgetRooms();
        const again = await ask(PEOPLE.admin);
        expect(sorted(again.posts)).toEqual(sorted(all.posts));
      }

      for (let count = 0; count < 4; count++) await create();
      const pair: [string, string] = [await create(), await create()];
      for (const [index, postId] of pair.entries()) {
        const slotAt = new Date(Date.now() + (index + 1) * DAY).toISOString();
        await room.run("mastheadSchedule", { postId, slotAt });
      }
      traded = pair;
      const moving = (await room.run("mastheadSaveSlot", {
        ...{ weekday: 1, time: "12:00" },
      })) as string;
      const two = [await create(), await create()];
      const first = slotTimes(
        [{ id: moving, weekday: 1, time: "12:00" }],
        "Europe/Berlin",
        new Date(Date.now() + 20 * DAY),
        new Date(Date.now() + 60 * DAY),
      );
      for (const [index, postId] of two.entries()) {
        const slotAt = first[index].at.toISOString();
        const slot = { slotAt, slotId: moving };
        await room.run("mastheadSchedule", { postId, ...slot });
      }
      inSlot = two;
      // Nobody else changes these four, or they could lose their times.
      posts.splice(4, 4);
      const planned = [...pair, ...two];

      for (let round = 1; round <= ROUNDS; round++) {
        isOver = false;
        const watching = Promise.all(people.map(watch));
        const running = Array.from({ length: 6 }, async () => {
          for (let count = 0; count < 3; count++) {
            await pick([
              ...[change, change, change, change, change],
              ...[changeRole, comeAndGo, settings, slots, rules, trade, move],
              async () => void (await create()),
            ])();
          }
        });
        await Promise.all(running).finally(() => (isOver = true));
        await watching;
        posts.push(...planned);
        await check();
        posts.splice(posts.length - 4, 4);
      }
      if (process.env.MASTHEAD_ROUNDS) {
        process.stdout.write(`${JSON.stringify(counts)}\n`);
      }
      // Otherwise the run would say nothing.
      expect(counts.done).toBeGreaterThan(ROUNDS * 3);
      expect(counts.asked).toBeGreaterThan(ROUNDS * 10);
    } finally {
      for (const spy of silent) spy.mockRestore();
      await reactor.stop();
    }
  },
  60_000 + ROUNDS * 20_000,
);
