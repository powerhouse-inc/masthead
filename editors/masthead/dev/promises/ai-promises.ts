/** What every newsroom promises about the AI: see `ai-actions.ts`. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newRequest } from "../../lib/asking.js";
import type { Actions, Answer, DestinationChoice } from "../../lib/newsroom.js";
import { refusal, value, type TestPage, type World } from "./world.js";

const BLOG: DestinationChoice = {
  ...{ channelId: "blog", role: "MAIN", delayMinutes: 0 },
};
const POST = {
  title: "The gulls are back",
  excerpt: "After three winters.",
  text: "The gulls are back at the harbour. Nobody knows why they had gone, and nobody has counted them.",
};
const once = () => ({ request: newRequest() });

const spent = async ({ actions }: TestPage) =>
  (await value(actions.aiSpending())).usedUsd;

async function written({ actions }: TestPage): Promise<string> {
  const { postId } = await value(
    actions.createPost({
      ...{ title: POST.title, status: "DRAFT", destinations: [BLOG] },
    }),
  );
  return postId;
}

export function aiPromises(name: string, start: () => Promise<World>) {
  describe(`the AI, ${name}`, () => {
    let world: World;
    beforeAll(async () => {
      world = await start();
    });
    afterAll(() => world.stop?.());
    const open = () => world.open();

    describe("a question", () => {
      const all: [string, (actions: Actions, asking: Asking) => Asked][] = [
        ["ideas", (to, asking) => to.findIdeas({ slot: null }, asking)],
        ["a draft", (to, asking) => to.writeDraft("The gulls", asking)],
        [
          "another text",
          (to, asking) =>
            to.rewrite(
              { text: POST.text, selection: null, instruction: "Shorter" },
              asking,
            ),
        ],
        ["remarks", (to, asking) => to.checkText(POST, asking)],
        ["a prompt", (to, asking) => to.writeImagePrompt(POST, asking)],
      ];

      it.each(all)("for %s is paid once, however often", async (_, ask) => {
        const { ada, bo } = await open();
        const asking = once();
        const before = await spent(ada);
        const [first, twice] = await Promise.all([
          value(ask(bo.actions, asking)),
          value(ask(bo.actions, asking)),
        ]);
        const cost = (await spent(ada)) - before;
        expect(cost).toBeGreaterThan(0);
        expect(twice).toEqual(first);
        expect(await value(ask(bo.actions, asking))).toEqual(first);
        expect((await spent(ada)) - before).toBeCloseTo(cost, 6);
        await value(ask(bo.actions, once()));
        expect((await spent(ada)) - before).toBeGreaterThan(cost);
      });

      it("whose answer gets lost is answered all the same, for nothing", async () => {
        const { ada, bo } = await open();
        const asking = once();
        const before = await spent(ada);
        bo.loseNextAnswer();
        const ask = () => bo.actions.writeDraft("The gulls", asking);
        const first = await ask();
        // It has asked again by itself, or the page does.
        if (!first.ok) expect(first.error.code).toBe("UNHEARD");
        const again = await value(ask());
        const cost = (await spent(ada)) - before;
        await value(ask());
        expect(again.text).not.toBe("");
        expect((await spent(ada)) - before).toBeCloseTo(cost, 6);
        const other = bo.actions.writeDraft("The gulls", once());
        await value(other);
        expect((await spent(ada)) - before).toBeCloseTo(2 * cost, 6);
      });

      it("can be given up at once, and its answer had later", async () => {
        const { bo } = await open();
        const { request } = once();
        const stop = new AbortController();
        const ask = (signal?: AbortSignal) =>
          bo.actions.writeDraft("The gulls", { request, signal });
        const asked = ask(stop.signal);
        stop.abort();
        expect((await refusal(asked)).code).toBe("CANCELLED");
        expect((await value(ask())).title).not.toBe("");
      });

      it("has an answer for a page that comes back", async () => {
        const { bo, eli } = await open();
        const { request } = once();
        expect(await value(bo.actions.keptAnswer(request))).toEqual({
          is: "gone",
        });
        const draft = await value(
          bo.actions.writeDraft("The gulls", { request }),
        );
        expect(await value(bo.actions.keptAnswer(request))).toEqual({
          ...{ is: "there", answers: { draft } },
        });
        // Nobody else gets it.
        expect(await value(eli.actions.keptAnswer(request))).toEqual({
          is: "gone",
        });
      });

      it("is refused once the month’s budget is used up", async () => {
        const { ada, bo } = await open();
        await value(ada.actions.setAiSettings({ monthlyBudgetUsd: 0 }));
        await bo.catchUp();
        const error = await refusal(bo.actions.writeDraft("The gulls", once()));
        expect(error.code).toBe("REFUSED");
        expect(error.message).toMatch(/budget.*\$0/);
        const price = await value(
          bo.actions.priceImages({ count: 1, withImage: false }),
        );
        expect(price).toMatchObject({ fits: false, limitUsd: 0, leftUsd: 0 });
      });
    });

    describe("what is written", () => {
      it("is a draft with its parts", async () => {
        const { bo } = await open();
        const draft = await value(
          bo.actions.writeDraft("Why the gulls are back", once()),
        );
        for (const text of [draft.title, draft.text, draft.excerpt]) {
          expect(text.trim()).not.toBe("");
        }
        expect(draft.tags.length).toBeGreaterThan(0);
      });

      it("has ideas that nobody has had, each with a brief", async () => {
        const { bo } = await open();
        const { ideas } = await value(
          bo.actions.findIdeas({ slot: null, theme: "Birds" }, once()),
        );
        expect(ideas.length).toBeGreaterThan(0);
        for (const { title, brief } of ideas) {
          expect([title.trim(), brief.trim()]).not.toContain("");
        }
      });

      it("takes the place of a selection only", async () => {
        const { bo } = await open();
        const { text } = await value(
          bo.actions.rewrite(
            {
              text: POST.text,
              selection: "Nobody knows why they had gone, ",
              instruction: "Plainer",
            },
            once(),
          ),
        );
        // With the space that was around it.
        expect(text).toMatch(/\S $/);
      });

      it("fits each channel", async () => {
        const { ada, bo } = await open();
        const channelIds = [
          await value(ada.actions.addChannel("x", "X")),
          await value(ada.actions.addChannel("bluesky", "Bluesky")),
        ];
        await bo.catchUp();
        const { teasers } = await value(
          bo.actions.writeTeasers(
            { ...POST, channelIds, withMedia: false },
            once(),
          ),
        );
        expect(teasers.map(({ channelId }) => channelId)).toEqual(channelIds);
        for (const { channelId, text } of teasers) {
          const { publication, modules } = bo.ready();
          const channel = publication.state.channels.find(
            ({ id }) => id === channelId,
          );
          const module = modules.find(({ id }) => id === channel?.moduleId);
          expect(text).toContain("{link}");
          expect(module!.content.count(text)).toBeLessThanOrEqual(
            module!.content.maxLength!,
          );
        }
      });

      it("has remarks about words that are in the text", async () => {
        const { bo } = await open();
        const { remarks } = await value(bo.actions.checkText(POST, once()));
        expect(remarks.length).toBeGreaterThan(0);
        for (const { quote, remark } of remarks) {
          expect(POST.text).toContain(quote);
          expect(remark.trim()).not.toBe("");
        }
      });

      it("changes no post", async () => {
        const { bo } = await open();
        const postId = await written(bo);
        const { revision } = bo.post(postId);
        await value(bo.actions.writeDraft("The gulls", once()));
        await value(bo.actions.checkText(POST, once()));
        await bo.catchUp();
        expect(bo.post(postId).revision).toBe(revision);
      });
    });

    describe("images", () => {
      const wish = { count: 2, shape: "16:9" };
      const priced = async ({ actions }: TestPage) =>
        value(actions.priceImages({ ...wish, withImage: false }));

      it("have a price first, and are made only at that one", async () => {
        const { bo } = await open();
        const { maxUsd, usualUsd, fits, leftUsd, limitUsd } = await priced(bo);
        expect(fits).toBe(true);
        expect(usualUsd ?? 0).toBeLessThanOrEqual(maxUsd);
        expect(leftUsd).toBeLessThanOrEqual(limitUsd);
        const error = await refusal(
          bo.actions.makeImages(
            { ...wish, prompt: "Gulls", acceptedMaxUsd: maxUsd / 2 },
            once(),
          ),
        );
        expect(error).toMatchObject({
          code: "REFUSED",
          message: expect.stringMatching(/cost up to/) as string,
        });
      });

      it("are there for who asked, and then in the post", async () => {
        const { ada, bo, eli } = await open();
        const postId = await written(bo);
        const { maxUsd: acceptedMaxUsd } = await priced(bo);
        const asking = once();
        const order = { ...wish, prompt: "Gulls", acceptedMaxUsd };
        const before = await spent(ada);
        const { images, problem } = await value(
          bo.actions.makeImages(order, asking),
        );
        const cost = (await spent(ada)) - before;
        expect(await value(bo.actions.makeImages(order, asking))).toMatchObject(
          { images },
        );
        expect((await spent(ada)) - before).toBeCloseTo(cost, 6);
        expect([images.length, problem]).toEqual([2, null]);
        const [image] = images;
        expect(await value(bo.actions.loadMade(image))).toMatch(/^blob:/);
        expect((await refusal(eli.actions.loadMade(image))).code).toBe(
          "REFUSED",
        );

        const madeOn = bo.post(postId).state.contentRevision;
        const added = await value(
          bo.actions.addMade(postId, image, "Two gulls"),
        );
        expect(added.madeOn).toBe(madeOn);
        const { state } = bo.post(postId);
        expect(added.contentRevision).toBe(state.contentRevision);
        expect(state.media).toMatchObject([
          {
            ...{ id: added.mediaId, kind: "IMAGE", alt: "Two gulls" },
            ...{ aiGenerated: true, ref: image.ref },
          },
        ]);
        await eli.catchUp();
        expect(await value(eli.ready().loadMedia(image.ref))).toMatch(/^blob:/);
      });

      it("don’t get into somebody else’s post", async () => {
        const { bo, rae } = await open();
        const postId = await written(bo);
        await rae.catchUp();
        const { maxUsd: acceptedMaxUsd } = await priced(rae);
        const order = { ...wish, count: 1, prompt: "Gulls", acceptedMaxUsd };
        const { images } = await value(rae.actions.makeImages(order, once()));
        const add = rae.actions.addMade(postId, images[0], "Mine");
        expect((await refusal(add)).code).toBe("FORBIDDEN");
      });

      it("have choices, by what somebody may use", async () => {
        const { bo, eli } = await open();
        const { text, image, video } = await value(bo.actions.aiChoices());
        expect(text?.privacy).toMatch(/\S/);
        expect(image?.shapes).toContain("16:9");
        expect(video).toBeNull();
        const { video: his } = await value(eli.actions.aiChoices());
        expect(his?.seconds.length).toBeGreaterThan(0);
      });
    });

    describe("a video", () => {
      const wish = { seconds: 5 };
      async function order(page: TestPage, postId: string) {
        const { maxUsd } = await value(
          page.actions.priceVideo({ ...wish, withImage: false }),
        );
        return {
          ...{ ...wish, postId, prompt: "Gulls", acceptedMaxUsd: maxUsd },
        };
      }

      it("isn’t for authors", async () => {
        const { bo } = await open();
        const ask = bo.actions.priceVideo({ ...wish, withImage: false });
        expect((await refusal(ask)).code).toBe("FORBIDDEN");
      });

      it("goes on by itself, one at a time, and then into the post", async () => {
        const { ada, eli } = await open();
        const [postId, other] = [await written(eli), await written(eli)];
        const asking = once();
        const wanted = await order(eli, postId);
        const begun = await value(eli.actions.makeVideo(wanted, asking));
        expect(begun).toMatchObject({ state: "RUNNING", postId, file: null });
        const again = await value(eli.actions.makeVideo(wanted, asking));
        expect(again.id).toBe(begun.id);
        const second = await refusal(
          eli.actions.makeVideo(await order(eli, other), once()),
        );
        expect(second).toMatchObject({ code: "BUSY", postId });

        await world.finishVideos();
        const [video, ...more] = await value(eli.actions.videosOf(postId));
        expect([video.state, more]).toEqual(["READY", []]);
        // It is the business of who asked for it.
        expect(await value(ada.actions.videosOf(postId))).toEqual([]);
        await value(eli.actions.addMade(postId, video.file!, "Gulls fly"));
        expect(eli.post(postId).state.media).toMatchObject([
          { kind: "VIDEO", alt: "Gulls fly", aiGenerated: true },
        ]);
      });
    });
  });
}

type Asking = Parameters<Actions["writeDraft"]>[1];
type Asked = Promise<Answer<unknown>>;
