/**
 * What every newsroom promises of places on their way, of the blog's address
 * and of one's own website. Posts really go out here, to pretended channels.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DestinationChoice, KnownPlace } from "../../lib/newsroom.js";
import { seenIn } from "../../lib/revision.js";
import type { Outside, People, TestPage, World } from "./world.js";
import { refusal, value } from "./world.js";

const place = (
  channelId: string,
  role: DestinationChoice["role"],
  text?: string,
): DestinationChoice => ({ channelId, role, delayMinutes: 0, text });

export function placesPromises(name: string, start: () => Promise<World>) {
  describe(name, () => {
    let world: World;
    let outside: Outside;
    let people: People;
    let hook: string;
    beforeAll(async () => {
      world = await start();
      outside = world.outside!;
    });
    afterAll(() => world.stop?.());
    beforeEach(async () => {
      people = await world.open();
      outside.says("sent");
      outside.setPublishing(true);
      const { ada } = people;
      hook = await value(ada.actions.addChannel("webhook", "Hook"));
      await outside.connect(hook);
      await all();
    });
    const all = () =>
      Promise.all(Object.values(people).map((page) => page.catchUp()));

    /** Bo's post, which Eli has approved. */
    async function approved(...to: DestinationChoice[]): Promise<string> {
      const { bo } = people;
      const { postId, madeOn } = await value(
        bo.actions.createPost({
          ...{ title: "Gulls", status: "DRAFT" },
          destinations: to.map(({ text: _, ...one }) => one),
        }),
      );
      const text = { slug: "gulls", body: "The gulls are back." };
      await value(bo.actions.editPost(postId, text, madeOn));
      const seen = seenIn(bo.post(postId).state);
      await value(bo.actions.setDestinations(postId, to, seen));
      await again(postId);
      return postId;
    }
    /** Has it reviewed and approved. */
    async function again(postId: string) {
      const { bo, eli } = people;
      const seen = seenIn(bo.post(postId).state);
      await value(bo.actions.submit(postId, seen));
      await all();
      await value(eli.actions.approve(eli.post(postId)));
    }
    async function published(...to: DestinationChoice[]): Promise<string> {
      const postId = await approved(...to);
      await value(people.eli.actions.publishNow(postId));
      await outside.settle();
      return postId;
    }
    const deliveryOf = (page: TestPage, postId: string, channelId: string) =>
      page
        .post(postId)
        .state.deliveries.find((one) => one.channelId === channelId);
    const atOf = (postId: string, channelId: string) =>
      deliveryOf(people.eli, postId, channelId)!.at;
    async function known(
      postId: string,
      channelId: string,
    ): Promise<KnownPlace> {
      const { places } = await value(people.eli.actions.knownPlaces(postId));
      return places.find((one) => one.channelId === channelId)!;
    }

    it("a place that nobody knows of waits for a person, who says that it is there", async () => {
      outside.says("unclear");
      const id = await published(place(hook, "POST"));
      const { bo, eli } = people;
      expect(await known(id, hook)).toMatchObject({
        ...{ status: "UNCLEAR", at: atOf(id, hook), canRetry: true },
        ...{ canConfirm: true, canSkip: true, needsLink: false },
        stillWaiting: null,
      });
      expect(eli.post(id).mayBeOut).toMatchObject([
        { channelId: hook, state: "UNCLEAR" },
      ]);
      // It is for editors, and nothing has changed after a no.
      expect((await refusal(bo.actions.knownPlaces(id))).code).toBe(
        "FORBIDDEN",
      );
      const no = bo.actions.confirmSent(id, hook, atOf(id, hook));
      expect((await refusal(no)).code).toBe("FORBIDDEN");
      await value(eli.actions.confirmSent(id, hook, atOf(id, hook)));
      expect(eli.post(id).state.status).toBe("PUBLISHED");
    });

    it("a decision is about what somebody has seen, and counts once", async () => {
      outside.says("unclear");
      const id = await published(place(hook, "POST"));
      const { ada, eli } = people;
      const seen = atOf(id, hook);
      outside.says("sent");
      const before = outside.arrived().length;
      await Promise.all([
        eli.actions.sendAgain(id, hook, seen),
        ada.actions.sendAgain(id, hook, seen),
      ]);
      await outside.settle();
      expect(outside.arrived()).toHaveLength(before + 1);
      expect(deliveryOf(eli, id, hook)?.status).toBe("SENT");
      const late = await refusal(eli.actions.skip(id, hook, seen));
      expect(["CONFLICT", "REFUSED"]).toContain(late.code);
    });

    it("a post that may be out says so to whoever approves it again, and asks before it goes there", async () => {
      outside.says("unclear");
      const id = await published(place(hook, "POST"));
      const { bo, eli } = people;
      const count = outside.arrived().length;
      await value(eli.actions.skip(id, hook, atOf(id, hook)));
      await all();
      expect(bo.post(id).state.status).toBe("DRAFT");
      expect(bo.post(id).state.returnReason).toMatch(/may be out/);
      outside.says("sent");
      const seen = seenIn(bo.post(id).state);
      await value(bo.actions.submit(id, seen));
      await all();
      // Somebody who hasn't had it on their screen can't say yes to it.
      const unaware = { ...eli.post(id), mayBeOut: [] };
      const no = await refusal(eli.actions.approve(unaware));
      expect(no.code).toBe("REFUSED");
      expect(no.message).toMatch(/may be out already/);
      await value(eli.actions.approve(eli.post(id)));
      await all();
      expect(eli.post(id).state.status).toBe("APPROVED");
      expect(eli.post(id).mayBeOut).toMatchObject([
        { channelId: hook, state: "UNCLEAR" },
      ]);
      await value(eli.actions.publishNow(id));
      await outside.settle();
      expect(deliveryOf(eli, id, hook)?.status).toBe("UNCLEAR");
      expect(outside.arrived()).toHaveLength(count);
      await value(eli.actions.sendAgain(id, hook, atOf(id, hook)));
      await outside.settle();
      expect(deliveryOf(eli, id, hook)?.status).toBe("SENT");
      expect(outside.arrived()).toHaveLength(count + 1);
    });

    it("what was refused can be sent again or left out, and may not be out", async () => {
      outside.says("refused");
      const id = await published(place(hook, "POST"));
      const { eli } = people;
      expect(await known(id, hook)).toMatchObject({
        ...{ status: "FAILED", canRetry: true, canSkip: true },
      });
      expect(eli.post(id).mayBeOut).toEqual([]);
      await value(eli.actions.skip(id, hook, atOf(id, hook)));
      expect(eli.post(id).state.status).toBe("DRAFT");
    });

    it("a post by hand hands over what was approved, and its link lets the teaser go", async () => {
      const { ada, eli } = people;
      const page = "https://daily.example";
      const letter = await value(
        ada.actions.addChannel("substack", "Letter", page),
      );
      await all();
      const id = await published(
        place(letter, "MAIN"),
        place(hook, "TEASER", "Read {link}"),
      );
      const it = await known(id, letter);
      expect(it).toMatchObject({ status: "NEEDS_ACTION", needsLink: true });
      expect(it.steps.length).toBeGreaterThan(0);
      expect(it.copy).toMatchObject({ title: "Gulls" });
      expect(it.copy?.text).toContain("The gulls are back.");
      const save = (url: string, hasOpened?: boolean) =>
        eli.actions.saveLink(id, letter, atOf(id, letter), { url, hasOpened });
      const none = eli.actions.confirmSent(id, letter, atOf(id, letter));
      expect((await refusal(none)).code).toBe("LINK_NEEDED");
      const wrong = "https://elsewhere.example/p/gulls";
      expect((await refusal(save(wrong))).code).toBe("LINK");
      const url = `${page}/p/gulls-for-subscribers`;
      expect((await refusal(save(url))).code).toBe("LINK_UNSURE");
      await value(save(url, true));
      await outside.settle();
      expect(outside.arrived().at(-1)?.text).toBe(`Read ${url}`);
    });

    it("an article is taken off the blog once, and its page says so", async () => {
      const id = await published(place("blog", "MAIN"));
      const { bo, eli } = people;
      expect(eli.post(id).mayBeOut).toMatchObject([
        { channelId: "blog", state: "SENT" },
      ]);
      const no = await refusal(bo.actions.takeOffBlog(id));
      expect(no.code).toBe("FORBIDDEN");
      outside.setPublishing(false);
      await value(eli.actions.takeOffBlog(id));
      await all();
      expect(eli.post(id).state.offBlogAt).not.toBeNull();
      expect(bo.post(id).mayBeOut).toEqual([]);
      expect(await refusal(eli.actions.takeOffBlog(id))).toEqual({
        ...{ code: "REFUSED", message: "The post isn’t on the blog." },
      });
    });

    it("nothing is sent while publishing is off, and all are told why", async () => {
      outside.says("refused");
      const id = await published(place(hook, "POST"));
      const { bo, eli } = people;
      expect((await value(bo.actions.publishing())).troubles).toEqual([]);
      outside.setPublishing(false);
      expect((await value(bo.actions.publishing())).troubles).toMatchObject([
        expect.stringMatching(/^Publishing is turned off/),
      ]);
      const again = eli.actions.sendAgain(id, hook, atOf(id, hook));
      expect((await refusal(again)).code).toBe("PUBLISHING_OFF");
      // What went out after a backup only people can know.
      await value(eli.actions.confirmSent(id, hook, atOf(id, hook)));
    });

    it("an address that somebody had before is taken only on purpose", async () => {
      const { ada, eli } = people;
      const slug = await world.usedBefore!();
      const change = () => ada.ready().publication.state.slug;
      const was = change();
      const no = await refusal(ada.actions.updateSettings({ slug }));
      expect(no.code).toBe("USED_BEFORE");
      expect(change()).toBe(was);
      const plan = { settings: { slug, timezone: "Europe/Paris" } };
      const planned = await refusal(ada.actions.replan(plan, []));
      expect(planned.code).toBe("USED_BEFORE");
      const takeOver = { takeOver: true };
      const forbidden = eli.actions.updateSettings({ slug }, takeOver);
      expect((await refusal(forbidden)).code).toBe("FORBIDDEN");
      await value(ada.actions.updateSettings({ slug }, takeOver));
      expect(change()).toBe(slug);
    });

    it("the same, together with another time zone", async () => {
      const { ada } = people;
      const slug = await world.usedBefore!();
      const plan = { settings: { slug, timezone: "Europe/Paris" } };
      await value(ada.actions.replan(plan, [], { takeOver: true }));
      expect(ada.ready().publication.state).toMatchObject(plan.settings);
    });

    it("a website of one's own is for admins, and its secret is told once", async () => {
      const { ada, eli, bo } = people;
      const address = "https://news.example/{slug}";
      const refreshUrl = "https://news.example/api/masthead";
      const none = { address: null, refreshUrl: null };
      expect(await value(bo.actions.site())).toMatchObject(none);
      const by = eli.actions.setSite({ address, refreshUrl });
      expect((await refusal(by)).code).toBe("FORBIDDEN");
      const bad = [
        [{ address: "https://news.example", refreshUrl }, "SITE_ADDRESS"],
        [{ address, refreshUrl: "http://news.example" }, "REFRESH_URL"],
      ] as const;
      for (const [choice, code] of bad) {
        expect(await refusal(ada.actions.setSite(choice))).toMatchObject({
          ...{ code, message: expect.stringMatching(/https:/) as string },
        });
      }
      expect(await value(ada.actions.site())).toMatchObject(none);
      const made = await value(ada.actions.setSite({ address, refreshUrl }));
      expect(made.secret).toMatch(/\S{8}/);
      expect(ada.ready().blogAddress).toBe("https://news.example/");
      // The same once more calls the site again, and keeps the secret.
      const same = await value(ada.actions.setSite({ address, refreshUrl }));
      expect(same).toMatchObject({ secret: null, hasSecret: true });
      const other = await value(
        ada.actions.setSite({ address, refreshUrl }, { newSecret: true }),
      );
      expect(other.secret).toMatch(/\S{8}/);
      expect(other.secret).not.toBe(made.secret);
      expect(await value(eli.actions.site())).toMatchObject({
        ...{ address, refreshUrl: null, hasSecret: null },
      });
      await value(ada.actions.setSite(none));
      expect(await value(ada.actions.site())).toMatchObject(none);
    });
  });
}
