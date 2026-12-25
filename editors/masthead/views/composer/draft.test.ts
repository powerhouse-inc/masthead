import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fingerprint } from "../../../../document-models/post/fingerprint.js";
import { sampleNewsroom, type Person } from "../../dev/sample.js";
import type { MemoryNewsroom } from "../../lib/memory-newsroom.js";
import { createDraft, type Draft, type Kept } from "./draft.js";

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2027-01-12T09:00:00Z") }));
afterEach(() => vi.useRealTimers());

/** Takes a place out, as the page does it. */
const takeOut = ({ draft, desk }: Pick<Writer, "draft" | "desk">, id: string) =>
  draft.change(
    (revision, { state }) =>
      desk.snapshot().actions.setDestinations(
        draft.postId,
        state.destinations
          .filter(({ channelId }) => channelId !== id)
          .map(({ channelId, role, delayMinutes }) => ({
            channelId,
            role,
            delayMinutes,
          })),
        revision,
      ),
    { takesAway: `text:${id}` },
  );

type Writer = ReturnType<typeof writer>;

/** Somebody with the post open, on a device that keeps what isn't saved. */
function writer(newsroom: MemoryNewsroom, who: Person, postId = "kettle") {
  const desk = newsroom.deskOf(who);
  const device = { kept: null as Kept | null };
  const open = () => {
    const draft = createDraft({
      postId,
      ready: () => desk.snapshot(),
      keep: (kept) => (device.kept = kept && structuredClone(kept)),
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
      keep: () => undefined,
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
    const back = late.draft.settle("title", 0, "theirs");
    expect(show(late.draft).words.title).toBe(theirs);
    expect(late.device.kept).toBeNull();
    back();
    expect(show(late.draft).clashes.has("title")).toBe(true);
    late.draft.settle("title", 0, "mine");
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

describe("a verdict", () => {
  it("saves first, and is about the text on the screen", async () => {
    const { newsroom, noor, dario } = two();
    noor.draft.write("title", "Noor’s last word");
    await settled();
    const read = dario.draft.judge((post) =>
      dario.desk.snapshot().actions.approve(post),
    );
    await settled();
    // Dario hasn't seen the new title yet.
    expect(await read).toMatchObject({ ok: false, error: { code: "REFUSED" } });
    dario.draft.read();
    const again = dario.draft.judge((post) => {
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
    const read = dario.draft.judge((post) => {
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
    const pressed = noor.draft.step(() => actions.resubmit("kettle"));
    const approved = dario.draft.judge((post) =>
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
    const judged = dario.draft.judge(() => {
      throw new Error("It must not come to this.");
    });
    await settled();
    expect(await judged).toMatchObject({
      ok: false,
      error: { code: "OFFLINE" },
    });
  });
});

describe("two people who type at random", () => {
  const FIELDS = ["title", "excerpt", "body", "text:x", "brief"] as const;

  function randomFrom(seed: number) {
    let state = seed * 7919 + 13;
    return () => (state = (state * 16807) % 2147483647) / 2147483647;
  }

  it.each(Array.from({ length: 60 }, (_, seed) => seed))(
    "lose no word, seed %i",
    async (seed) => {
      const random = randomFrom(seed);
      const pick = <T>(some: readonly T[]) =>
        some[Math.floor(random() * some.length)];
      const newsroom = sampleNewsroom({
        delay: 10 + Math.floor(random() * 90),
      });
      const people = [writer(newsroom, "noor"), writer(newsroom, "dario")];
      const typed = new Set<string>();
      const takenOut = new Set<string>();
      let count = 0;

      /** All the words that these two have before them. */
      const onScreens = () =>
        people
          .flatMap(({ draft }) => {
            const { words, clashes, leftovers } = show(draft);
            return [
              ...Object.values(words),
              ...[...clashes.values()].flatMap((one) =>
                one.clashes.map(({ theirs }) => theirs),
              ),
              ...leftovers.map(({ text }) => text),
            ];
          })
          .join(" ");
      const wordsIn = (text: string) => text.match(/\bw\d+\b/g) ?? [];

      for (let step = 0; step < 60; step++) {
        const person = pick(people);
        const { draft, desk } = person;
        const field = pick(FIELDS);
        const { words, clashes } = show(draft);
        const roll = random();
        if (roll < 0.7) {
          // Somebody may have taken the place out.
          if (words[field] === undefined) continue;
          const parts = words[field].split("\n\n");
          const at = Math.floor(random() * parts.length);
          const word = `w${count++}`;
          const deed = random();
          if (deed < 0.6) parts[at] = `${parts[at]} ${word}`.trim();
          else if (deed < 0.85) parts.splice(at, 0, word);
          else {
            // Taking words out is meant, by whoever sees them.
            const [gone] = parts.splice(at, 1, word);
            for (const one of wordsIn(gone)) takenOut.add(one);
          }
          typed.add(word);
          draft.write(field, parts.join("\n\n"));
        } else if (roll < 0.8) {
          desk.setOnline(random() < 0.6);
          draft.retry();
        } else if (roll < 0.9 && clashes.size > 0) {
          const [name, { clashes: open, joins }] = pick([...clashes]);
          const choice = pick(
            joins === "line"
              ? (["mine", "theirs"] as const)
              : (["mine", "theirs", "both"] as const),
          );
          if (choice !== "both") {
            const { mine, theirs } = open[0];
            const gone = choice === "mine" ? theirs : mine;
            for (const one of wordsIn(gone)) takenOut.add(one);
          }
          draft.settle(name, 0, choice);
        } else if (roll < 0.94) {
          void person.crash();
        } else if (roll < 0.97 && desk.snapshot().online) {
          // What is on the screen for the place goes with it, as is meant.
          for (const one of wordsIn(words["text:x"] ?? "")) takenOut.add(one);
          if (words["text:x"] !== undefined) void takeOut(person, "x");
        } else draft.read();
        await vi.advanceTimersByTimeAsync(Math.floor(random() * 1200));
        const seen = onScreens();
        for (const word of typed) {
          if (takenOut.has(word)) continue;
          expect(wordsIn(seen), `${word} at step ${step}`).toContain(word);
        }
      }

      // In the end both are online, and settle what is open.
      for (let round = 0; round < 12; round++) {
        for (const { draft, desk } of people) {
          desk.setOnline(true);
          draft.retry();
          for (const [name, { clashes, joins }] of show(draft).clashes) {
            // Of a line, only one can stay.
            if (joins === "line") {
              for (const one of wordsIn(clashes[0].theirs)) takenOut.add(one);
            }
            draft.settle(name, 0, "both");
          }
          await settled();
          // Words without a place are read, and go.
          for (const { field, text } of show(draft).leftovers) {
            for (const one of wordsIn(text)) takenOut.add(one);
            draft.drop(field);
          }
        }
      }
      const { state } = stored(newsroom);
      const result = [
        state.title,
        state.excerpt,
        state.body,
        state.brief,
        ...state.destinations.map(({ text }) => text ?? ""),
      ].join(" ");
      for (const word of typed) {
        if (!takenOut.has(word)) expect(wordsIn(result)).toContain(word);
      }
      for (const { draft, device } of people) {
        expect(show(draft).saving.is).toBe("saved");
        expect(show(draft).words.body).toBe(state.body);
        expect(show(draft).words.title).toBe(state.title);
        expect(device.kept).toBeNull();
      }
    },
  );
});
