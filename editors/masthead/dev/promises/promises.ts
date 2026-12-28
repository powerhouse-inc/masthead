/**
 * What every newsroom promises: see `newsroom.ts` and `actions.ts`. The same
 * tests run on the one in memory and on the one on the API, so that the page,
 * which was built on the first, works on the second.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { People, TestPage, World } from "./world.js";
import { refusal, value } from "./world.js";
import type { DestinationChoice, PostDoc } from "../../lib/newsroom.js";
import { isReviewSince, seenIn, stepSeen } from "../../lib/revision.js";

const DAY = 86_400_000;
/** Tuesdays at 10:00 in Berlin, once the slot is there, with a change of time. */
const isTuesday = (at: Date) => at.getUTCDay() === 2;
function nextTuesday(weeks = 0): Date {
  const day = new Date(Date.now() + DAY + weeks * 7 * DAY);
  while (!isTuesday(day)) day.setTime(day.getTime() + DAY);
  const text = day.toISOString().slice(0, 10);
  const offset = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Berlin",
    timeZoneName: "longOffset",
  })
    .formatToParts(day)
    .find(({ type }) => type === "timeZoneName")!
    .value.slice(3);
  return new Date(`${text}T10:00:00${offset || "Z"}`);
}

const BLOG: DestinationChoice = {
  ...{ channelId: "blog", role: "MAIN", delayMinutes: 0 },
};
const png = (name = "gull.png", content = name) =>
  new File([content], name, { type: "image/png" });
const ABOUT = { alt: "A gull", aiGenerated: false };

/** A post on the blog that could go out, by whoever creates it. */
async function written(page: TestPage, title = "Gulls"): Promise<string> {
  const { postId, madeOn } = await value(
    page.actions.createPost({ title, status: "DRAFT", destinations: [BLOG] }),
  );
  const slug = title.toLowerCase().replaceAll(/[^a-z]+/g, "-");
  const text = { slug, body: "The gulls are back." };
  await value(page.actions.editPost(postId, text, madeOn));
  return postId;
}
/** The same, sent for a review. All have it on their pages. */
async function submitted(people: People, title?: string): Promise<string> {
  const postId = await written(people.bo, title);
  await value(
    people.bo.actions.submit(postId, seenIn(people.bo.post(postId).state)),
  );
  await all(people);
  return postId;
}
async function approved(people: People, title?: string): Promise<string> {
  const postId = await submitted(people, title);
  const { actions, post } = people.eli;
  expect(await value(actions.approve(post(postId)))).toBe("approved");
  await all(people);
  return postId;
}
const all = (people: People) =>
  Promise.all(Object.values(people).map((page) => page.catchUp()));
const textOf = ({ state }: PostDoc) => state.contentRevision;

export function newsroomPromises(name: string, start: () => Promise<World>) {
  describe(name, () => {
    let world: World;
    beforeAll(async () => {
      world = await start();
    });
    afterAll(() => world.stop?.());
    const open = () => world.open();

    describe("a snapshot", () => {
      it("is the same object until something changes, and says when", async () => {
        const { bo } = await open();
        const { newsroom, actions } = bo;
        const before = newsroom.snapshot();
        await bo.catchUp();
        expect(newsroom.snapshot()).toBe(before);
        const heard = vi.fn();
        const stop = newsroom.subscribe(heard);
        const post = { title: "A", status: "IDEA", destinations: [] } as const;
        await value(actions.createPost(post));
        expect(newsroom.snapshot()).not.toBe(before);
        expect(heard).toHaveBeenCalled();
        stop();
        const { length } = heard.mock.calls;
        await value(actions.createPost({ ...post, title: "B" }));
        expect(heard).toHaveBeenCalledTimes(length);
        // What hasn't changed isn't drawn again.
        const after = bo.ready();
        expect(after.publication.state).toBe(
          (before as typeof after).publication.state,
        );
        expect(after.actions).toBe((before as typeof after).actions);
      });

      it("knows who one is, and the rules", async () => {
        const { ada, bo } = await open();
        expect(bo.ready().me).toEqual({
          ...{ id: bo.address, name: "Bo", role: "AUTHOR" },
        });
        const { rules, publication } = ada.ready();
        expect(rules).toMatchObject({
          requiredApprovals: publication.state.requiredApprovals,
          reviewers: expect.arrayContaining([ada.address]) as string[],
        });
        expect(rules.reviewers).not.toContain(bo.address);
      });
    });

    describe("a new post", () => {
      const slotAt = nextTuesday();

      it("is on the page once the answer is there, as it was chosen", async () => {
        const { bo } = await open();
        const { postId, madeOn, slot, withoutSlot } = await value(
          bo.actions.createPost({
            ...{ title: "Gulls", brief: "Ask Cy", status: "IDEA" },
            destinations: [BLOG],
          }),
        );
        const { state, changedBy } = bo.post(postId);
        expect(state).toMatchObject({
          ...{ title: "Gulls", brief: "Ask Cy", status: "IDEA" },
          ...{ author: { id: bo.address }, contentRevision: madeOn },
        });
        expect(changedBy).toBe(bo.address);
        expect([slot, withoutSlot]).toEqual([null, null]);
      });

      it("is made once for each origin, and keeps the time it has", async () => {
        const { eli } = await open();
        const { actions } = eli;
        const post = {
          title: "Gulls",
          status: "DRAFT",
          destinations: [BLOG],
          origin: "0123456789abcdef",
          slot: { at: slotAt },
        } as const;
        const first = await value(actions.createPost(post));
        expect(first).toMatchObject({
          slot: { at: slotAt },
          withoutSlot: null,
        });
        await value(
          actions.editPost(first.postId, { body: "Hm." }, first.madeOn),
        );
        expect(await value(actions.createPost(post))).toEqual(first);
        expect(eli.ready().posts).toHaveLength(1);
      });

      it("is there without its slot, if that was taken meanwhile", async () => {
        const { ada, eli } = await open();
        const slotId = await value(
          ada.actions.saveSlot({ weekday: 2, time: "10:00" }),
        );
        await eli.catchUp();
        const slot = { at: slotAt, slotId };
        const post = { status: "IDEA", destinations: [], slot } as const;
        await value(eli.actions.createPost({ ...post, title: "First" }));
        const second = await value(
          eli.actions.createPost({ ...post, title: "Second" }),
        );
        expect(second.slot).toBeNull();
        expect(second.withoutSlot).toMatchObject({ code: "SLOT_TAKEN" });
        expect(second.withoutSlot?.message).toContain("“First” has this slot");
        expect(eli.post(second.postId).state.schedule).toBeNull();
      });

      it("has no slot from an author, and no place that isn't there", async () => {
        const { bo } = await open();
        const post = { title: "T", status: "IDEA", destinations: [] } as const;
        const slot = { at: slotAt };
        expect(
          await refusal(bo.actions.createPost({ ...post, slot })),
        ).toMatchObject({ code: "FORBIDDEN" });
        for (const place of [
          { ...BLOG, channelId: "nowhere" },
          { ...BLOG, role: "TEASER" as const },
        ]) {
          const its = { ...post, destinations: [place] };
          const { code } = await refusal(bo.actions.createPost(its));
          expect(["INVALID", "REFUSED"]).toContain(code);
        }
        expect(bo.ready().posts).toHaveLength(0);
      });
    });

    describe("writing", () => {
      it("stores a text exactly as it was sent, with who wrote it", async () => {
        const people = await open();
        const { bo, eli } = people;
        const postId = await written(bo);
        const body = "  Two spaces, and\n\n\nempty lines.  \n🦜";
        const next = await value(
          bo.actions.editPost(postId, { body }, textOf(bo.post(postId))),
        );
        expect(bo.post(postId).state).toMatchObject({
          ...{ body, contentRevision: next },
        });
        await eli.catchUp();
        await value(
          eli.actions.editPost(postId, { body: `${body} By Eli.` }, next),
        );
        const { authors, changedBy } = eli.post(postId);
        expect(changedBy).toBe(eli.address);
        expect(authors.body?.map(({ by }) => by)).toEqual([
          ...[bo.address, eli.address],
        ]);
      });

      it("gives the later one the newer version, and changes nothing", async () => {
        const { bo, eli } = await open();
        const postId = await written(bo);
        await eli.catchUp();
        const on = textOf(bo.post(postId));
        await value(eli.actions.editPost(postId, { title: "Eli's" }, on));
        const error = await refusal(
          bo.actions.editPost(postId, { title: "Bo's" }, on),
        );
        expect(error).toMatchObject({
          code: "CONFLICT",
          message: expect.stringMatching(/changed this text/) as string,
          newer: { id: postId, state: { title: "Eli's" } },
        });
        // It comes from the same copy as the snapshot.
        if (!("newer" in error)) throw new Error("unreachable");
        expect(error.newer).toBe(bo.post(postId));
      });

      it("isn't stopped by somebody's comment", async () => {
        const { bo, eli } = await open();
        const postId = await written(bo);
        await eli.catchUp();
        const on = textOf(bo.post(postId));
        await value(eli.actions.comment(postId, "Nice."));
        expect(
          await value(bo.actions.editPost(postId, { title: "Gulls!" }, on)),
        ).toBe(on + 1);
        expect(bo.post(postId).state.comments).toHaveLength(1);
      });

      it("of somebody else's post is for editors", async () => {
        const { bo, rae } = await open();
        const postId = await written(bo);
        await rae.catchUp();
        const on = textOf(rae.post(postId));
        const edit = rae.actions.editPost(postId, { title: "Mine" }, on);
        expect(await refusal(edit)).toMatchObject({ code: "FORBIDDEN" });
      });

      it("refuses an address that another post has, and names that post", async () => {
        const { bo } = await open();
        await written(bo, "Gulls");
        const other = await written(bo, "Terns");
        const on = textOf(bo.post(other));
        expect(
          await refusal(bo.actions.editPost(other, { slug: "gulls" }, on)),
        ).toEqual({
          code: "REFUSED",
          message: "“Gulls” has this address already. Choose another one.",
        });
        const error = await refusal(
          bo.actions.editPost(other, { slug: "Not one" }, on),
        );
        expect(error.message).toMatch(/lowercase letters/);
      });

      it("of a brief names the one that it was made from", async () => {
        const { bo, eli } = await open();
        const postId = await written(bo);
        await eli.catchUp();
        await value(eli.actions.editBrief(postId, "Ask Cy", ""));
        const mine = bo.actions.editBrief(postId, "Look at the harbour", "");
        expect(await refusal(mine)).toMatchObject({
          code: "CONFLICT",
          newer: { state: { brief: "Ask Cy" } },
        });
        await value(bo.actions.editBrief(postId, "Both", "Ask Cy"));
      });
    });

    describe("places", () => {
      const LETTER = "https://letters.example";
      async function withLetter() {
        const people = await open();
        const channelId = await value(
          people.ada.actions.addChannel("substack", "Letter", LETTER),
        );
        const postId = await written(people.bo);
        await all(people);
        const copy = { channelId, role: "COPY", delayMinutes: 0 } as const;
        const { bo } = people;
        const seen = () => seenIn(bo.post(postId).state);
        await value(bo.actions.setDestinations(postId, [BLOG, copy], seen()));
        await all(people);
        return { ...people, postId, copy, seen, channelId };
      }

      it("are set at once, and keep the texts that nobody has named", async () => {
        const { bo, postId, copy, seen, channelId } = await withLetter();
        const text = "Another beginning.";
        const next = await value(
          bo.actions.editDestination(postId, channelId, { text }, seen()),
        );
        expect(next).toBe(textOf(bo.post(postId)));
        const later = { ...copy, delayMinutes: 30 };
        await value(bo.actions.setDestinations(postId, [BLOG, later], seen()));
        expect(bo.post(postId).state.destinations[1]).toMatchObject({
          ...{ channelId, text, delayMinutes: 30 },
        });
      });

      it("don't come back by somebody who hasn't seen that they are gone", async () => {
        const { bo, eli, postId, copy, seen, channelId } = await withLetter();
        const before = seen();
        // Neither the revision nor the number of reviews tells of it.
        await value(
          eli.actions.removeDestination(postId, channelId, {
            ...before,
          }),
        );
        const again = bo.actions.setDestinations(
          postId,
          [BLOG, { ...copy, delayMinutes: 5 }],
          before,
        );
        const { code } = await refusal(again);
        expect(code).toBe("CONFLICT");
        expect(bo.post(postId).state.destinations).toHaveLength(1);
      });

      it("have to be channels, in a role that they offer", async () => {
        const { bo, postId, seen } = await withLetter();
        for (const place of [
          { ...BLOG, channelId: "nowhere" },
          { ...BLOG, role: "TEASER" as const },
        ]) {
          const set = bo.actions.setDestinations(postId, [place], seen());
          expect(["INVALID", "REFUSED"]).toContain((await refusal(set)).code);
        }
      });
    });

    describe("files", () => {
      it("say how far they are, and what they were put into", async () => {
        const { bo } = await open();
        const postId = await written(bo);
        const madeOn = textOf(bo.post(postId));
        const parts: number[] = [];
        vi.stubGlobal("createImageBitmap", () =>
          Promise.resolve({ width: 4, height: 3 }),
        );
        const added = await value(
          bo.actions.addMedia(postId, png(), ABOUT, {
            onProgress: (part) => parts.push(part),
          }),
        );
        const { mediaId, contentRevision } = added;
        expect(added.madeOn).toBe(madeOn);
        expect(contentRevision).toBe(textOf(bo.post(postId)));
        expect([parts.at(0), parts.at(-1)]).toEqual([0, 1]);
        expect(parts).toEqual(parts.toSorted((one, other) => one - other));
        const [media] = bo.post(postId).state.media;
        expect(media).toMatchObject({
          ...{ id: mediaId, kind: "IMAGE", alt: "A gull", width: 4, height: 3 },
        });

        const cover = await value(bo.actions.setCover(postId, mediaId));
        expect(cover.contentRevision).toBe(textOf(bo.post(postId)));
        await value(
          bo.actions.describeMedia(
            ...([postId, mediaId, "Two gulls", cover.contentRevision] as const),
          ),
        );
        expect(bo.post(postId).state.media[0].alt).toBe("Two gulls");
        const address = await value(bo.ready().loadMedia(media.ref));
        expect(address).toMatch(/^blob:/);
        await value(
          bo.actions.removeMedia(postId, mediaId, textOf(bo.post(postId))),
        );
        expect(bo.post(postId).state.media).toEqual([]);
      });

      it("can be stopped on their way, and are nowhere then", async () => {
        const { bo } = await open();
        const postId = await written(bo);
        const stop = new AbortController();
        const upload = bo.actions.addMedia(postId, png(), ABOUT, {
          signal: stop.signal,
          onProgress: (part) => {
            if (part >= 0.5) stop.abort();
          },
        });
        expect((await refusal(upload)).code).toBe("CANCELLED");
        expect(bo.post(postId).state.media).toEqual([]);
      });

      it("don't go up a second time after somebody's review", async () => {
        const people = await open();
        const { bo, eli } = people;
        await value(
          people.ada.actions.setReviewRules({
            ...{ requiredApprovals: 2, allowSelfApproval: false },
          }),
        );
        const postId = await submitted(people);
        const { length } = bo.post(postId).state.reviews;
        await value(eli.actions.approve(eli.post(postId)));
        const file = png("harbour.png");
        const first = bo.actions.addMedia(postId, file, ABOUT, {
          seenReviews: length,
        });
        expect(await refusal(first)).toMatchObject({ code: "CONFLICT" });
        const parts: number[] = [];
        await value(
          bo.actions.addMedia(postId, file, ABOUT, {
            seenReviews: length + 1,
            onProgress: (part) => parts.push(part),
          }),
        );
        expect(parts).toEqual([1]);
      });

      it("that nobody has can't be shown", async () => {
        const { bo } = await open();
        const gone = `attachment://v1:${"0".repeat(64)}`;
        expect((await refusal(bo.ready().loadMedia(gone))).code).toBe("FAILED");
      });
    });

    describe("a review", () => {
      it("approves the text that was read", async () => {
        const people = await open();
        const { eli } = people;
        const postId = await submitted(people);
        expect(eli.post(postId).approved).toBeNull();
        expect(await value(eli.actions.approve(eli.post(postId)))).toBe(
          "approved",
        );
        const { state, approved: version } = eli.post(postId);
        expect(state.status).toBe("APPROVED");
        expect(version?.body).toBe(state.body);
      });

      it("counts for no other text than that", async () => {
        const people = await open();
        const { bo, eli } = people;
        const postId = await submitted(people);
        const read = eli.post(postId);
        await value(
          bo.actions.editPost(postId, { title: "New" }, seenIn(read.state)),
        );
        // Also once the new one is on the page: it wasn't read.
        for (const _ of ["at once", "later"]) {
          const error = await refusal(eli.actions.approve(read));
          expect(["REFUSED", "CONFLICT"]).toContain(error.code);
          expect(eli.post(postId).state.status).toBe("IN_REVIEW");
          await eli.catchUp();
        }
        await value(eli.actions.approve(eli.post(postId)));
      });

      it("isn't for authors, nor for one's own words", async () => {
        const people = await open();
        const { eli, rae } = people;
        const postId = await submitted(people);
        expect(
          (await refusal(rae.actions.approve(rae.post(postId)))).code,
        ).toMatch(/FORBIDDEN|REFUSED/);
        const own = await written(eli, "Terns");
        await value(eli.actions.submit(own, seenIn(eli.post(own).state)));
        expect(await refusal(eli.actions.approve(eli.post(own)))).toEqual({
          code: "REFUSED",
          message: "Somebody else has to approve your own words.",
        });
        // Of a post by two, one's own part still waits for somebody else.
        const { state } = eli.post(postId);
        await value(
          eli.actions.editPost(postId, { title: "Eli's" }, seenIn(state)),
        );
        expect(await value(eli.actions.approve(eli.post(postId)))).toBe(
          "waiting",
        );
      });

      it("can ask for changes, with a reason", async () => {
        const people = await open();
        const { bo, eli } = people;
        const postId = await submitted(people);
        const read = eli.post(postId);
        await value(eli.actions.requestChanges(read, "Who saw them?"));
        expect(eli.post(postId).state).toMatchObject({
          status: "CHANGES_REQUESTED",
          reviews: [{ comment: "Who saw them?" }],
        });
        await bo.catchUp();
        await value(
          bo.actions.editPost(
            ...([postId, { body: "Cy saw them." }] as const),
            seenIn(bo.post(postId).state),
          ),
        );
        await value(bo.actions.submit(postId, seenIn(bo.post(postId).state)));
        expect(bo.post(postId).state.status).toBe("IN_REVIEW");
      });

      it("waits for the second one where two are needed, also at the same moment", async () => {
        const people = await open();
        const { ada, eli } = people;
        const rules = { requiredApprovals: 2, allowSelfApproval: false };
        await value(ada.actions.setReviewRules(rules));
        const postId = await submitted(people);
        const ended = await Promise.all([
          value(ada.actions.approve(ada.post(postId))),
          value(eli.actions.approve(eli.post(postId))),
        ]);
        expect(ended.toSorted()).toEqual(["approved", "waiting"]);
        await all(people);
        expect(ada.post(postId).state.status).toBe("APPROVED");
      });

      it("is asked for only for the text and the places on the screen", async () => {
        const { bo, eli } = await open();
        const postId = await written(bo);
        const seen = seenIn(bo.post(postId).state);
        await eli.catchUp();
        const words = { body: "Eli was here." };
        await value(eli.actions.editPost(postId, words, seen));
        expect(await refusal(bo.actions.submit(postId, seen))).toMatchObject({
          ...{ code: "CONFLICT", newer: { state: words } },
        });
        // Another delay gives the text no other revision.
        await bo.catchUp();
        const next = seenIn(bo.post(postId).state);
        const later = [{ ...BLOG, delayMinutes: 30 }];
        await value(eli.actions.setDestinations(postId, later, next));
        expect(await refusal(bo.actions.submit(postId, next))).toMatchObject({
          code: "CONFLICT",
        });
        expect(bo.post(postId).state.status).toBe("DRAFT");
        const now = seenIn(bo.post(postId).state);
        await value(bo.actions.submit(postId, now));
      });

      it("isn't possible before the post could go out", async () => {
        const { bo } = await open();
        const { postId } = await value(
          bo.actions.createPost({
            ...{ title: "Empty", status: "DRAFT", destinations: [BLOG] },
          }),
        );
        const early = await refusal(
          bo.actions.submit(postId, seenIn(bo.post(postId).state)),
        );
        expect(early).toMatchObject({
          ...{
            code: "PROBLEMS",
            problems: [{ code: "no-text" }, { code: "address-missing" }],
          },
        });
        const on = textOf(bo.post(postId));
        await value(bo.actions.editPost(postId, { slug: "empty" }, on));
        const error = await refusal(
          bo.actions.submit(postId, seenIn(bo.post(postId).state)),
        );
        expect(["PROBLEMS", "REFUSED"]).toContain(error.code);
        expect(bo.post(postId).state.status).toBe("DRAFT");
      });
    });

    describe("an approval that somebody hasn't seen", () => {
      it("is taken back by nothing that they do", async () => {
        const people = await open();
        const { ada, bo, eli } = people;
        const postId = await submitted(people);
        await value(
          bo.actions.addMedia(postId, png(), ABOUT, { seenReviews: 0 }),
        );
        await all(people);
        const [media] = bo.post(postId).state.media;
        const { state } = bo.post(postId);
        const [on, step] = [seenIn(state), stepSeen(state)];
        await value(eli.actions.approve(eli.post(postId)));
        const { actions } = bo;
        const { seenReviews } = on;
        for (const change of [
          () => actions.editPost(postId, { title: "Mine" }, on),
          () => actions.setDestinations(postId, [], on),
          () => actions.editDestination(postId, "blog", { text: "Mine" }, on),
          () => actions.removeDestination(postId, "blog", on),
          () => actions.describeMedia(postId, media.id, "Mine", on),
          () => actions.removeMedia(postId, media.id, on),
          () => actions.setCover(postId, media.id, seenReviews),
          () => actions.addMedia(postId, png("b.png"), ABOUT, { seenReviews }),
          () => actions.withdraw(postId, step),
          () => actions.resubmit(postId, step),
          () => ada.actions.archive(postId, step),
        ]) {
          const refused = await refusal(change());
          expect(refused).toMatchObject({
            code: "CONFLICT",
            message: expect.stringMatching(/^Somebody has reviewed/) as string,
          });
          if (!("newer" in refused)) throw new Error("It has no newer post.");
          expect(isReviewSince(on, refused.newer)).toBe(true);
        }
        expect(bo.post(postId).state.status).toBe("APPROVED");
        const now = { ...on, seenReviews: seenReviews + 1 };
        await value(actions.editPost(postId, { title: "Mine" }, now));
        expect(bo.post(postId).state.status).toBe("IN_REVIEW");
      });
    });

    describe("steps", () => {
      it("go back, ask again, and put away, from where they were seen", async () => {
        const people = await open();
        const { bo, eli } = people;
        const postId = await approved(people);
        const seen = () => stepSeen(bo.post(postId).state);
        await value(bo.actions.resubmit(postId, seen()));
        expect(bo.post(postId).state.status).toBe("IN_REVIEW");
        await value(bo.actions.withdraw(postId, seen()));
        expect(bo.post(postId).state.status).toBe("DRAFT");
        // From another step than the one it is at.
        const other = { ...seen(), status: "IN_REVIEW" } as const;
        expect(await refusal(bo.actions.withdraw(postId, other))).toMatchObject(
          {
            code: "REFUSED",
            message: "Somebody was faster, and the post is past this step.",
          },
        );
        expect((await refusal(bo.actions.archive(postId, seen()))).code).toBe(
          "FORBIDDEN",
        );
        await eli.catchUp();
        await value(eli.actions.archive(postId, seen()));
        expect(eli.post(postId).state.status).toBe("ARCHIVED");
        await value(eli.actions.restore(postId));
        expect(eli.post(postId).state.status).not.toBe("ARCHIVED");
      });

      it("have comments, which one's own hand can take away", async () => {
        const people = await open();
        const { bo, rae, eli } = people;
        const postId = await written(bo);
        await value(bo.actions.comment(postId, "First"));
        await value(bo.actions.comment(postId, "Second"));
        await all(people);
        const [first, second] = bo.post(postId).state.comments;
        const { message } = await refusal(
          rae.actions.removeComment(postId, first.id),
        );
        expect(message).toBe("Somebody else wrote this comment.");
        await value(bo.actions.removeComment(postId, first.id));
        await eli.catchUp();
        await value(eli.actions.removeComment(postId, second.id));
        expect(eli.post(postId).state.comments).toEqual([]);
      });
    });

    describe("a time", () => {
      const at = nextTuesday();
      const later = nextTuesday(1);

      it("is given and taken by editors, and holds one post", async () => {
        const people = await open();
        const { ada, bo, eli } = people;
        const slotId = await value(
          ada.actions.saveSlot({ weekday: 2, time: "10:00" }),
        );
        const [one, two] = [await written(bo, "One"), await written(bo, "Two")];
        await all(people);
        const slot = { at, slotId };
        expect(await refusal(bo.actions.schedule(one, slot))).toMatchObject({
          code: "FORBIDDEN",
        });
        await value(eli.actions.schedule(one, slot));
        expect(eli.post(one).state.schedule).toMatchObject({
          ...{ slotAt: at.toISOString(), slotId },
        });
        const taken = await refusal(eli.actions.schedule(two, slot));
        expect(taken.code).toBe("SLOT_TAKEN");
        expect(taken.message).toMatch(/^“One” has this slot now/);
        const wrong = { at: new Date(at.getTime() + 3_600_000), slotId };
        for (const no of [wrong, { at: new Date(Date.now() - DAY) }]) {
          expect(await refusal(eli.actions.schedule(two, no))).toMatchObject({
            code: "INVALID",
          });
        }
        await value(eli.actions.unschedule(one));
        await value(eli.actions.schedule(two, slot));
        expect(eli.post(one).state.schedule).toBeNull();
      });

      it("can be traded, as somebody has seen it", async () => {
        const people = await open();
        const { bo, eli } = people;
        const [one, two] = [await written(bo, "One"), await written(bo, "Two")];
        await all(people);
        await value(eli.actions.schedule(one, { at }));
        await value(eli.actions.schedule(two, { at: later }));
        const seen = { at, otherAt: later };
        const timeOf = (id: string) => eli.post(id).state.schedule?.slotAt;
        await value(eli.actions.swapSlots(one, two, seen));
        expect([timeOf(one), timeOf(two)]).toEqual([
          ...[later.toISOString(), at.toISOString()],
        ]);
        const third = { at: nextTuesday(3), otherAt: at };
        expect(
          await refusal(eli.actions.swapSlots(one, two, third)),
        ).toMatchObject({ code: "REFUSED" });
      });

      it("is now, for a post that is approved", async () => {
        const people = await open();
        const { eli } = people;
        const waiting = await submitted(people, "Waiting");
        expect(await refusal(eli.actions.publishNow(waiting))).toEqual({
          code: "REFUSED",
          message: "Only an approved post can go out now.",
        });
        const ready = await approved(people, "Ready");
        await value(eli.actions.publishNow(ready));
        const { slotAt } = eli.post(ready).state.schedule!;
        expect(Math.abs(Date.parse(slotAt) - Date.now())).toBeLessThan(5000);
      });

      it("moves along with its slot, or nothing changes", async () => {
        const people = await open();
        const { ada, bo } = people;
        const slot = { weekday: 2, time: "10:00" };
        const id = await value(ada.actions.saveSlot(slot));
        const postId = await written(bo);
        await all(people);
        await value(ada.actions.schedule(postId, { at, slotId: id }));
        const to = new Date(at.getTime() + 90 * 60_000);
        const change = { slot: { id, weekday: 2, time: "11:30" } };
        const seen = [{ postId, at, to }];
        const other = await refusal(ada.actions.replan(change, []));
        expect(other.code).toBe("REFUSED");
        expect(other.message).toMatch(/^“Gulls” is in one of these slots/);
        expect(ada.ready().publication.state.slots[0].time).toBe("10:00");
        await value(ada.actions.replan(change, seen));
        expect(ada.post(postId).state.schedule).toMatchObject({
          ...{ slotAt: to.toISOString(), slotId: id },
        });
        expect(ada.ready().publication.state.slots[0].time).toBe("11:30");
      });
    });

    describe("the publication", () => {
      it("is for admins to change", async () => {
        const { ada, eli } = await open();
        const rules = { requiredApprovals: 2, allowSelfApproval: true };
        for (const act of [
          eli.actions.setReviewRules(rules),
          eli.actions.updateSettings({ name: "Mine" }),
          eli.actions.saveSlot({ weekday: 1, time: "09:00" }),
          eli.actions.addChannel("x", "X"),
          eli.actions.removeMember(ada.address),
        ]) {
          expect((await refusal(act)).code).toBe("FORBIDDEN");
        }
        await value(ada.actions.setReviewRules(rules));
        expect(ada.ready().rules).toMatchObject(rules);
      });

      it("takes settings that make sense", async () => {
        const { ada } = await open();
        const { actions, ready } = ada;
        await value(
          actions.updateSettings({
            ...{ name: "The Weekly", tagline: "Slowly", language: "de-DE" },
          }),
        );
        expect(ready().publication.state).toMatchObject({
          ...{ name: "The Weekly", tagline: "Slowly", language: "de-DE" },
        });
        for (const change of [
          { timezone: "Mars/Phobos" },
          { language: "not a language" },
        ]) {
          const { code } = await refusal(actions.updateSettings(change));
          expect(code).toBe("INVALID");
        }
        const blank = await refusal(actions.updateSettings({ name: " " }));
        expect(blank.message).toMatch(/name is missing/);
        await value(actions.setAiSettings({ monthlyBudgetUsd: 12 }));
        expect(ready().publication.state.monthlyBudgetUsd).toBe(12);
      });

      it("has slots and presets, each with its id", async () => {
        const { ada } = await open();
        const { actions, ready } = ada;
        const [slot, preset] = await Promise.all([
          value(actions.saveSlot({ weekday: 1, time: "09:00", label: "Mon" })),
          value(
            actions.savePreset({ name: "Blog only", destinations: [BLOG] }),
          ),
        ]);
        const state = () => ready().publication.state;
        expect(state().slots).toMatchObject([{ id: slot, label: "Mon" }]);
        expect(state().presets).toMatchObject([
          { id: preset, name: "Blog only" },
        ]);
        const moved = { id: slot, weekday: 5, time: "17:00" };
        expect(await value(actions.saveSlot(moved))).toBe(slot);
        expect(state().slots).toMatchObject([moved]);
        const gone = { ...moved, id: "gone" };
        expect(await refusal(actions.saveSlot(gone))).toEqual({
          code: "REFUSED",
          message: "This slot doesn’t exist any more. Reload the page.",
        });
        await value(actions.removeSlot(slot));
        await value(actions.removePreset(preset));
        expect([state().slots, state().presets]).toEqual([[], []]);
      });

      it("has members, who find out at once what they are", async () => {
        const { ada, bo } = await open();
        const { actions, ready } = ada;
        const address = `0x${"Ab".repeat(20)}`;
        const kim = { address, name: "Kim", role: "EDITOR" } as const;
        const invalid = actions.addMember({ ...kim, address: "kim" });
        expect((await refusal(invalid)).code).toBe("INVALID");
        await value(actions.addMember(kim));
        const id = address.toLowerCase();
        const members = () => ready().publication.state.members;
        expect(members()).toContainEqual(
          expect.objectContaining({ id, name: "Kim", role: "EDITOR" }),
        );
        expect((await refusal(actions.addMember(kim))).message).toMatch(
          /already a member/,
        );
        await value(actions.renameMember(id, "Kim Lee"));
        await value(actions.removeMember(id));
        expect(members().some((one) => one.id === id)).toBe(false);
        await value(actions.setMemberRole(bo.address, "EDITOR"));
        await bo.catchUp();
        expect(bo.ready().me.role).toBe("EDITOR");
        expect(bo.ready().rules.reviewers).toContain(bo.address);
        expect(
          (await refusal(actions.setMemberRole(ada.address, "AUTHOR"))).message,
        ).toMatch(/needs an admin/);
      });

      it("has channels", async () => {
        const people = await open();
        const { ada } = people;
        const { actions, ready } = ada;
        const channelOf = (id: string) =>
          ready().publication.state.channels.find((one) => one.id === id);
        expect(
          (await refusal(actions.addChannel("substack", "Letter"))).code,
        ).toBe("INVALID");
        expect((await refusal(actions.addChannel("myspace", "Old"))).code).toBe(
          "INVALID",
        );
        const id = await value(
          actions.addChannel("substack", "Letter", "https://a.example/"),
        );
        expect(channelOf(id)).toMatchObject({
          ...{ name: "Letter", connectionState: "CONNECTED" },
          settings: [{ key: "address", value: "https://a.example" }],
        });
        await value(actions.renameChannel(id, "The letter"));
        await value(actions.setChannelEnabled(id, false));
        expect(channelOf(id)).toMatchObject({
          ...{ name: "The letter", enabled: false },
        });
        const place = { channelId: id, role: "MAIN", delayMinutes: 0 } as const;
        const preset = await value(
          actions.savePreset({ name: "Letters", destinations: [place] }),
        );
        const { postId } = await value(
          actions.createPost({
            ...{ title: "L", status: "DRAFT", destinations: [place] },
          }),
        );
        expect(await value(actions.channelUse(id))).toEqual({
          presets: [{ id: preset, name: "Letters", disappears: true }],
          postIds: [postId],
        });
        await value(actions.removeChannel(id));
        expect(channelOf(id)).toBeUndefined();
        expect((await refusal(actions.renameChannel(id, "B"))).message).toBe(
          "This channel doesn’t exist any more. Reload the page.",
        );
      });
    });

    describe("others", () => {
      it("see what one has open, and whether one is writing", async () => {
        const { bo, eli } = await open();
        const postId = await written(bo);
        await eli.catchUp();
        bo.ready().lookAt(postId, true);
        await vi.waitFor(
          async () => {
            await eli.catchUp();
            expect(eli.ready().here).toEqual([
              { postId, personId: bo.address, isWriting: true },
            ]);
          },
          { timeout: 5000 },
        );
        expect(bo.ready().here).toEqual([]);
        bo.ready().lookAt(null);
        await vi.waitFor(
          async () => {
            await eli.catchUp();
            expect(eli.ready().here).toEqual([]);
          },
          { timeout: 5000 },
        );
      });
    });

    describe("without a connection", () => {
      it("nothing is done, the page says so, and all of it stays", async () => {
        const { bo } = await open();
        const postId = await written(bo);
        const on = textOf(bo.post(postId));
        bo.setOnline(false);
        await vi.waitFor(
          async () => {
            const error = await refusal(
              bo.actions.editPost(postId, { title: "Lost" }, on),
            );
            expect(error).toEqual({
              code: "OFFLINE",
              message: "You are offline, so nothing was changed.",
            });
          },
          { timeout: 90_000 },
        );
        expect(bo.ready().online).toBe(false);
        expect(bo.post(postId).state.title).toBe("Gulls");
        bo.setOnline(true);
        await vi.waitFor(() => expect(bo.ready().online).toBe(true), {
          timeout: 10_000,
        });
        await value(bo.actions.editPost(postId, { title: "Back" }, on));
      }, 120_000);
    });

    it("never throws, whatever an action gets", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { ada } = await open();
      const { actions } = ada;
      const postId = await written(ada);
      const nothing = undefined as unknown as string;
      const never = { at: new Date(Number.NaN) };
      for (const act of [
        () => actions.editBrief("gone", "Hm.", ""),
        () => actions.comment("gone", "Hm."),
        () => actions.approveDestination(ada.post(postId), "nowhere"),
        () => actions.schedule(postId, never),
        () => actions.saveSlot({} as never),
        () => actions.addMember({ address: "" } as never),
        () => actions.connectChannel(nothing, {}),
        () => actions.setReviewRules({} as never),
        () => actions.addMedia(postId, {} as never, ABOUT),
      ]) {
        expect((await refusal(act())).message).toMatch(/^[A-Z].{15}/);
      }
      vi.restoreAllMocks();
    });
  });
}
