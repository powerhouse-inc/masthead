import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { atDesk, done, refusal, value } from "../dev/testing.js";
import type { Answer, PostDoc } from "./newsroom.js";
import {
  afterConflict,
  isReviewSince,
  revisionAfter,
  seenIn,
  stepSeen,
} from "./revision.js";
import { wordsOf } from "./words.js";
import { LIMITS, WHAT_TO_DO } from "../../../lib/limits.js";
import { titleOf } from "./standing.js";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-25T12:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const desk = () => atDesk(sampleNewsroom());

/** The delivery as the person has it before them. */
const at = ({ state }: PostDoc, channelId: string) =>
  state.deliveries.find((one) => one.channelId === channelId)!.at;

describe("what the API will refuse, too", () => {
  it("is a review of a post for the blog without an address", async () => {
    const { actions, post } = desk();
    const { contentRevision } = post("kettle").state;
    await value(actions.editPost("kettle", { slug: null }, contentRevision));
    expect(
      await refusal(actions.submit("kettle", seenIn(post("kettle").state))),
    ).toMatchObject({
      code: "PROBLEMS",
      problems: [{ code: "address-missing" }],
    });
  });

  it("isn’t a review of a letter without one", async () => {
    const { actions, post } = desk();
    const { contentRevision } = post("zip").state;
    await value(actions.editPost("zip", { slug: null }, contentRevision));
    await value(actions.submit("zip", seenIn(post("zip").state)));
    expect(post("zip").state.status).toBe("IN_REVIEW");
  });

  it("is an address that another post has", async () => {
    const { actions, post } = desk();
    const { contentRevision } = post("zip").state;
    const edit = actions.editPost(
      "zip",
      { slug: "sewing-machine" },
      contentRevision,
    );
    expect((await refusal(edit)).message).toBe(
      "“The sewing machine that outlived its factory” has this address already. Choose another one.",
    );
  });

  it("is more than a post or a publication can hold", async () => {
    const { actions, post } = desk();
    const { contentRevision } = post("zip").state;
    const title = "x".repeat(LIMITS.title + 1);
    const why = await refusal(
      actions.editPost("zip", { title }, contentRevision),
    );
    expect(why).toEqual({ code: "INVALID", message: WHAT_TO_DO.title });
    const label = "x".repeat(LIMITS.label + 1);
    const slot = { weekday: 1, time: "09:00", label };
    expect((await refusal(actions.saveSlot(slot))).message).toBe(
      WHAT_TO_DO.label,
    );
  });

  it("is too much text in one post, though each is short enough", async () => {
    const { actions, post } = desk();
    const { state } = post("kettle");
    const text = "x".repeat(LIMITS.placeText);
    const body = "x".repeat(LIMITS.body);
    const others = ["x", "bluesky", "mastodon", "discord"];
    const places = [
      { channelId: "blog", role: "MAIN" as const, delayMinutes: 0 },
      ...others.map((channelId) => ({
        ...{ channelId, role: "TEASER" as const, delayMinutes: 0, text },
      })),
    ];
    const seen = seenIn(state);
    const change = { body };
    const on = await value(actions.editPost("kettle", change, seen));
    const answer = await refusal(
      actions.setDestinations("kettle", places, {
        ...seen,
        contentRevision: on,
      }),
    );
    expect(answer.message).toBe(WHAT_TO_DO.allTexts);
  });

  it("is a time that the slot doesn't have", async () => {
    const slot = { at: new Date("2027-01-17T11:00:00Z"), slotId: "7-10:00" };
    expect((await refusal(desk().actions.schedule("bulb", slot))).code).toBe(
      "INVALID",
    );
  });

  it("is a place that doesn't exist, or a role it doesn't offer", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    const { contentRevision } = post("zip").state;
    const on = seenIn(post("zip").state);
    const to = (channelId: string, role: "MAIN" | "POST" = "POST") => [
      { channelId, role, delayMinutes: 0 },
    ];
    const set = (channelId: string, role?: "MAIN") =>
      actions.setDestinations("zip", to(channelId, role), on);
    expect(await refusal(set("nowhere"))).toMatchObject({ code: "INVALID" });
    expect(await refusal(set("x", "MAIN"))).toMatchObject({
      code: "INVALID",
      message: expect.stringContaining("as the main place") as string,
    });
    expect(await value(set("x"))).toBe(contentRevision + 1);
    const create = (channelId: string, role?: "MAIN") =>
      actions.createPost({
        title: "New",
        status: "DRAFT",
        destinations: to(channelId, role),
      });
    const count = room.snapshot().posts.length;
    expect((await refusal(create("nowhere"))).code).toBe("INVALID");
    expect((await refusal(create("x", "MAIN"))).code).toBe("INVALID");
    expect(room.snapshot().posts).toHaveLength(count);
  });

  it("is a time zone or a language that nobody knows", async () => {
    const { actions } = desk();
    for (const change of [
      { timezone: "Mars/Phobos" },
      { timezone: "+02:00" },
      { language: "not a language" },
    ]) {
      const { code } = await refusal(actions.updateSettings(change));
      expect(code).toBe("INVALID");
    }
    const good = { timezone: "Europe/Berlin", language: "de-de" };
    await value(actions.updateSettings(good));
  });

  it("is somebody without a wallet address", async () => {
    const { actions } = desk();
    const add = (address: string) =>
      actions.addMember({ address, name: "Kim", role: "EDITOR" });
    expect((await refusal(add("kim"))).code).toBe("INVALID");
    await value(add(`0x${"Ab".repeat(20)}`));
  });

  it("is a change to something that isn't there", async () => {
    const { actions } = desk();
    const slot = { weekday: 1, time: "10:00" };
    for (const change of [
      () => actions.renameChannel("gone", "New name"),
      () => actions.channelUse("gone"),
      () => actions.saveSlot({ id: "gone", ...slot }),
      () => actions.savePreset({ id: "gone", name: "P", destinations: [] }),
    ]) {
      const { code, message } = await refusal(change());
      expect(code).toBe("REFUSED");
      expect(message).toMatch(/doesn’t exist any more/);
    }
  });

  it("is an author who looks after channels", async () => {
    for (const me of ["mika", "dario"] as const) {
      const { actions } = atDesk(sampleNewsroom(), me);
      for (const act of [
        actions.testChannel("x"),
        actions.channelUse("x"),
        actions.connectChannel("x", {}),
        actions.addChannel("x", "Another X"),
      ]) {
        expect((await refusal(act)).code).toBe("FORBIDDEN");
      }
    }
  });

  it("is publishing now where a channel needs a sign-in", async () => {
    const { actions } = desk();
    expect((await refusal(actions.publishNow("tram"))).code).toBe("REFUSED");
    expect((await done(actions.publishNow("bulb"))).ok).toBe(true);
  });
});

describe("somebody's comment", () => {
  it("doesn't stop an edit that was made before it", async () => {
    const room = sampleNewsroom();
    const { contentRevision } = atDesk(room).post("zip").state;
    await value(atDesk(room, "dario").actions.comment("zip", "Nice."));
    const { actions, post } = atDesk(room);
    const next = await value(
      actions.editPost("zip", { title: "Zips" }, contentRevision),
    );
    expect(next).toBe(contentRevision + 1);
    expect(titleOf(post("zip"))).toBe("Zips");
  });
});

describe("asking for a review again", () => {
  it("takes an approved post back and submits it in one step", async () => {
    const room = sampleNewsroom();
    await value(
      atDesk(room).actions.setReviewRules({
        requiredApprovals: 2,
        allowSelfApproval: false,
      }),
    );
    const admin = atDesk(room);
    const seen = stepSeen(admin.post("bulb").state);
    await value(admin.actions.resubmit("bulb", seen));
    const { actions, post } = atDesk(room, "dario");
    expect(post("bulb").state.status).toBe("IN_REVIEW");
    // Noor had approved it, and that still counts for the same text.
    expect(await value(actions.approve(post("bulb")))).toBe("approved");
  });
});

describe("a review that somebody hasn't seen", () => {
  const film = () => new File(["film"], "film.mp4", { type: "video/mp4" });
  const about = { alt: "A kettle", aiGenerated: false };

  it("stops every change that would take it back", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    const on = seenIn(post("kettle").state);
    const dario = atDesk(room, "dario");
    await value(dario.actions.approve(post("kettle")));
    atDesk(room);
    const { seenReviews } = on;
    for (const change of [
      () => actions.editPost("kettle", { title: "Mine" }, on),
      () => actions.setDestinations("kettle", [], on),
      () => actions.editDestination("kettle", "x", { text: "Mine" }, on),
      () => actions.removeDestination("kettle", "x", on),
      () => actions.describeMedia("kettle", "kettle-cover", "Mine", on),
      () => actions.removeMedia("kettle", "kettle-cover", on),
      () => actions.setCover("kettle", null, seenReviews),
      () => actions.addMedia("kettle", film(), about, { seenReviews }),
    ]) {
      const refused = await refusal(change());
      expect(refused).toMatchObject({ code: "CONFLICT" });
      if (!("newer" in refused)) throw new Error("It has no newer post.");
      expect(isReviewSince(on, refused.newer)).toBe(true);
    }
    expect(post("kettle").state.status).toBe("APPROVED");
    const now = { ...on, seenReviews: seenReviews + 1 };
    expect(isReviewSince(now, post("kettle"))).toBe(false);
    await value(actions.editPost("kettle", { title: "Mine" }, now));
    expect(post("kettle").state.status).toBe("IN_REVIEW");
  });
});

describe("a step that somebody was faster with", () => {
  it("throws nothing away that they haven't seen", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    await value(
      actions.setReviewRules({ requiredApprovals: 2, allowSelfApproval: true }),
    );
    // The first of two approvals: it stays in review, and has a review more.
    const seen = stepSeen(post("kettle").state);
    await value(atDesk(room, "dario").actions.approve(post("kettle")));
    expect(post("kettle").state.status).toBe("IN_REVIEW");
    atDesk(room);
    for (const step of [
      () => actions.withdraw("kettle", seen),
      () => actions.resubmit("kettle", seen),
      () => actions.archive("kettle", seen),
    ]) {
      expect(await refusal(step())).toMatchObject({
        code: "CONFLICT",
        message: expect.stringMatching(
          /^Somebody has reviewed this post/,
        ) as string,
      });
    }
    // Neither is a text that isn't on their screen taken back.
    const read = stepSeen(post("kettle").state);
    const { contentRevision } = read;
    await value(
      actions.editPost("kettle", { title: "Another" }, contentRevision),
    );
    expect(await refusal(actions.withdraw("kettle", read))).toMatchObject({
      code: "CONFLICT",
      message: expect.stringMatching(
        /^Somebody has changed this text/,
      ) as string,
    });
    await value(actions.withdraw("kettle", stepSeen(post("kettle").state)));
  });
});

describe("places that a colleague has just changed", () => {
  it("don't come back by somebody else's change, without their text", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    const { state } = post("kettle");
    const on = seenIn(state);
    // Neither the revision nor the number of reviews tells of it.
    const dario = room.deskOf("dario").snapshot().actions;
    await value(dario.removeDestination("kettle", "x", on));
    const all = state.destinations.map(({ channelId, role, delayMinutes }) => ({
      ...{ channelId, role, delayMinutes },
    }));
    expect(
      await refusal(actions.setDestinations("kettle", all, on)),
    ).toMatchObject({
      code: "CONFLICT",
      message: expect.stringMatching(
        /^Somebody has changed .* this place/,
      ) as string,
    });
    const { destinations } = post("kettle").state;
    expect(destinations.some(({ channelId }) => channelId === "x")).toBe(false);
  });
});

describe("a decision about a place", () => {
  it("counts only for what the person has looked at", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    const seenAt = at(post("glue"), "bluesky");
    const dario = room.deskOf("dario").snapshot().actions;
    await value(dario.sendAgain("glue", "bluesky", seenAt));
    for (const decide of [
      () => actions.confirmSent("glue", "bluesky", seenAt),
      () => actions.sendAgain("glue", "bluesky", seenAt),
      () => actions.skip("glue", "bluesky", seenAt),
      () =>
        actions.saveLink("glue", "bluesky", seenAt, { url: "https://a.b/c" }),
    ]) {
      expect(await refusal(decide())).toMatchObject({ code: "CONFLICT" });
    }
  });

  it("asks for the link that others wait for", async () => {
    const { actions, post } = desk();
    const seenAt = at(post("letter41"), "substack");
    expect(
      await refusal(actions.confirmSent("letter41", "substack", seenAt)),
    ).toMatchObject({ code: "LINK_NEEDED" });
  });

  it("asks for a look at a link that the server can't open", async () => {
    const { actions, post } = desk();
    const seenAt = at(post("letter41"), "substack");
    const url = "https://letters.putright.example/p/for-subscribers";
    const save = (hasOpened?: boolean) =>
      actions.saveLink("letter41", "substack", seenAt, { url, hasOpened });
    expect(await refusal(save())).toMatchObject({ code: "LINK_UNSURE" });
    await value(save(true));
  });

  it("can only leave a teaser out whose article is off the blog", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    await value(actions.takeOffBlog("glue"));
    const { deliveries } = post("glue").state;
    const teaser = deliveries.find(({ status }) => status === "UNCLEAR")!;
    expect(
      await refusal(actions.sendAgain("glue", teaser.channelId, teaser.at)),
    ).toMatchObject({ code: "ONLY_SKIP" });
    await value(actions.skip("glue", teaser.channelId, teaser.at));
  });

  it("sends nothing while whoever runs the server has stopped it", async () => {
    const room = sampleNewsroom();
    room.setPublishing(false);
    const { actions, post } = atDesk(room);
    const seenAt = at(post("glue"), "bluesky");
    const off = { code: "PUBLISHING_OFF" };
    expect(
      await refusal(actions.sendAgain("glue", "bluesky", seenAt)),
    ).toMatchObject(off);
    expect(await refusal(actions.publishNow("bulb"))).toMatchObject(off);
    // What sends nothing is still possible, and readers can lose an article.
    await value(actions.confirmSent("glue", "bluesky", seenAt));
    await value(actions.takeOffBlog("glue"));
  });
});

describe("a file that is sent again after somebody's review", () => {
  it("doesn't go up a second time", async () => {
    const room = sampleNewsroom({ delay: 20 });
    const { actions, post } = atDesk(room);
    const file = new File(["film"], "film.mp4", { type: "video/mp4" });
    const about = { alt: "A kettle", aiGenerated: false };
    const { length } = post("kettle").state.reviews;
    const first = actions.addMedia("kettle", file, about, {
      seenReviews: length,
    });
    const dario = room.deskOf("dario").snapshot();
    void dario.actions.approve(dario.posts.find(({ id }) => id === "kettle")!);
    expect(await refusal(first)).toMatchObject({ code: "CONFLICT" });
    const parts: number[] = [];
    await value(
      actions.addMedia("kettle", file, about, {
        seenReviews: length + 1,
        onProgress: (part) => parts.push(part),
      }),
    );
    expect(parts).toEqual([1]);
  });
});

describe("a new post", () => {
  it("is there also if its slot was taken meanwhile", async () => {
    const { actions, post } = desk();
    const slot = { at: new Date("2027-01-12T16:00:00Z"), slotId: "2-16:00" };
    const { postId, withoutSlot } = await value(
      actions.createPost({
        title: "New",
        status: "IDEA",
        destinations: [],
        slot,
      }),
    );
    expect(withoutSlot).toMatchObject({ code: "SLOT_TAKEN" });
    expect(post(postId).state.schedule).toBeNull();
  });
});

describe("files", () => {
  const file = new File(["film"], "film.mp4", { type: "video/mp4" });
  const about = { alt: "A press", aiGenerated: false };

  it("say how far they are, and can be stopped", async () => {
    const { actions, post } = desk();
    const seen: number[] = [];
    const onProgress = (part: number) => void seen.push(part);
    await value(actions.addMedia("zip", file, about, { onProgress }));
    expect(seen.at(0)).toBe(0);
    expect(seen.at(-1)).toBe(1);
    expect(post("zip").state.media).toHaveLength(1);

    const stop = new AbortController();
    const upload = actions.addMedia("zip", file, about, {
      signal: stop.signal,
      onProgress: (part) => {
        if (part >= 0.5) stop.abort();
      },
    });
    expect((await refusal(upload)).code).toBe("CANCELLED");
    expect(post("zip").state.media).toHaveLength(1);
  });

  it("have an address to show them at", async () => {
    const { loadMedia, posts } = sampleNewsroom().snapshot();
    const kettle = posts.find(({ id }) => id === "kettle")!;
    expect(await value(loadMedia(kettle.state.media[0].ref))).toMatch(
      /kettle\.svg$/,
    );
    expect((await refusal(loadMedia("attachment://v1:gone"))).code).toBe(
      "FAILED",
    );
  });
});

describe("a new channel", () => {
  const newChannel = (...input: [string, string, string?]) =>
    desk().actions.addChannel(...input);

  it("needs an address if people publish there by hand", async () => {
    const room = sampleNewsroom();
    const { actions } = atDesk(room);
    const add = (address?: string) =>
      actions.addChannel("substack", "Second letter", address);
    for (const address of [undefined, "", "http://letters.example"]) {
      expect(await refusal(add(address))).toMatchObject({
        code: "INVALID",
        message:
          "Enter the full address of your page there, starting with https://.",
      });
    }
    const id = await value(add(" https://second.example/ "));
    const { channels } = room.snapshot().publication.state;
    expect(channels.find((channel) => channel.id === id)).toMatchObject({
      settings: [{ key: "address", value: "https://second.example" }],
      connectionState: "CONNECTED",
    });
  });

  it("has none otherwise, and still has to be connected", async () => {
    const extra = newChannel("x", "Second X", "https://x.example");
    expect((await refusal(extra)).message).toBe(
      "X takes no address. Leave it out.",
    );
    const room = sampleNewsroom();
    const id = await value(atDesk(room).actions.addChannel("x", "Second X"));
    const { channels } = room.snapshot().publication.state;
    expect(channels.find((channel) => channel.id === id)?.connectionState).toBe(
      "DISCONNECTED",
    );
  });

  it("takes only links to that address", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    expect(post("letter41").state.destinations[0].channelId).toBe("substack");
    const save = (url: string) =>
      actions.saveLink(
        "letter41",
        "substack",
        at(post("letter41"), "substack"),
        {
          url,
        },
      );
    const address = "https://letters.putright.example";
    expect((await refusal(save("https://other.example/p/1"))).message).toBe(
      "This link is not on letters.putright.example, the address set for Substack.",
    );
    expect((await refusal(save(`${address}/?a=1`))).message).toContain(
      "start page",
    );
    await value(save(`${address}/p/letter-41`));
  });

  it("is one of the integrations there are", async () => {
    expect((await refusal(newChannel("myspace", "Old"))).code).toBe("INVALID");
  });
});

describe("edits", () => {
  it("end in a conflict with oneself, if an answer got lost", async () => {
    const { actions, post } = atDesk(sampleNewsroom());
    const was = post("kettle").state;
    const change = { body: "Noor's new paragraph." };
    const edit = () => actions.editPost("kettle", change, was.contentRevision);
    // It arrives, but Noor never hears of it, and sends it again.
    await value(edit());
    const error = await refusal(edit());
    if (!("newer" in error)) throw new Error("It should be a conflict.");
    const whose = (sent: typeof change) =>
      afterConflict(
        wordsOf(was),
        wordsOf({ ...was, ...sent }),
        wordsOf(error.newer.state),
      );
    expect(whose(change)).toBe("arrived");
    expect(whose({ body: "Other words." })).toBe("theirs");
  });

  it("take no place out that a colleague has just changed", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    const mine = post("zip").state.contentRevision;
    const text = "Dario's teaser: {link}";
    const dario = atDesk(room, "dario");
    await value(dario.actions.editDestination("zip", "x", { text }, mine));
    atDesk(room);
    const removed = await refusal(actions.removeDestination("zip", "x", mine));
    expect(removed).toMatchObject({ code: "CONFLICT", newer: { id: "zip" } });
    const places = () => post("zip").state.destinations;
    expect(places()).toContainEqual(expect.objectContaining({ text }));
    // Once Noor has seen it, it can go.
    const now = post("zip").state.contentRevision;
    expect(await value(actions.removeDestination("zip", "x", now))).toBe(now);
    expect(places().map(({ channelId }) => channelId)).not.toContain("x");
  });

  it("say what they were made on and what came out, media included", async () => {
    const { actions, post } = desk();
    const file = new File(["film"], "film.mp4", { type: "video/mp4" });
    const about = { alt: "A press", aiGenerated: false };
    const revision = () => post("zip").state.contentRevision;
    const before = revision();
    const added = await value(actions.addMedia("zip", file, about));
    const { mediaId } = added;
    expect(added).toEqual({
      mediaId,
      madeOn: before,
      contentRevision: before + 1,
    });
    for (const edit of [
      () => actions.setCover("zip", mediaId),
      () => actions.setCover("zip", null),
    ]) {
      const madeOn = revision();
      const revised = await value(edit());
      expect(revised).toEqual({ madeOn, contentRevision: revision() });
    }
    const removing = () => actions.removeMedia("zip", mediaId, revision());
    expect(await value(removing())).toBe(revision());
  });

  it("never lose what a colleague has written meanwhile", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    const mine = post("kettle").state.contentRevision;
    const theirs = { body: "Dario's new paragraph." };
    await value(atDesk(room, "dario").actions.editPost("kettle", theirs, mine));
    // Noor hasn't seen it, and takes the cover off.
    atDesk(room);
    const revised = await value(actions.setCover("kettle", null));
    const next = revisionAfter(mine, revised, post("kettle"));
    if (next.ok) throw new Error("It would overwrite Dario’s paragraph.");
    expect(next.error).toMatchObject({
      code: "CONFLICT",
      newer: { state: { body: "Dario's new paragraph." } },
    });
    // The words are those of any other conflict.
    const stale = actions.editPost("kettle", { body: "Noor's." }, mine);
    expect((await refusal(stale)).message).toBe(next.error.message);
  });

  it("of a description or a brief end in a conflict as well", async () => {
    const room = sampleNewsroom();
    const { post } = atDesk(room);
    const dario = room.deskOf("dario").snapshot().actions;
    const noor = room.snapshot().actions;
    const { media, contentRevision, brief } = post("kettle").state;
    const describe = (actions: typeof noor, alt: string) =>
      actions.describeMedia("kettle", media[0].id, alt, contentRevision);
    expect(await value(describe(dario, "Steam"))).toBe(contentRevision + 1);
    expect(await refusal(describe(noor, "A kettle"))).toMatchObject({
      code: "CONFLICT",
      newer: { changedBy: "dario", state: { media: [{ alt: "Steam" }] } },
    });
    await value(dario.editBrief("kettle", "Dario's", brief));
    expect(await refusal(noor.editBrief("kettle", "Noor's", brief))).toEqual(
      expect.objectContaining({ code: "CONFLICT" }),
    );
  });

  it("are remembered with whose words they are", async () => {
    const room = sampleNewsroom();
    const { post } = atDesk(room);
    const { body, contentRevision } = post("kettle").state;
    const dario = room.deskOf("dario").snapshot().actions;
    const change = { body: `${body} Dario’s end.` };
    await value(dario.editPost("kettle", change, contentRevision));
    const { authors, changedBy } = post("kettle");
    expect(changedBy).toBe("dario");
    expect(authors.body?.at(-1)?.by).toBe("dario");
    expect(new Set(authors.body?.map(({ by }) => by)).size).toBe(2);
  });

  it("say whether a changed place is approved now", async () => {
    const approve = async (requiredApprovals: number) => {
      const room = sampleNewsroom();
      const { actions, post } = atDesk(room);
      const rules = { requiredApprovals, allowSelfApproval: false };
      await value(actions.setReviewRules(rules));
      // Sent to a channel that is switched off, it fails.
      await value(actions.setChannelEnabled("bluesky", false));
      await value(
        actions.sendAgain("glue", "bluesky", at(post("glue"), "bluesky")),
      );
      room.tick();
      room.skip(2000);
      room.tick();
      const change = { text: "Glue, again {link}" };
      await value(
        actions.changeRefused(
          "glue",
          "bluesky",
          change,
          at(post("glue"), "bluesky"),
        ),
      );
      await value(actions.setChannelEnabled("bluesky", true));
      const dario = atDesk(room, "dario");
      return value(dario.actions.approveDestination(post("glue"), "bluesky"));
    };
    expect(await approve(1)).toBe("approved");
    expect(await approve(2)).toBe("waiting");
  });
});

describe("several desks", () => {
  it("know who else has a post open, and each is offline by itself", async () => {
    const noor = sampleNewsroom();
    const dario = noor.deskOf("dario");
    dario.snapshot().lookAt("kettle", true);
    expect(noor.snapshot().here).toEqual([
      { postId: "kettle", personId: "dario", isWriting: true },
    ]);
    expect(dario.snapshot().here).toEqual([]);
    dario.snapshot().lookAt(null);
    expect(noor.snapshot().here).toEqual([]);
    dario.setOnline(false);
    expect(noor.snapshot().online).toBe(true);
    const comment = dario.snapshot().actions.comment("kettle", "Hm.");
    expect((await refusal(comment)).code).toBe("OFFLINE");
  });
});

describe("actions", () => {
  it("never throw, whatever they get", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { actions } = desk();
    const nothing = undefined as unknown as string;
    const never = { at: new Date(Number.NaN) };
    const broken: Promise<Answer<unknown>>[] = [
      actions.editBrief("gone", "Hm.", ""),
      actions.approveDestination(desk().post("zip"), "x"),
      actions.approveDestination(desk().post("zip"), "nowhere"),
      actions.schedule("zip", never),
      actions.saveLink("zip", nothing, nothing, { url: nothing }),
      actions.saveSlot(undefined as never),
      actions.addMember({} as never),
      actions.connectChannel(nothing, {}),
      actions.setReviewRules({} as never),
      actions.addMedia("zip", undefined as never, undefined as never),
    ];
    for (const answering of broken) {
      expect((await refusal(answering)).message).toMatch(/^[A-Z].{15}/);
    }
  });
});

describe("channels", () => {
  it("say what removing them would change", async () => {
    const { presets, postIds } = await value(desk().actions.channelUse("blog"));
    expect(presets).toEqual([
      { id: "blog-post", name: "Blog, teasers everywhere", disappears: true },
      { id: "blog-only", name: "Blog only", disappears: true },
    ]);
    expect(postIds).toContain("sewing");
    expect(postIds).not.toContain("hinge");
  });

  it("work again after a sign-in on the channel's own page", async () => {
    const room = sampleNewsroom();
    const { actions } = atDesk(room);
    const before = await value(actions.testChannel("linkedin"));
    expect(before).toMatchObject({
      state: "NEEDS_RECONNECT",
      needsKeys: false,
      account: "Noor Halvorsen",
    });
    expect(before.problem).toMatch(/has ended/);
    const { address } = await value(actions.signInToChannel("linkedin"));
    expect(address).toMatch(/^https:/);
    // Whoever only opens the page hasn't signed in.
    const away = await value(actions.testChannel("linkedin"));
    expect(away.state).toBe("NEEDS_RECONNECT");
    room.finishSignIn("linkedin");
    const after = await value(actions.testChannel("linkedin"));
    expect(after).toMatchObject({ state: "CONNECTED", problem: null });
  });

  it("need their keys again, not a sign-in, once Masthead has lost its own", async () => {
    const room = sampleNewsroom();
    const { actions } = atDesk(room);
    room.breakChannel("x", "key");
    const lost = await value(actions.testChannel("x"));
    expect(lost).toMatchObject({ needsKeys: true, account: "@putright" });
    expect(lost.problem).toMatch(/^Masthead has lost its key/);
    await value(actions.signInToChannel("x"));
    room.finishSignIn("x");
    expect((await value(actions.testChannel("x"))).needsKeys).toBe(true);
    const app = { client_id: "app", client_secret: "secret" };
    await value(actions.connectChannel("x", app));
    room.finishSignIn("x");
    expect((await value(actions.testChannel("x"))).state).toBe("CONNECTED");
  });

  it("without a sign-in of their own need another key", async () => {
    const room = sampleNewsroom();
    const { actions } = atDesk(room);
    room.breakChannel("discord", "sign-in");
    const check = await value(actions.testChannel("discord"));
    expect(check).toMatchObject({ needsKeys: true });
    expect(check.problem).not.toMatch(/sign.?in/i);
  });
});

describe("connecting a channel", () => {
  const TOKEN = "123456:a-token-nobody-may-see";
  const keys = { botToken: TOKEN, chat: "@putright" };
  const added = async () => {
    const room = sampleNewsroom();
    const { actions } = atDesk(room);
    const id = await value(actions.addChannel("telegram", "Telegram"));
    const channel = () =>
      room.snapshot().publication.state.channels.find((one) => one.id === id);
    return { room, actions, id, channel };
  };

  it("starts from the form of the piece", async () => {
    const { actions } = desk();
    const { fields, signIn } = await value(actions.connectForm("telegram"));
    expect(signIn).toBe(false);
    expect(fields.map(({ name, secret }) => [name, secret])).toEqual([
      ["botToken", true],
      ["chat", false],
    ]);
    const x = await value(actions.connectForm("x"));
    expect(x.signIn).toBe(true);
    expect(x.callbackAddress).toMatch(/^https:/);
    expect(x.fields.map(({ name }) => name)).toContain("client_secret");
  });

  it("ends in the account, and keeps no key anywhere", async () => {
    const { room, actions, id, channel } = await added();
    const check = await value(actions.connectChannel(id, keys));
    expect(check).toMatchObject({ state: "CONNECTED", signIn: false });
    expect(check.account).toBeTruthy();
    expect(channel()?.connectionState).toBe("CONNECTED");
    expect(JSON.stringify([room.snapshot(), check])).not.toContain(TOKEN);
  });

  it("says which field is missing, and changes nothing", async () => {
    const { actions, id, channel } = await added();
    const { code, message } = await refusal(
      actions.connectChannel(id, { ...keys, botToken: " " }),
    );
    expect(code).toBe("INVALID");
    expect(message).toBe("Fill in what is missing: Bot token.");
    expect(channel()?.connectionState).toBe("DISCONNECTED");
  });

  it("is an answer with a problem if the service says no", async () => {
    const { actions, id, channel } = await added();
    const wrong = { ...keys, botToken: "wrong" };
    const check = await value(actions.connectChannel(id, wrong));
    expect(check.state).toBe("NEEDS_RECONNECT");
    expect(check.problem).toMatch(/^[A-Z].*\.$/);
    expect(check.problem).not.toContain("wrong");
    expect(channel()?.connectionState).toBe("NEEDS_RECONNECT");
  });

  it("goes on at the service where people sign in there", async () => {
    const { actions } = desk();
    const app = { client_id: "app", client_secret: "secret" };
    const check = await value(actions.connectChannel("linkedin", app));
    expect(check).toMatchObject({ state: "NEEDS_RECONNECT", signIn: true });
    expect(check.problem).toBeNull();
  });

  it("counts the readers of a newsletter", async () => {
    const { actions } = desk();
    const id = await value(actions.addChannel("buttondown", "Letter"));
    const check = await value(actions.connectChannel(id, { apiKey: "key" }));
    expect(check.readers).toBeGreaterThan(0);
    expect(check.countedAt).not.toBeNull();
  });

  it("isn't possible without workflows, but the blog and hand-offs are", async () => {
    const room = sampleNewsroom();
    const { actions } = atDesk(room);
    room.setWorkflows(false);
    expect(room.snapshot().workflowsMissing).toMatch(/^[A-Z].*\.$/);
    for (const act of [
      actions.connectForm("telegram"),
      actions.testChannel("x"),
      // The keys are in the engine, so nobody could delete them.
      actions.disconnectChannel("x"),
      actions.removeChannel("x"),
    ]) {
      expect((await refusal(act)).code).toBe("REFUSED");
    }
    await value(actions.removeChannel("substack"));
  });

  it("isn't undone while a post is on its way there", async () => {
    const room = sampleNewsroom();
    const { actions } = atDesk(room);
    // The sewing post goes out at ten, and to X half an hour later.
    for (const time of ["10:00:01", "10:00:05", "10:31:00"]) {
      const { offset } = room.snapshot();
      const at = Date.parse(`2027-01-12T${time}Z`);
      room.skip(at - Date.now() - offset);
      room.tick();
    }
    const sending = atDesk(room)
      .post("sewing")
      .state.deliveries.find(({ channelId }) => channelId === "x");
    expect(sending?.status).toBe("SENDING");
    const { message } = await refusal(actions.disconnectChannel("x"));
    expect(message).toMatch(/on its way/);
    expect((await refusal(actions.removeChannel("x"))).message).toBe(message);
  });
});

describe("a text that a place can't take", () => {
  it("is refused by the pretended channel, and can be changed then", async () => {
    const room = sampleNewsroom();
    const noor = atDesk(room);
    room.refuseNext("x");
    const dario = atDesk(room, "dario").actions;
    await value(dario.approve(noor.post("battery")));
    room.skip(Date.parse("2027-01-12T16:00:01Z") - SAMPLE_NOW);
    room.tick();
    room.skip(1400);
    room.tick();
    const { deliveries } = noor.post("battery").state;
    expect(deliveries.find((one) => one.channelId === "x")).toMatchObject({
      status: "FAILED",
      error: expect.stringContaining("didn’t take it") as string,
    });
    expect(deliveries.find((one) => one.channelId === "bluesky")?.status).toBe(
      "SENT",
    );
    const change = { text: "Short." };
    const seenAt = at(noor.post("battery"), "x");
    await value(
      atDesk(room).actions.changeRefused("battery", "x", change, seenAt),
    );
  });
});

describe("the server", () => {
  it("looks for what is due every 15 seconds", async () => {
    const room = sampleNewsroom();
    const { post } = atDesk(room);
    const stop = room.start();
    room.skip(Date.parse("2027-01-12T09:59:58Z") - SAMPLE_NOW);
    await vi.advanceTimersByTimeAsync(14_000);
    expect(post("sewing").state.status).toBe("APPROVED");
    await vi.advanceTimersByTimeAsync(3000);
    expect(post("sewing").state.deliveries[0].status).toBe("SENT");
    stop();
  });

  it("keeps its time when this device's clock is set back", () => {
    const room = sampleNewsroom();
    vi.setSystemTime(Date.now() - 600_000);
    room.snapshot().syncTime();
    expect(Date.now() + room.snapshot().offset).toBe(SAMPLE_NOW);
  });
});

describe("the blog", () => {
  it("has its full address, which follows the short one", async () => {
    const room = sampleNewsroom();
    const { actions } = atDesk(room);
    expect(room.snapshot().blogAddress).toMatch(/^https:.*\/blog\/putright$/);
    await value(actions.updateSettings({ slug: "put-left" }));
    expect(room.snapshot().blogAddress).toMatch(/\/blog\/put-left$/);
  });
});

describe("the AI in the settings", () => {
  const KEY = "sk-or-nobody-may-see-this";

  it("counts a failed video at what an admin says that it cost", async () => {
    const { actions } = desk();
    const before = await value(actions.aiSpending());
    const [video] = before.failedVideos;
    const after = await value(actions.correctVideo(video.id, 0.1));
    expect(before.usedUsd - after.usedUsd).toBeCloseTo(video.countedUsd - 0.1);
    expect(after.failedVideos[0].correctedUsd).toBe(0.1);
    const more = actions.correctVideo(video.id, video.countedUsd + 1);
    expect((await refusal(more)).code).toBe("INVALID");
  });

  it("runs on a key of its own, which never comes back", async () => {
    const room = sampleNewsroom();
    const { actions } = atDesk(room);
    room.setAi(false);
    expect(room.snapshot().ai).toMatchObject({ key: null });
    expect(room.snapshot().hasAi).toBe(false);
    expect((await refusal(actions.aiModels("text"))).message).toMatch(/key/);
    await value(actions.saveAiKey(KEY));
    expect(room.snapshot().ai).toMatchObject({
      key: "PUBLICATION",
      missing: null,
    });
    expect(room.snapshot().hasAi).toBe(true);
    expect(JSON.stringify(room.snapshot())).not.toContain(KEY);
    await value(actions.removeAiKey());
    expect(room.snapshot().hasAi).toBe(false);
  });

  it("lists models and money for admins only", async () => {
    for (const me of ["dario", "mika"] as const) {
      const { actions } = atDesk(sampleNewsroom(), me);
      for (const act of [
        actions.aiModels("text"),
        actions.aiSpending(),
        actions.correctVideo("failed-1", 0),
        actions.saveAiKey(KEY),
        actions.removeAiKey(),
      ]) {
        expect((await refusal(act)).code).toBe("FORBIDDEN");
      }
    }
  });

  it("tells everybody what is used, of what they may use", () => {
    const kinds = { noor: 3, dario: 3, mika: 2 } as const;
    for (const me of ["noor", "dario", "mika"] as const) {
      const room = sampleNewsroom();
      room.become(me);
      const { uses } = room.snapshot().ai;
      // Authors have no videos, so nothing is said of them.
      expect(Object.keys(uses)).toHaveLength(kinds[me]);
      expect(uses.text).toMatchObject({ mayKeep: false, problem: null });
    }
  });

  it("tells admins how many videos a change of the key costs", async () => {
    const room = sampleNewsroom();
    const { actions } = atDesk(room);
    const lost = () => {
      const { videosLostOnNewKey, videosLostOnKeyRemoval } = room.snapshot().ai;
      return [videosLostOnNewKey, videosLostOnKeyRemoval];
    };
    expect(lost()).toEqual([1, 0]);
    await value(actions.saveAiKey(KEY));
    expect(lost()).toEqual([1, 1]);
    room.become("dario");
    expect(lost()).toEqual([null, null]);
  });
});
