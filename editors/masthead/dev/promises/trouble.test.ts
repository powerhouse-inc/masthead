/**
 * Trouble on purpose, between pages and the real API: answers that get lost, come
 * late, twice or in another order, a Switchboard that starts anew, clocks that
 * are wrong. Whatever happens, what a page says is what the documents say.
 *
 * `MASTHEAD_ROUNDS` makes the random run longer, `MASTHEAD_SEED` another one.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { forgetRooms } from "../../../../subgraphs/masthead-api/room/rooms.js";
import { PEOPLE } from "../../../../subgraphs/masthead-api/testing.js";
import {
  createTestReactor,
  type TestReactor,
} from "../../../../subgraphs/masthead-api/testing-reactor.js";
import type { Fetch } from "../../lib/live/api.js";
import { isReviewSince, seenIn } from "../../lib/revision.js";
import { deskOf, openPage, switchboardOn, type ApiPage } from "./on-api.js";
import { refusal, value } from "./world.js";

// Each has a reactor to wait for, also on a busy computer.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const ROUNDS = Number(process.env.MASTHEAD_ROUNDS ?? 12);
const SEED = Number(process.env.MASTHEAD_SEED ?? 7);

type What = "well" | "lost" | "never" | "twice" | "late" | "no";
const sleep = (ms: number) => new Promise((go) => setTimeout(go, ms));
const cut = () => new TypeError("Failed to fetch");
const BLOG = { channelId: "blog", role: "MAIN", delayMinutes: 0 } as const;

/** A way to the Switchboard on which things go wrong. */
function badWay(answer: Fetch) {
  const way = {
    /** What happens to a request, by its text. */
    what: (_body: string): What => "well",
    /** While a Switchboard starts, it says this to everybody. */
    isStarting: false,
    isDown: false,
    /** The next one is done and unheard, and the one after it gets this no. */
    lostThenNo(field: string, code: string) {
      way.what = (body) => {
        if (!body.includes(field)) return "well";
        way.what = (next) => {
          if (!next.includes(field)) return "well";
          way.what = () => "well";
          way.no = code;
          return "no";
        };
        return "lost";
      };
    },
    no: "",
    /** Has the next request with this in it go wrong, once. */
    next(field: string, what: What) {
      way.what = (body) => {
        if (!body.includes(field)) return "well";
        way.what = () => "well";
        return what;
      };
    },
  };
  const go: Fetch = async (url, init) => {
    if (way.isDown) throw cut();
    if (way.isStarting) {
      const extensions = { code: "NOT_READY" };
      const errors = [{ message: "Masthead is starting.", extensions }];
      return new Response(JSON.stringify({ errors }));
    }
    const body = typeof init.body === "string" ? init.body : "";
    switch (way.what(body)) {
      case "never":
        throw cut();
      case "no": {
        const extensions = { code: way.no };
        const errors = [{ message: "No.", extensions }];
        return new Response(JSON.stringify({ errors }));
      }
      case "lost":
        await answer(url, init);
        throw cut();
      case "twice":
        // The second answer arrives.
        await answer(url, init);
        return answer(url, init);
      case "late": {
        const response = await answer(url, init);
        await sleep(400);
        return response;
      }
      default:
        return answer(url, init);
    }
  };
  return { way, go };
}

describe("trouble on the way", () => {
  let reactor: TestReactor;
  const pages: ApiPage[] = [];
  beforeAll(async () => {
    reactor = await createTestReactor();
  });
  afterAll(async () => {
    for (const page of pages) page.close();
    await reactor.stop();
  });

  /** A publication with an admin and an author, each on a way of their own. */
  async function open(clocks: { ada?: number; bo?: number } = {}) {
    const { driveId } = await reactor.create(PEOPLE.admin);
    const bo = { driveId, id: PEOPLE.author, name: "Bo", role: "AUTHOR" };
    await reactor.run("mastheadAddMember", bo, PEOPLE.admin);
    const { answer, put } = switchboardOn(reactor);
    const page = async (address: string, off = 0) => {
      const { way, go } = badWay(answer);
      const clock = { off };
      const opened = await openPage({
        switchboard: { answer: go, put },
        ...{ driveId, desk: await deskOf(reactor, address) },
        now: () => Date.now() + clock.off,
      });
      pages.push(opened);
      return { ...opened, way, clock };
    };
    return {
      ada: await page(PEOPLE.admin, clocks.ada),
      bo: await page(PEOPLE.author, clocks.bo),
    };
  }
  type Page = Awaited<ReturnType<typeof open>>["bo"];
  async function written({ actions }: Page, title = "Gulls") {
    const slug = title.toLowerCase().replaceAll(/[^a-z]+/g, "-");
    const { postId, madeOn } = await value(
      actions.createPost({ title, status: "DRAFT", destinations: [BLOG] }),
    );
    const text = { slug, body: "The gulls are back." };
    await value(actions.editPost(postId, text, madeOn));
    return postId;
  }
  const stateOf = async (postId: string) =>
    (await reactor.readPost(postId)).state.global;

  describe.each(["lost", "never", "twice", "late"] as const)(
    "that is: %s",
    (what) => {
      it("has everything done once, and told as done", async () => {
        const { ada, bo } = await open();
        const send = (page: Page) => page.way.next("mastheadSend", what);

        bo.way.next("mastheadCreatePost", what);
        const postId = await written(bo);
        expect(bo.ready().posts).toHaveLength(1);

        const { contentRevision: on } = bo.post(postId).state;
        send(bo);
        const next = await value(
          bo.actions.editPost(postId, { body: "Mine." }, on),
        );
        expect(next).toBe(on + 1);
        send(bo);
        await value(bo.actions.comment(postId, "Once."));
        send(bo);
        await value(bo.actions.submit(postId, seenIn(bo.post(postId).state)));
        await ada.catchUp();
        send(ada);
        expect(await value(ada.actions.approve(ada.post(postId)))).toBe(
          "approved",
        );
        expect(await stateOf(postId)).toMatchObject({
          ...{ status: "APPROVED", body: "Mine.", contentRevision: next },
          comments: [{ text: "Once." }],
          reviews: [{ verdict: "APPROVE" }],
        });

        ada.way.next("mastheadSaveSlot", what);
        const slot = { weekday: 2, time: "10:00" };
        const slots = () => ada.ready().publication.state.slots;
        const saved = await ada.actions.saveSlot(slot);
        if (what === "never") {
          // Sent again, it could be there twice, so the page says that nobody
          // knows. It is for the person to look, and to try again.
          expect(saved).toMatchObject({ error: { code: "FAILED" } });
          expect(slots()).toHaveLength(0);
        } else {
          expect(slots().map(({ id }) => id)).toContain(await value(saved));
          // What a network doubles by itself, the page can't help.
          if (what !== "twice") expect(slots()).toHaveLength(1);
        }

        ada.way.next("mastheadAddMember", what);
        const kim = { address: `0x${"ab".repeat(20)}`, name: "Kim" };
        const added = await ada.actions.addMember({ ...kim, role: "EDITOR" });
        if (what !== "twice") expect(added.ok).toBe(true);
        await ada.catchUp();
        expect(ada.ready().publication.state.members).toHaveLength(3);
      });
    },
  );

  it.each(["NOT_A_MEMBER", "POST_NOT_FOUND"])(
    "says yes to what was done, though the second try heard %s",
    async (code) => {
      const { ada, bo } = await open();
      const postId = await written(bo);
      const next = (page: Page) => page.way.lostThenNo("mastheadSend", code);
      const seen = () => seenIn(bo.post(postId).state);
      next(bo);
      await value(bo.actions.editPost(postId, { body: "Mine." }, seen()));
      next(bo);
      await value(bo.actions.comment(postId, "Once."));
      next(bo);
      await value(bo.actions.submit(postId, seen()));
      await ada.catchUp();
      next(ada);
      expect(await value(ada.actions.approve(ada.post(postId)))).toBe(
        "approved",
      );
      expect(await stateOf(postId)).toMatchObject({
        ...{ status: "APPROVED", body: "Mine." },
        comments: [{ text: "Once." }],
        reviews: [{ verdict: "APPROVE" }],
      });
    },
  );

  it("trades two times once, though the first answer was lost", async () => {
    const { ada } = await open();
    const [one, two] = [await written(ada, "One"), await written(ada, "Two")];
    const at = new Date(Date.now() + 86_400_000);
    const otherAt = new Date(at.getTime() + 3_600_000);
    await value(ada.actions.schedule(one, { at }));
    await value(ada.actions.schedule(two, { at: otherAt }));
    ada.way.next("mastheadSwapSlots", "lost");
    await value(ada.actions.swapSlots(one, two, { at, otherAt }));
    expect((await stateOf(one)).schedule?.slotAt).toBe(otherAt.toISOString());
    expect((await stateOf(two)).schedule?.slotAt).toBe(at.toISOString());
  });

  it("lets nobody approve words that came while the answer was lost", async () => {
    const { ada, bo } = await open();
    const postId = await written(bo);
    await value(bo.actions.submit(postId, seenIn(bo.post(postId).state)));
    await ada.catchUp();
    const read = ada.post(postId);
    ada.way.next("mastheadSend", "never");
    const approving = ada.actions.approve(read);
    const on = seenIn(bo.post(postId).state);
    await value(bo.actions.editPost(postId, { body: "Something else." }, on));
    expect((await refusal(approving)).code).toMatch(/CONFLICT|REFUSED/);
    const { status, reviews } = await stateOf(postId);
    expect([status, reviews.length]).toEqual(["IN_REVIEW", 0]);
  });

  it.each([240_000, -240_000])(
    "does everything with a clock that is off by %d ms, also once it is set",
    async (off) => {
      const { ada, bo } = await open({ bo: off, ada: -off });
      const postId = await written(bo);
      await value(bo.actions.submit(postId, seenIn(bo.post(postId).state)));
      await ada.catchUp();
      await value(ada.actions.approve(ada.post(postId)));
      // Somebody sets it right, in the middle of work.
      bo.clock.off = 0;
      ada.clock.off = off;
      await value(bo.actions.comment(postId, "On time."));
      await value(ada.actions.comment(postId, "Me too."));
      const { comments, reviews } = await stateOf(postId);
      for (const { at } of [...comments, ...reviews]) {
        expect(Math.abs(Date.parse(at) - Date.now())).toBeLessThan(20_000);
      }
      // What the page shows as now is the server's time.
      await bo.catchUp();
      const seen = Date.now() + bo.clock.off + bo.ready().offset;
      expect(Math.abs(seen - Date.now())).toBeLessThan(1500);
    },
  );

  it("goes on after a Switchboard has started anew, in the middle of an action", async () => {
    const { bo } = await open();
    const postId = await written(bo);
    const before = bo.newsroom.snapshot();
    const { contentRevision: on } = bo.post(postId).state;
    const states = new Set<string>();
    const stop = bo.newsroom.subscribe(() => {
      states.add(bo.newsroom.snapshot().status);
    });
    bo.way.isDown = true;
    // It was sent when nobody knew yet.
    const editing = bo.actions.editPost(postId, { body: "Through it." }, on);
    await sleep(1500);
    forgetRooms();
    Object.assign(bo.way, { isDown: false, isStarting: true });
    await sleep(1500);
    bo.way.isStarting = false;
    await value(editing);
    expect((await stateOf(postId)).body).toBe("Through it.");
    expect(states).toEqual(new Set(["ready"]));
    expect(bo.newsroom.snapshot()).not.toBe(before);
    stop();
  });

  it("waits while a Switchboard starts, and then does each thing once", async () => {
    const { ada } = await open();
    const postId = await written(ada);
    ada.way.isStarting = true;
    const all = Promise.all([
      value(ada.actions.comment(postId, "Early.")),
      value(ada.actions.saveSlot({ weekday: 2, time: "10:00" })),
    ]);
    await vi.waitFor(() => expect(ada.ready().online).toBe(false));
    await sleep(2500);
    ada.way.isStarting = false;
    await all;
    expect(ada.ready().online).toBe(true);
    expect(ada.ready().publication.state.slots).toHaveLength(1);
    expect((await stateOf(postId)).comments).toHaveLength(1);
  });

  it(`says the same as the documents after ${ROUNDS} random steps of two people, from ${SEED}`, async () => {
    let state = SEED;
    const upTo = (most: number) => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
      return Math.floor((state / 0x80000000) * most);
    };
    const pick = <T>(list: readonly T[]) => list[upTo(list.length)];
    const { ada, bo } = await open();
    const posts = [await written(bo, "One"), await written(bo, "Two")];
    await ada.catchUp();
    /** What pages were told is done, and what nobody can tell. */
    const said = { done: [] as string[], open: [] as string[] };
    const people = [ada, bo];
    for (const { way } of people) {
      way.what = (body) => {
        const isRoom = body.includes("mastheadRoom(");
        const kinds = [
          "well",
          "well",
          "well",
          "lost",
          "never",
          "twice",
          "late",
        ];
        return isRoom && upTo(3) > 0 ? "well" : (pick(kinds) as What);
      };
    }

    async function step(page: Page, round: number) {
      const postId = pick(posts);
      const post = page.post(postId);
      const { status } = post.state;
      const on = seenIn(post.state);
      const text = `${page === ada ? "Ada" : "Bo"} ${round}`;
      switch (upTo(5)) {
        case 0:
        case 1: {
          const comment = await page.actions.comment(postId, text);
          if (comment.ok) said.done.push(text);
          else said.open.push(text);
          return;
        }
        case 2: {
          const answer = await page.actions.editPost(
            ...([postId, { body: text }, on] as const),
          );
          if (answer.ok || answer.error.code !== "CONFLICT") return;
          // Either the text is another one, or somebody has reviewed it.
          const { newer } = answer.error;
          const isOther = newer.state.contentRevision !== on.contentRevision;
          expect(isOther || isReviewSince(on, newer)).toBe(true);
          return;
        }
        case 3:
          if (status === "DRAFT" || status === "CHANGES_REQUESTED") {
            await page.actions.submit(postId, on);
          }
          return;
        default:
          if (status === "IN_REVIEW") {
            await page.actions[upTo(2) ? "approve" : "requestChanges"](
              ...([post, "Why?"] as const),
            );
          }
      }
    }
    for (let round = 0; round < ROUNDS; round++) {
      if (round % 10 === 9) forgetRooms();
      await Promise.all(people.map((page) => step(page, round)));
    }

    for (const { way } of people) way.what = () => "well";
    for (const page of people) {
      await vi.waitFor(() => expect(page.ready().online).toBe(true), 20_000);
      await page.catchUp();
      for (const postId of posts) {
        expect(page.post(postId).state).toEqual(await stateOf(postId));
      }
    }
    const comments = (await Promise.all(posts.map(stateOf)))
      .flatMap((one) => one.comments)
      .map(({ text }) => text);
    expect(new Set(comments).size).toBe(comments.length);
    expect(said.done.filter((text) => !comments.includes(text))).toEqual([]);
    const known = [...said.done, ...said.open];
    expect(comments.filter((text) => !known.includes(text))).toEqual([]);
  }, 300_000);
});
