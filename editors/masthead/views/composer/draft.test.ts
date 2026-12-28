import { seenIn, stepSeen } from "../../lib/revision.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fingerprint } from "../../../../document-models/post/fingerprint.js";
import { sampleNewsroom, type Person } from "../../dev/sample.js";
import type { PostDoc } from "../../lib/newsroom.js";
import type { MemoryNewsroom } from "../../lib/memory-newsroom.js";
import { LIMITS, WHAT_TO_DO } from "../../../../lib/limits.js";
import { createDraft, type Draft, type Kept } from "./draft.js";
import { holds } from "./fields.js";
import { newWordsIn, type News } from "./news.js";
import { rewriteOf, withRewrite } from "./refused.js";
import { asTyped } from "./typed.js";

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2027-01-12T09:00:00Z") }));
afterEach(() => vi.useRealTimers());

/** Takes a place out, as the page does it. */
const takeOut = ({ draft, desk }: Pick<Writer, "draft" | "desk">, id: string) =>
  draft.change(
    (revision) =>
      desk.snapshot().actions.removeDestination(draft.postId, id, revision),
    { takesAway: `text:${id}` },
  );

const newWords = (one: News) => (one.what === "words" ? newWordsIn(one) : null);

type Writer = ReturnType<typeof writer>;

/** Somebody with the post open, on a device that keeps what isn't saved. */
function writer(newsroom: MemoryNewsroom, who: Person, postId = "kettle") {
  const desk = newsroom.deskOf(who);
  const device = { kept: null as Kept | null };
  const open = () => {
    const draft = createDraft({
      postId,
      ready: () => desk.snapshot(),
      keep(kept) {
        device.kept = kept && structuredClone(kept);
        return true;
      },
    });
    desk.subscribe(() => draft.look());
    return draft;
  };
  return {
    desk,
    device,
    open,
    draft: open(),
    /** The page is gone, and a new one opens on the same device. */
    crash() {
      const { kept } = device;
      this.draft.close();
      this.draft = open();
      return kept ? this.draft.takeIn(kept) : Promise.resolve();
    },
  };
}

const settled = () => vi.advanceTimersByTimeAsync(20_000);
const stored = (newsroom: MemoryNewsroom, id = "kettle") =>
  newsroom.snapshot().posts.find((post) => post.id === id)!;
const show = (draft: Draft) => draft.view();
/** A post in review as the page has measured it, with one's own words in it. */
const onScreen = (draft: Draft) => asTyped(draft.view(), "dario");
/** Approve, pressed by somebody who has read all that is on their screen. */
const judge = (
  draft: Draft,
  task: Parameters<Draft["judge"]>[1],
  read = onScreen(draft),
) => draft.judge(read, task);

function two(delay = 40) {
  const newsroom = sampleNewsroom({ delay });
  return {
    newsroom,
    noor: writer(newsroom, "noor"),
    dario: writer(newsroom, "dario"),
  };
}

describe("saving", () => {
  it("saves shortly after the typing stops, and says so", async () => {
    const { newsroom, noor } = two();
    const { body } = stored(newsroom).state;
    noor.draft.write("body", `${body} More.`);
    expect(show(noor.draft).saving.is).toBe("waiting");
    expect(stored(newsroom).state.body).toBe(body);
    await vi.advanceTimersByTimeAsync(820);
    expect(show(noor.draft).saving.is).toBe("saving");
    await settled();
    expect(show(noor.draft).saving.is).toBe("saved");
    expect(stored(newsroom).state.body).toBe(`${body} More.`);
  });

  it("doesn't wait forever for somebody who never stops", async () => {
    const { newsroom, noor } = two();
    for (let second = 0; second < 30; second++) {
      noor.draft.write("title", `Title ${second}`);
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(stored(newsroom).state.title).toMatch(/^Title \d+/);
  });

  it("saves every kind of text by its own way", async () => {
    const { newsroom, noor } = two();
    const alt = `alt:${stored(newsroom).state.media[0].id}` as const;
    noor.draft.write("title", "No screws");
    noor.draft.write("slug", "no-screws");
    noor.draft.write("tags", "kettle, repair, ");
    noor.draft.write("text:x", "Now on X {link}");
    noor.draft.write(alt, "Steam");
    noor.draft.write("brief", "Ask a maker");
    void noor.draft.flush();
    await settled();
    const { state } = stored(newsroom);
    expect(state).toMatchObject({
      title: "No screws",
      slug: "no-screws",
      tags: ["kettle", "repair"],
      brief: "Ask a maker",
    });
    expect(state.media[0].alt).toBe("Steam");
    expect(state.destinations.find((one) => one.channelId === "x")?.text).toBe(
      "Now on X {link}",
    );
    // What was typed stays as it was typed.
    expect(show(noor.draft).words.tags).toBe("kettle, repair, ");
    expect(show(noor.draft).saving.is).toBe("saved");
  });

  it("keeps the rest going if one text is too long for the server", async () => {
    const { newsroom, noor } = two();
    noor.draft.write("title", "x".repeat(LIMITS.title + 1));
    noor.draft.write("excerpt", "Short enough");
    await settled();
    expect(stored(newsroom).state.excerpt).toBe("Short enough");
    const { saving, refused } = show(noor.draft);
    expect(saving).toMatchObject({ is: "unsaved", why: { code: "INVALID" } });
    expect(refused.get("title")?.message).toBe(WHAT_TO_DO.title);
    noor.draft.write("title", "Shorter");
    await settled();
    expect(stored(newsroom).state.title).toBe("Shorter");
    expect(show(noor.draft).saving.is).toBe("saved");
  });

  it("keeps the rest going if one text is refused, and says why", async () => {
    const { newsroom, noor } = two();
    noor.draft.write("slug", "Not An Address");
    noor.draft.write("title", "Fine");
    await settled();
    expect(stored(newsroom).state.title).toBe("Fine");
    const { saving, refused } = show(noor.draft);
    expect(saving).toMatchObject({ is: "unsaved" });
    expect(refused.get("slug")?.message).toMatch(/lowercase letters/);
    noor.draft.write("slug", "an-address");
    await settled();
    expect(stored(newsroom).state.slug).toBe("an-address");
    expect(show(noor.draft).saving.is).toBe("saved");
  });
});

describe("offline", () => {
  it("keeps the words on the device until the server has them", async () => {
    const { newsroom, noor } = two();
    noor.desk.setOnline(false);
    noor.draft.write("title", "Written on a train");
    expect(noor.device.kept?.mine.title).toBe("Written on a train");
    await settled();
    expect(show(noor.draft).saving).toMatchObject({
      is: "unsaved",
      why: { code: "OFFLINE" },
    });
    expect(noor.device.kept).not.toBeNull();
    noor.desk.setOnline(true);
    noor.draft.retry();
    await settled();
    expect(stored(newsroom).state.title).toBe("Written on a train");
    expect(noor.device.kept).toBeNull();
  });

  it("offers them after a crash, and joins them with what came since", async () => {
    const { newsroom, noor, dario } = two();
    const { body } = stored(newsroom).state;
    noor.desk.setOnline(false);
    noor.draft.write("body", `${body}\n\nFrom the train.`);
    noor.draft.write("title", "Noor’s title");
    const { kept } = noor.device;
    noor.draft.close();
    dario.draft.write("title", "Dario’s title");
    dario.draft.write("body", `From Dario.\n\n${body}`);
    await settled();

    noor.desk.setOnline(true);
    const again = noor.open();
    expect(again.stillNew(kept!)).toEqual(["title", "body"]);
    await Promise.all([again.takeIn(kept!), settled()]);
    const { words, clashes } = show(again);
    expect(words.body).toBe(`From Dario.\n\n${body}\n\nFrom the train.`);
    expect(clashes.get("title")?.clashes).toMatchObject([
      { mine: "Noor’s title", theirs: "Dario’s title" },
    ]);
    expect(stored(newsroom).state.body).toBe(words.body);
  });

  it("offers nothing that arrived although the answer didn't", async () => {
    const { newsroom, noor } = two();
    noor.draft.write("title", "Arrived");
    await vi.advanceTimersByTimeAsync(830);
    const { kept } = noor.device;
    noor.draft.close();
    await settled();
    expect(stored(newsroom).state.title).toBe("Arrived");
    expect(noor.open().stillNew(kept!)).toEqual([]);
  });
});

describe("an answer that got lost", () => {
  it("is no reason to have the words twice, or a conflict with oneself", async () => {
    const newsroom = sampleNewsroom({ delay: 40 });
    const desk = newsroom.deskOf("noor");
    let isLosing = true;
    const draft = createDraft({
      postId: "kettle",
      keep: () => true,
      ready() {
        const now = desk.snapshot();
        const editPost: typeof now.actions.editPost = async (...input) => {
          const answer = await now.actions.editPost(...input);
          if (!isLosing) return answer;
          const message = "Something went wrong.";
          return { ok: false, error: { code: "FAILED", message } };
        };
        return { ...now, actions: { ...now.actions, editPost } };
      },
    });
    const { body } = stored(newsroom).state;
    draft.write("body", `${body}\n\nA new`);
    draft.write("title", "A new");
    await vi.advanceTimersByTimeAsync(820);
    draft.write("body", `${body}\n\nA new paragraph.`);
    draft.write("title", "A new title");
    await vi.advanceTimersByTimeAsync(30);
    expect(stored(newsroom).state.title).toBe("A new");
    expect(show(draft)).toMatchObject({
      saving: { is: "unsaved", why: { code: "FAILED" } },
      words: { title: "A new title" },
    });
    expect(show(draft).clashes.size).toBe(0);
    isLosing = false;
    await settled();
    expect(show(draft)).toMatchObject({ saving: { is: "saved" }, news: [] });
    expect(stored(newsroom).state).toMatchObject({
      title: "A new title",
      body: `${body}\n\nA new paragraph.`,
    });
  });
});

describe("two people", () => {
  it("join what fits, and each sees whose change came in", async () => {
    const { newsroom, noor, dario } = two();
    const { body } = stored(newsroom).state;
    noor.draft.write("title", "Noor’s title");
    dario.draft.write("body", `${body}\n\nDario’s end.`);
    dario.draft.write("text:x", "Dario’s teaser {link}");
    await settled();
    for (const { draft } of [noor, dario]) {
      expect(show(draft).words).toMatchObject({
        title: "Noor’s title",
        body: `${body}\n\nDario’s end.`,
        "text:x": "Dario’s teaser {link}",
      });
      expect(show(draft).saving.is).toBe("saved");
    }
    expect(show(noor.draft).news).toMatchObject([
      { what: "words", field: "body", by: ["dario"] },
      { what: "words", field: "text:x", by: ["dario"] },
    ]);
    noor.draft.read();
    expect(show(noor.draft).news).toEqual([]);
  });

  it("choose between two versions of the same words, and can go back", async () => {
    const { newsroom, noor, dario } = two();
    noor.draft.write("title", "Noor’s");
    dario.draft.write("title", "Dario’s");
    await settled();
    const [late, early] =
      stored(newsroom).state.title === "Dario’s"
        ? [noor, dario]
        : [dario, noor];
    const theirs = show(early.draft).words.title!;
    const mine = show(late.draft).words.title!;
    expect(new Set([mine, theirs]).size).toBe(2);
    expect(show(late.draft).saving.is).toBe("clash");
    expect(late.device.kept?.mine.title).toBe(mine);
    const [clash] = show(late.draft).clashes.get("title")!.clashes;
    const back = late.draft.settle("title", clash, "theirs")!;
    expect(show(late.draft).words.title).toBe(theirs);
    expect(late.device.kept).toBeNull();
    back();
    expect(show(late.draft).clashes.has("title")).toBe(true);
    late.draft.settle("title", clash, "mine");
    await settled();
    expect(stored(newsroom).state.title).toBe(mine);
    expect(show(early.draft).words.title).toBe(mine);
  });

  it("don't take out a place whose text they haven't seen", async () => {
    const { newsroom, noor, dario } = two();
    dario.draft.write("text:x", "New words that Noor hasn’t seen {link}");
    void dario.draft.flush();
    const out = takeOut(noor, "x");
    await settled();
    expect(await out).toMatchObject({ ok: false, error: { code: "REFUSED" } });
    expect(show(noor.draft).words["text:x"]).toMatch(/^New words/);
    const again = takeOut(noor, "x");
    await settled();
    expect((await again).ok).toBe(true);
    const { destinations } = stored(newsroom).state;
    expect(destinations.some((one) => one.channelId === "x")).toBe(false);
  });

  it("don't lose the text for a place that a colleague takes out", async () => {
    const { noor, dario } = two();
    dario.draft.write("text:x", "Words for X that nobody else has {link}");
    void takeOut(noor, "x");
    await settled();
    expect(show(dario.draft).words["text:x"]).toBeUndefined();
    expect(show(dario.draft).leftovers).toMatchObject([
      { field: "text:x", text: "Words for X that nobody else has {link}" },
    ]);
    expect(dario.device.kept?.leftovers).toHaveLength(1);
    dario.draft.drop("text:x");
    expect(dario.device.kept).toBeNull();
  });
});

describe("an approved post", () => {
  it("asks before a change takes the approval back", async () => {
    const newsroom = sampleNewsroom({ delay: 20 });
    const { draft, device } = writer(newsroom, "noor", "sewing");
    const { title } = stored(newsroom, "sewing").state;
    draft.write("title", "Oops");
    await settled();
    expect(show(draft).saving.is).toBe("held");
    expect(stored(newsroom, "sewing").state.status).toBe("APPROVED");
    expect(device.kept?.mine.title).toBe("Oops");
    const back = draft.revert();
    expect(show(draft)).toMatchObject({
      words: { title },
      saving: { is: "saved" },
    });
    back();
    draft.consent();
    await settled();
    expect(stored(newsroom, "sewing").state).toMatchObject({
      status: "IN_REVIEW",
      title: "Oops",
    });
  });

  it("saves the brief without asking, as no approval covers it", async () => {
    const newsroom = sampleNewsroom({ delay: 20 });
    const { draft } = writer(newsroom, "noor", "sewing");
    draft.write("brief", "Call the factory");
    await settled();
    expect(stored(newsroom, "sewing").state).toMatchObject({
      status: "APPROVED",
      brief: "Call the factory",
    });
  });

  it("puts words aside that came too late for a post on its way", async () => {
    const newsroom = sampleNewsroom({ delay: 20 });
    const { draft, desk } = writer(newsroom, "noor", "sewing");
    draft.write("title", "Too late");
    void desk.snapshot().actions.publishNow("sewing");
    await vi.advanceTimersByTimeAsync(100);
    newsroom.tick();
    expect(stored(newsroom, "sewing").state.status).toBe("PUBLISHING");
    expect(show(draft).leftovers).toMatchObject([
      { field: "title", text: "Too late", why: "locked" },
    ]);
    expect(show(draft).words.title).not.toBe("Too late");
  });
});

describe("an approval that lands meanwhile", () => {
  /** Dario approves what is there, however slow Noor's page is. */
  const approve = ({ desk }: Writer, newsroom: MemoryNewsroom) =>
    desk.snapshot().actions.approve(stored(newsroom));

  it("isn't taken back by a save that was on its way", async () => {
    const { newsroom, noor, dario } = two(200);
    void approve(dario, newsroom);
    await vi.advanceTimersByTimeAsync(100);
    // It is sent to a post in review, and arrives at an approved one.
    noor.draft.write("title", "Typed before the approval");
    void noor.draft.flush();
    await settled();
    expect(stored(newsroom).state.status).toBe("APPROVED");
    expect(show(noor.draft)).toMatchObject({
      saving: { is: "held" },
      words: { title: "Typed before the approval" },
    });
    noor.draft.consent();
    await settled();
    expect(stored(newsroom).state).toMatchObject({
      status: "IN_REVIEW",
      title: "Typed before the approval",
    });
  });

  it("isn't taken back by a change that waited for its turn", async () => {
    const { newsroom, noor, dario } = two(200);
    const { actions } = noor.desk.snapshot();
    const cover = () =>
      noor.draft.change(({ seenReviews }) =>
        actions.setCover("kettle", null, seenReviews),
      );
    noor.draft.saw(show(noor.draft));
    noor.draft.write("brief", "Goes first");
    void noor.draft.flush();
    void approve(dario, newsroom);
    const waiting = cover();
    await settled();
    expect(await waiting).toMatchObject({
      ok: false,
      error: { code: "REFUSED", message: /has just been approved/ },
    });
    expect(stored(newsroom).state.status).toBe("APPROVED");
    // Now that it is on the screen, the page has asked before.
    noor.draft.saw(show(noor.draft));
    const again = cover();
    await settled();
    expect((await again).ok).toBe(true);
    expect(stored(newsroom).state.status).toBe("IN_REVIEW");
  });

  it("isn't agreed to with the question about an older one", async () => {
    const newsroom = sampleNewsroom({ delay: 20 });
    const { draft, desk } = writer(newsroom, "noor", "sewing");
    draft.write("title", "Mine");
    draft.saw(show(draft));
    const before = stored(newsroom, "sewing").state.approvedAt;
    const { actions } = desk.snapshot();
    const dario = newsroom.deskOf("dario").snapshot().actions;
    void actions
      .withdraw("sewing", stepSeen(stored(newsroom, "sewing").state))
      .then(() =>
        actions.submit("sewing", seenIn(stored(newsroom, "sewing").state)),
      )
      .then(() => dario.approve(stored(newsroom, "sewing")));
    await vi.advanceTimersByTimeAsync(200);
    const { status, approvedAt } = stored(newsroom, "sewing").state;
    expect(status).toBe("APPROVED");
    expect(approvedAt).not.toBe(before);
    // The question on the screen is still the one about the first approval.
    draft.consent();
    await settled();
    expect(stored(newsroom, "sewing").state.status).toBe("APPROVED");
    expect(show(draft).saving.is).toBe("held");
  });
});

describe("changes that aren't words", () => {
  it("are made on the text that is saved, one after another", async () => {
    const { newsroom, noor } = two();
    const { actions } = noor.desk.snapshot();
    noor.draft.write("title", "First this");
    const file = new File(["film"], "film.mp4", { type: "video/mp4" });
    const uploaded = noor.draft.change(() =>
      actions.addMedia("kettle", file, { alt: "A film", aiGenerated: false }),
    );
    noor.draft.write("title", "First this, then that");
    await settled();
    expect((await uploaded).ok).toBe(true);
    expect(stored(newsroom).state.title).toBe("First this, then that");
    expect(show(noor.draft)).toMatchObject({
      saving: { is: "saved" },
      news: [],
    });
  });

  it("are made again on the newer post after a conflict", async () => {
    const { newsroom, noor, dario } = two();
    const { actions } = noor.desk.snapshot();
    dario.draft.write("title", "Dario’s");
    void dario.draft.flush();
    const added = noor.draft.change((revision, { state }) =>
      actions.setDestinations(
        "kettle",
        [
          ...state.destinations.map(({ channelId, role, delayMinutes }) => ({
            channelId,
            role,
            delayMinutes,
          })),
          { channelId: "bluesky", role: "TEASER", delayMinutes: 5 },
        ],
        revision,
      ),
    );
    await settled();
    expect((await added).ok).toBe(true);
    const { title, destinations } = stored(newsroom).state;
    expect(title).toBe("Dario’s");
    expect(destinations.some((one) => one.channelId === "bluesky")).toBe(true);
    expect(show(noor.draft).words["text:bluesky"]).toBe("");
  });
});

describe("a review that somebody asks for", () => {
  const ask = ({ draft, desk }: Writer) =>
    draft.submit((on) => desk.snapshot().actions.submit("zip", on));
  const pair = () => {
    const newsroom = sampleNewsroom({ delay: 40 });
    const mika = writer(newsroom, "mika", "zip");
    return { newsroom, mika, noor: writer(newsroom, "noor", "zip") };
  };

  it("is for one’s own last words, too", async () => {
    const { newsroom, mika } = pair();
    mika.draft.write("excerpt", "The last words");
    mika.draft.saw(show(mika.draft));
    const asked = ask(mika);
    await settled();
    expect((await asked).ok).toBe(true);
    expect(stored(newsroom, "zip").state).toMatchObject({
      ...{ status: "IN_REVIEW", excerpt: "The last words" },
    });
  });

  it("isn’t for words that weren’t on the screen", async () => {
    const { newsroom, mika, noor } = pair();
    mika.draft.saw(show(mika.draft));
    noor.draft.write("excerpt", "By Noor");
    await settled();
    // They are here by now, but not drawn yet.
    const asked = ask(mika);
    await settled();
    expect(await asked).toMatchObject({ error: { code: "REFUSED" } });
    expect(stored(newsroom, "zip").state.status).toBe("DRAFT");
    mika.draft.saw(show(mika.draft));
    const again = ask(mika);
    await settled();
    expect((await again).ok).toBe(true);
  });

  it("isn’t for a delay that wasn’t, either", async () => {
    const { newsroom, mika, noor } = pair();
    mika.draft.saw(show(mika.draft));
    const { state } = stored(newsroom, "zip");
    const later = state.destinations.map(({ channelId, role }) => ({
      ...{ channelId, role, delayMinutes: 45 },
    }));
    void noor.desk
      .snapshot()
      .actions.setDestinations("zip", later, seenIn(state));
    await settled();
    const asked = ask(mika);
    await settled();
    expect(await asked).toMatchObject({ error: { code: "REFUSED" } });
    expect(stored(newsroom, "zip").state.status).toBe("DRAFT");
  });
});

describe("a verdict", () => {
  it("saves first, and is about the text on the screen", async () => {
    const { newsroom, noor, dario } = two();
    noor.draft.write("title", "Noor’s last word");
    await settled();
    const read = judge(dario.draft, (post) =>
      dario.desk.snapshot().actions.approve(post),
    );
    await settled();
    // Dario hasn't seen the new title yet.
    expect(await read).toMatchObject({ ok: false, error: { code: "REFUSED" } });
    dario.draft.read();
    const again = judge(dario.draft, (post) => {
      expect(fingerprint(post.state)).toBe(fingerprint(stored(newsroom).state));
      return dario.desk.snapshot().actions.approve(post);
    });
    await settled();
    expect((await again).ok).toBe(true);
  });

  it("isn't given on words that came in after it was pressed", async () => {
    const { newsroom, noor, dario } = two();
    const seen = fingerprint(stored(newsroom).state);
    noor.draft.write("body", "Something that nobody has read.");
    void noor.draft.flush();
    await vi.advanceTimersByTimeAsync(5);
    // On Dario's screen is the old text when he presses.
    const signed: string[] = [];
    const read = judge(dario.draft, (post) => {
      signed.push(fingerprint(post.state));
      return dario.desk.snapshot().actions.approve(post);
    });
    await settled();
    expect(await read).toMatchObject({ ok: false });
    expect(signed.every((hash) => hash === seen)).toBe(true);
    expect(stored(newsroom).state.status).toBe("IN_REVIEW");
  });

  it("isn't taken back by a press that was meant for the post before it", async () => {
    const { newsroom, noor, dario } = two();
    const { actions } = noor.desk.snapshot();
    // Noor's press has to wait, and Dario approves meanwhile.
    void noor.draft.change(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      return actions.comment("kettle", "Again?");
    });
    const pressed = noor.draft.step(() =>
      actions.resubmit("kettle", stepSeen(stored(newsroom).state)),
    );
    const approved = judge(dario.draft, (post) =>
      dario.desk.snapshot().actions.approve(post),
    );
    await settled();
    expect(await approved).toEqual({ ok: true, value: "approved" });
    expect(await pressed).toMatchObject({ ok: false });
    expect(stored(newsroom).state.status).toBe("APPROVED");
  });

  it("isn't given while something isn't saved", async () => {
    const { dario } = two();
    dario.desk.setOnline(false);
    dario.draft.write("title", "Not saved");
    const judged = judge(dario.draft, () => {
      throw new Error("It must not come to this.");
    });
    await settled();
    expect(await judged).toMatchObject({
      ok: false,
      error: { code: "OFFLINE" },
    });
  });

  describe("counts only for what the page had measured as read", () => {
    const READ_FIRST = {
      ...{ ok: false },
      error: {
        code: "REFUSED",
        message: expect.stringMatching(/Read/) as string,
      },
    };
    /** Presses Approve, with the screen as it was before `change`. */
    async function pressAfter(
      { newsroom, dario }: ReturnType<typeof two>,
      change: () => unknown,
      wait = 0,
    ) {
      const read = onScreen(dario.draft);
      await change();
      if (wait > 0) await vi.advanceTimersByTimeAsync(wait);
      // All that others have changed is known, but the page hasn't measured it.
      dario.draft.read();
      const task = vi.fn((post: PostDoc) =>
        dario.desk.snapshot().actions.approve(post),
      );
      const pressed = judge(dario.draft, task, read);
      await settled();
      expect(await pressed).toMatchObject(READ_FIRST);
      expect(task).not.toHaveBeenCalled();
      expect(stored(newsroom).state.reviews).toEqual(read.state.reviews);
    }

    it("not for a text that was put in a moment ago", async () => {
      const all = two();
      const { draft } = all.dario;
      const { body = "" } = show(draft).words;
      await pressAfter(all, () => draft.replace("body", "A new text.", body));
    });

    it("not for such a text that is saved already", async () => {
      const all = two();
      const { draft } = all.dario;
      const { body = "" } = show(draft).words;
      const put = () => draft.replace("body", "A new text.", body);
      await pressAfter(all, put, 20_000);
    });

    it("not for what an Undo has just brought back", async () => {
      const all = two();
      const { draft } = all.dario;
      const { body = "" } = show(draft).words;
      const undo = draft.replace("body", "A new text.", body);
      await settled();
      await pressAfter(all, undo);
    });

    it("not for one's own words from another tab", async () => {
      const all = two();
      const other = writer(all.newsroom, "dario");
      const type = () => other.draft.write("title", "From the other tab");
      await pressAfter(all, type, 20_000);
    });

    it("not for a colleague's words that have just come in", async () => {
      const all = two();
      const type = () => all.noor.draft.write("excerpt", "Only now.");
      await pressAfter(all, type, 20_000);
    });

    it("not for a changed cover", async () => {
      const all = two();
      const { post } = show(all.dario.draft);
      const { coverId } = post.state;
      expect(coverId).not.toBeNull();
      const { draft, desk } = all.noor;
      const change = () =>
        void draft.change(() =>
          desk.snapshot().actions.setCover("kettle", null),
        );
      await pressAfter(all, change, 20_000);
    });

    it("not for words typed while it waits for a save", async () => {
      const { newsroom, dario } = two(500);
      dario.draft.write("title", "Read and typed");
      const task = vi.fn((post: PostDoc) =>
        dario.desk.snapshot().actions.approve(post),
      );
      const pressed = judge(dario.draft, task);
      await vi.advanceTimersByTimeAsync(100);
      dario.draft.write("title", "Typed after the press");
      await settled();
      expect(await pressed).toMatchObject(READ_FIRST);
      expect(task).not.toHaveBeenCalled();
      expect(stored(newsroom).state.status).toBe("IN_REVIEW");
    });

    it("not for a notice that comes in while it waits for a save", async () => {
      const newsroom = sampleNewsroom({ delay: 500 });
      const desk = newsroom.deskOf("dario");
      let mayBeOut: PostDoc["mayBeOut"] = [];
      const ready = () => {
        const now = desk.snapshot();
        const posts = now.posts.map((post) => ({ ...post, mayBeOut }));
        return { ...now, posts };
      };
      const draft = createDraft({ postId: "kettle", ready, keep: () => true });
      desk.subscribe(() => draft.look());
      draft.write("title", "My own word");
      const task = vi.fn(() =>
        Promise.resolve({ ok: true, value: "approved" } as const),
      );
      const pressed = judge(draft, task);
      mayBeOut = [
        { channelId: "bluesky", state: "UNCLEAR", at: null, url: null },
      ];
      await settled();
      expect(await pressed).toMatchObject(READ_FIRST);
      expect(task).not.toHaveBeenCalled();
      // Once it was on the screen, it can be approved.
      const again = judge(draft, task);
      await settled();
      expect(await again).toMatchObject({ ok: true });
    });
  });
});

/** The browser's own field: it knows the text that it was told, and no other. */
function fieldOf(draft: Draft, name: "title" | "body") {
  const field = { text: show(draft).words[name] ?? "", at: 0 };
  draft.subscribe(() => (field.text = show(draft).words[name] ?? ""));
  return {
    text: () => field.text,
    /** At the start, one after another. */
    type(more: string) {
      const { text: before, at } = field;
      field.text = before.slice(0, at) + more + before.slice(at);
      field.at += more.length;
      draft.write(name, field.text, before);
    },
  };
}

describe("a field that hears late of what has come in", () => {
  it("is told after a conflict, so the next key overwrites nobody", async () => {
    const { newsroom, noor, dario } = two(250);
    const { actions } = noor.desk.snapshot();
    const [mine, his] = [
      fieldOf(noor.draft, "body"),
      fieldOf(dario.draft, "body"),
    ];
    dario.draft.write("body", `${his.text()}\n\nDario’s paragraph.`);
    void dario.draft.flush();
    await vi.advanceTimersByTimeAsync(100);
    void noor.draft.change((on) =>
      actions.editDestination("kettle", "x", { delayMinutes: 45 }, on),
    );
    for (const key of "Noor types on. ") {
      mine.type(key);
      await vi.advanceTimersByTimeAsync(40);
    }
    await settled();
    const { body } = stored(newsroom).state;
    expect(body).toContain("Dario’s paragraph.");
    expect(body).toMatch(/^Noor types on\. /);
    expect([mine.text(), his.text()]).toEqual([body, body]);
  });

  it("joins a key that was pressed on an older text", async () => {
    const { newsroom, noor, dario } = two();
    const { body } = stored(newsroom).state;
    dario.draft.write("body", `${body}\n\nFrom Dario.`);
    await settled();
    // On Noor's screen is still the text without it.
    noor.draft.write("body", `Noor first. ${body}`, body);
    expect(show(noor.draft).words.body).toBe(
      `Noor first. ${body}\n\nFrom Dario.`,
    );
    await settled();
    expect(stored(newsroom).state.body).toBe(show(noor.draft).words.body);
  });

  it("asks if that key was in the paragraph that has changed", async () => {
    const { newsroom, noor, dario } = two();
    const { title } = stored(newsroom).state;
    dario.draft.write("title", "Dario’s title");
    await settled();
    noor.draft.write("title", `${title}!`, title);
    expect(show(noor.draft).clashes.get("title")?.clashes).toMatchObject([
      { mine: `${title}!`, theirs: "Dario’s title" },
    ]);
    expect(show(noor.draft).words.title).toBe(`${title}!`);
    await settled();
    expect(stored(newsroom).state.title).toBe("Dario’s title");
  });
});

describe("what others have changed", () => {
  it("is read as far as it was shown, and the rest stays", async () => {
    const { noor, dario } = two();
    const { body = "" } = show(noor.draft).words;
    noor.draft.write("body", `One. ${body}`);
    noor.draft.write("title", "Noor’s");
    await settled();
    dario.draft.saw(show(dario.draft));
    const { news } = show(dario.draft);
    expect(news.map(newWords)).toEqual([1, 1]);
    // It says the same once more, with more words.
    noor.draft.write("body", `One. Two three. ${body}`);
    await settled();
    expect(show(dario.draft).news.map(newWords)).toEqual([1, 3]);
    dario.draft.read(news);
    expect(show(dario.draft).news).toMatchObject([
      { field: "body", by: ["noor"], was: `One. ${body}` },
    ]);
    expect(show(dario.draft).news.map(newWords)).toEqual([2]);
    const judged = judge(dario.draft, (post) =>
      dario.desk.snapshot().actions.approve(post),
    );
    await settled();
    expect(await judged).toMatchObject({ ok: false });
    dario.draft.read(show(dario.draft).news);
    expect(show(dario.draft).news).toEqual([]);
  });

  it("is no news if it is as one had read it again", async () => {
    const { noor, dario } = two();
    const { title = "" } = show(noor.draft).words;
    noor.draft.write("title", "Another");
    await settled();
    expect(show(dario.draft).news).toHaveLength(1);
    noor.draft.write("title", title);
    await settled();
    expect(show(dario.draft).news).toEqual([]);
  });

  it("is told of a brief, too, that came in with one's own save", async () => {
    const { noor, dario } = two();
    dario.draft.write("brief", "From Dario");
    void dario.draft.flush();
    noor.draft.write("title", "Noor’s");
    void noor.draft.flush();
    await settled();
    expect(show(noor.draft).words.brief).toBe("From Dario");
    expect(show(noor.draft).news).toMatchObject([{ field: "brief" }]);
  });
});

describe("Undo", () => {
  it("of “Undo it” leaves what a colleague has written since", async () => {
    const newsroom = sampleNewsroom({ delay: 20 });
    const [noor, dario] = [
      writer(newsroom, "noor", "sewing"),
      writer(newsroom, "dario", "sewing"),
    ];
    const { body } = stored(newsroom, "sewing").state;
    noor.draft.write("body", `Noor’s start.\n\n${body}`);
    const back = noor.draft.revert();
    dario.draft.write("body", `${body}\n\nDario’s end.`);
    dario.draft.consent();
    await settled();
    back();
    await settled();
    expect(stored(newsroom, "sewing").state.body).toBe(
      `Noor’s start.\n\n${body}\n\nDario’s end.`,
    );
  });

  it("of a choice leaves what was typed since", async () => {
    const { newsroom, noor, dario } = two();
    const rest = stored(newsroom).state.body.replace(/^.*\n\n/, "");
    noor.draft.write("body", `Noor’s.\n\n${rest}`);
    void noor.draft.flush();
    await vi.advanceTimersByTimeAsync(10);
    dario.draft.write("body", `Dario’s.\n\n${rest}`);
    await settled();
    const [clash] = show(dario.draft).clashes.get("body")!.clashes;
    const back = dario.draft.settle("body", clash, "theirs")!;
    const { body = "" } = show(dario.draft).words;
    dario.draft.write("body", `${body}\n\nTyped after the choice.`);
    back();
    expect(show(dario.draft).words.body).toBe(
      `Dario’s.\n\n${rest}\n\nTyped after the choice.`,
    );
    expect(show(dario.draft).clashes.get("body")?.clashes).toMatchObject([
      { mine: "Dario’s.", theirs: "Noor’s." },
    ]);
    await settled();
    expect(stored(newsroom).state.body).toBe(`Noor’s.\n\n${rest}`);
  });
});

describe("a place that is to use the post’s text", () => {
  it("gets its own back with an Undo, also once that is saved", async () => {
    const { newsroom, noor, dario } = two();
    const own = show(noor.draft).words["text:x"]!;
    const back = noor.draft.replace("text:x", "", own);
    await settled();
    expect(show(dario.draft).words["text:x"]).toBe("");
    back();
    await settled();
    expect(show(dario.draft).words["text:x"]).toBe(own);
    // Dario has just changed it, and Noor's page hasn't drawn that yet.
    dario.draft.write("text:x", "Dario’s for X {link}");
    await settled();
    noor.draft.replace("text:x", "", own);
    expect(show(noor.draft).clashes.get("text:x")?.clashes).toMatchObject([
      { mine: "", theirs: "Dario’s for X {link}" },
    ]);
    expect(stored(newsroom).state.destinations).toContainEqual(
      expect.objectContaining({ text: "Dario’s for X {link}" }),
    );
  });
});

describe("Undo while the choice is being saved", () => {
  it("has the other version beside the text once it is overwritten", async () => {
    const { newsroom, noor, dario } = two(200);
    noor.draft.write("title", "Noor’s");
    void noor.draft.flush();
    await vi.advanceTimersByTimeAsync(10);
    dario.draft.write("title", "Dario’s");
    await settled();
    const [clash] = show(dario.draft).clashes.get("title")!.clashes;
    const back = dario.draft.settle("title", clash, "mine")!;
    void dario.draft.flush();
    await vi.advanceTimersByTimeAsync(50);
    back();
    await settled();
    expect(stored(newsroom).state.title).toBe("Dario’s");
    expect(show(dario.draft).leftovers).toEqual([
      { field: "title", text: "Noor’s", why: "undone" },
    ]);
  });
});

describe("words in a text", () => {
  it("are whole ones", () => {
    expect(holds("A new start.", "art")).toBe(false);
    expect(holds("A start for art.", "art")).toBe(true);
    expect(holds("(art)", "art")).toBe(true);
    expect(holds("Über", "ber")).toBe(false);
    expect(holds("", " ")).toBe(true);
  });
});

describe("places that have refused", () => {
  it("each keep what was rewritten for them", () => {
    const by = (text: string) => ({ text, mediaId: null, withoutMedia: false });
    let kept = withRewrite("", "x", by("For X"));
    kept = withRewrite(kept, "mastodon", by("M"));
    kept = withRewrite(kept, "mastodon", by("For Mastodon"));
    expect(rewriteOf(kept, "x")?.text).toBe("For X");
    kept = withRewrite(kept, "mastodon", null);
    expect(rewriteOf(kept, "x")?.text).toBe("For X");
    expect(rewriteOf(kept, "mastodon")).toBeNull();
    expect(withRewrite(kept, "x", null)).toBe("");
    expect(rewriteOf("{broken", "x")).toBeNull();
  });
});

describe("what the second look at saving has found", () => {
  it("takes a place out whose own text is held, without blaming anybody", async () => {
    const newsroom = sampleNewsroom({ delay: 40 });
    const noor = writer(newsroom, "noor", "sewing");
    noor.draft.write("text:x", "Not saved, as the post is approved {link}");
    noor.draft.saw(noor.draft.view());
    await settled();
    expect(show(noor.draft).saving.is).toBe("held");
    const taken = takeOut(noor, "x");
    await settled();
    expect(await taken).toMatchObject({ ok: true });
    const { state } = stored(newsroom, "sewing");
    expect(state.destinations.map(({ channelId }) => channelId)).not.toContain(
      "x",
    );
    // The words are still in sight.
    expect(show(noor.draft).leftovers).toMatchObject([
      { field: "text:x", why: "gone" },
    ]);
  });

  it("doesn't take the other version of a clash out along with it", async () => {
    const { newsroom, noor, dario } = two();
    noor.desk.setOnline(false);
    noor.draft.write("text:x", "Noor's own {link}");
    await settled();
    dario.draft.write("text:x", "Dario's, which is another {link}");
    await settled();
    noor.desk.setOnline(true);
    await settled();
    noor.draft.saw(noor.draft.view());
    expect(show(noor.draft).clashes.has("text:x")).toBe(true);
    const taken = takeOut(noor, "x");
    await settled();
    expect(await taken).toMatchObject({ ok: false });
    const { destinations } = stored(newsroom).state;
    expect(destinations.find((one) => one.channelId === "x")?.text).toBe(
      "Dario's, which is another {link}",
    );
  });

  it("still takes none out that a colleague has just changed", async () => {
    const { noor, dario } = two();
    noor.draft.saw(noor.draft.view());
    dario.draft.write("text:x", "Dario's {link}");
    await settled();
    const taken = takeOut(noor, "x");
    await settled();
    expect(await taken).toMatchObject({ ok: false });
  });

  it("doesn't save a paragraph twice if its answer got lost", async () => {
    const { newsroom, noor, dario } = two();
    const { body } = stored(newsroom).state;
    noor.draft.write("body", `${body}\n\nThanks for`);
    noor.desk.loseNextAnswer();
    await vi.advanceTimersByTimeAsync(900);
    expect(stored(newsroom).state.body).toMatch(/Thanks for$/);
    noor.draft.write("body", `${body}\n\nThanks for reading`);
    dario.draft.look();
    const now = stored(newsroom).state.body;
    dario.draft.write("body", now.replace("Turn a kettle", "Turn the kettle"));
    void dario.draft.flush();
    await settled();
    await settled();
    const text = stored(newsroom).state.body;
    expect(text).toMatch(/^Turn the kettle/);
    expect(text.match(/Thanks for/g)).toHaveLength(1);
    expect(text).toMatch(/Thanks for reading$/);
  });

  it("tells of a place that went while one's own text was saved", async () => {
    const { noor, dario } = two(400);
    noor.draft.write("title", "Mine");
    await vi.advanceTimersByTimeAsync(900);
    const { foreign } = show(noor.draft);
    void takeOut(dario, "x");
    await settled();
    expect(show(noor.draft).news).toMatchObject([
      { what: "place", channelId: "x", now: "gone" },
    ]);
    expect(show(noor.draft).foreign).toBeGreaterThan(foreign);
    // One's own is no news.
    const { length } = show(noor.draft).news;
    void takeOut(noor, "mastodon");
    noor.draft.write("title", "Mine again");
    await settled();
    expect(show(noor.draft).news).toHaveLength(length);
  });

  it("saves after a few seconds also while a word is being composed", async () => {
    const { newsroom, noor } = two();
    noor.draft.compose(true);
    noor.draft.write("title", "みずのおと");
    await vi.advanceTimersByTimeAsync(2000);
    expect(stored(newsroom).state.title).not.toBe("みずのおと");
    await vi.advanceTimersByTimeAsync(6000);
    expect(stored(newsroom).state.title).toBe("みずのおと");
    noor.draft.compose(false);
  });

  it("keeps asking about a clash while one types elsewhere", async () => {
    const { noor, dario } = two();
    noor.desk.setOnline(false);
    noor.draft.write("title", "Noor's");
    await settled();
    dario.draft.write("title", "Dario's");
    await settled();
    noor.desk.setOnline(true);
    await settled();
    expect(show(noor.draft).saving.is).toBe("clash");
    noor.draft.write("excerpt", "Something else.");
    expect(show(noor.draft).saving.is).toBe("clash");
    await vi.advanceTimersByTimeAsync(820);
    expect(show(noor.draft).saving.is).toBe("clash");
    await settled();
    expect(show(noor.draft).words.excerpt).toBe("Something else.");
  });

  it("lets somebody ask for changes before they have read what is new", async () => {
    const { newsroom, noor, dario } = two();
    noor.draft.write("title", "Noor's title");
    await settled();
    expect(show(dario.draft).news).not.toEqual([]);
    const { actions } = dario.desk.snapshot();
    const yes = judge(dario.draft, (read) => actions.approve(read));
    await settled();
    expect(await yes).toMatchObject({ ok: false });
    const no = dario.draft.sendBack((read) =>
      actions.requestChanges(read, "Say which."),
    );
    await settled();
    expect(await no).toMatchObject({ ok: true });
    expect(stored(newsroom).state.status).toBe("CHANGES_REQUESTED");
  });

  it("puts words aside that an Undo can't bring back", () => {
    const { noor } = two();
    noor.draft.putAside("text:x", "Worth keeping {link}");
    expect(show(noor.draft).leftovers).toMatchObject([
      { field: "text:x", text: "Worth keeping {link}", why: "undone" },
    ]);
  });
});
