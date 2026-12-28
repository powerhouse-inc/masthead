import { newRequest } from "./asking.js";
import { seenIn, stepSeen } from "./revision.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blocking, problems } from "../../../lib/compose.js";
import { goesTo } from "../dev/build-post.js";
import { emptyNewsroom, SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { atDesk, refusal, value } from "../dev/testing.js";
import { titleOf } from "./standing.js";
import { MINUTE } from "./time.js";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-25T12:00:00Z") });
});
afterEach(() => vi.useRealTimers());

const sunday = { at: new Date("2027-01-17T10:00:00Z"), slotId: "7-10:00" };

describe("the sample", () => {
  it("starts on a Tuesday morning, whatever this device's clock says", () => {
    const { offset } = sampleNewsroom().snapshot();
    expect(Date.now() + offset).toBe(SAMPLE_NOW);
  });

  it("gives the same object until something changes, and says when", async () => {
    const room = sampleNewsroom();
    const before = room.snapshot();
    expect(room.snapshot()).toBe(before);
    const heard = vi.fn();
    const stop = room.subscribe(heard);
    await value(atDesk(room).actions.schedule("bulb", sunday));
    expect(room.snapshot()).not.toBe(before);
    const times = heard.mock.calls.length;
    expect(times).toBeGreaterThan(0);
    stop();
    room.skip(1000);
    expect(heard).toHaveBeenCalledTimes(times);
  });
});

describe("reviews", () => {
  it("approves for the text that was read", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    expect(post("battery").approved).toBeNull();
    expect(await value(actions.approve(post("battery")))).toBe("approved");
    expect(post("battery").state.status).toBe("APPROVED");
    expect(post("battery").approved?.destinations[0].text).toContain(
      "Phone won’t charge?",
    );
  });

  it("refuses to approve a text that has changed since", async () => {
    const room = sampleNewsroom();
    const read = atDesk(room).post("battery");
    await value(
      atDesk(room, "wren").actions.editPost(
        "battery",
        { title: "New" },
        read.state.contentRevision,
      ),
    );
    const error = await refusal(atDesk(room).actions.approve(read));
    expect(error).toMatchObject({ code: "REFUSED" });
    expect(error.message).toContain("Read it again.");
  });

  it("lets nobody approve their own words, and authors nothing", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    const { postId: id } = await value(
      actions.createPost({
        title: "Mine",
        status: "DRAFT",
        destinations: [goesTo.alone("x", "My words.")],
      }),
    );
    await value(actions.submit(id, seenIn(post(id).state)));
    expect(await refusal(actions.approve(post(id)))).toMatchObject({
      code: "REFUSED",
    });
    // Noor's own change is what is still open here.
    expect(await value(actions.approve(post("kettle")))).toBe("waiting");
    expect(post("kettle").state.status).toBe("IN_REVIEW");
    const mika = atDesk(room, "mika");
    expect(
      await refusal(mika.actions.approve(mika.post("battery"))),
    ).toMatchObject({ code: "FORBIDDEN" });
  });

  it("keeps the approved text while somebody changes it", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    const { state } = post("sewing");
    const body = state.body.replace("eleven", "twelve");
    await value(actions.editPost("sewing", { body }, state.contentRevision));
    expect(post("sewing").state.status).toBe("IN_REVIEW");
    expect(post("sewing").approved?.body).toBe(state.body);
    await value(actions.withdraw("sewing", stepSeen(post("sewing").state)));
    expect(post("sewing").approved?.body).toBe(state.body);
  });

  it("says what is missing before a review", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room, "mika");
    const { contentRevision } = post("zip").state;
    await value(
      actions.editDestination("zip", "x", { text: "No link" }, contentRevision),
    );
    const error = await refusal(
      actions.submit("zip", seenIn(post("zip").state)),
    );
    expect(error).toMatchObject({ code: "PROBLEMS" });
    if (error.code !== "PROBLEMS") throw new Error("unreachable");
    expect("problems" in error && error.problems[0].code).toBe("link-missing");
  });
});

describe("two people at once", () => {
  it("gives the later one the newer version, and changes nothing", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    const { contentRevision } = post("zip").state;
    await value(actions.editPost("zip", { title: "First" }, contentRevision));
    const error = await refusal(
      actions.editPost("zip", { title: "Second" }, contentRevision),
    );
    expect(error.code).toBe("CONFLICT");
    if (!("newer" in error)) throw new Error("unreachable");
    expect(titleOf(error.newer)).toBe("First");
    expect(titleOf(post("zip"))).toBe("First");
  });
});

describe("slots", () => {
  it("holds one post each, and the past none", async () => {
    const { actions } = atDesk(sampleNewsroom());
    const taken = { at: new Date("2027-01-12T16:00:00Z"), slotId: "2-16:00" };
    expect(await refusal(actions.schedule("bulb", taken))).toEqual({
      code: "SLOT_TAKEN",
      message:
        "“How to tell a dead battery from a dead charger” has this slot now.",
    });
    const past = { at: new Date("2027-01-12T09:00:00Z") };
    expect((await refusal(actions.schedule("bulb", past))).code).toBe(
      "INVALID",
    );
  });

  it("is for editors to choose", async () => {
    const { actions } = atDesk(sampleNewsroom(), "wren");
    expect((await refusal(actions.schedule("bulb", sunday))).code).toBe(
      "FORBIDDEN",
    );
    const post = { title: "T", status: "IDEA", destinations: [] } as const;
    expect(
      (await refusal(actions.createPost({ ...post, slot: sunday }))).code,
    ).toBe("FORBIDDEN");
    expect(await value(actions.createPost(post))).toBeTruthy();
  });

  it("can be swapped", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    const slotOf = (id: string) => post(id).state.schedule?.slotAt;
    const [battery, tram] = [slotOf("battery"), slotOf("tram")];
    await value(actions.swapSlots("battery", "tram"));
    expect([slotOf("battery"), slotOf("tram")]).toEqual([tram, battery]);
    await value(actions.swapSlots("bulb", "tram"));
    expect([slotOf("bulb"), slotOf("tram")]).toEqual([battery, undefined]);
  });
});

/** Lets a second and a half pass, twice for what follows a send. */
async function playOn(room: ReturnType<typeof sampleNewsroom>) {
  for (let beat = 0; beat < 12; beat++) {
    room.tick();
    await vi.advanceTimersByTimeAsync(250);
  }
}

describe("going out", () => {
  it("sends an approved post at its slot, and its teasers after it", async () => {
    const room = sampleNewsroom();
    const { post } = atDesk(room);
    room.skip(42 * MINUTE);
    room.tick();
    expect(post("sewing").state.status).toBe("PUBLISHING");
    expect(post("sewing").state.deliveries[0].status).toBe("SENDING");
    await playOn(room);
    const { deliveries } = post("sewing").state;
    expect(deliveries.map(({ status }) => status)).toEqual([
      "SENT",
      "WAITING",
      "WAITING",
      "WAITING",
    ]);
    expect(deliveries[0].url).toBe("https://putright.example/sewing-machine");
    room.skip(121 * MINUTE);
    await playOn(room);
    expect(post("sewing").state.status).toBe("PUBLISHED");
  });

  it("holds what isn't approved, and says that it missed its slot", async () => {
    const room = sampleNewsroom();
    const { post } = atDesk(room);
    room.skip(7 * 60 * MINUTE);
    await playOn(room);
    const { state } = post("battery");
    expect(state).toMatchObject({
      status: "IN_REVIEW",
      missedReason: "NOT_APPROVED",
      schedule: null,
      deliveries: [],
    });
  });

  it("fails where a sign-in is missing, without stopping the rest", async () => {
    const room = sampleNewsroom();
    const { post } = atDesk(room);
    room.skip(2 * 24 * 60 * MINUTE + 42 * MINUTE);
    await playOn(room);
    room.skip(61 * MINUTE);
    await playOn(room);
    const byChannel = Object.fromEntries(
      post("tram").state.deliveries.map(({ channelId, status }) => [
        channelId,
        status,
      ]),
    );
    expect(byChannel).toEqual({ blog: "SENT", linkedin: "FAILED", x: "SENT" });
  });

  it("starts the teasers with the link that a person brings", async () => {
    const room = sampleNewsroom();
    const { actions, post } = atDesk(room);
    const [{ at }] = post("letter41").state.deliveries;
    const save = (url: string) =>
      actions.saveLink("letter41", "substack", at, { url });
    expect((await refusal(save("letters.putright.example/p/1"))).message).toBe(
      "The link has to start with https://",
    );
    expect((await refusal(save("https://evil.example/p/1"))).message).toBe(
      "This link is not on letters.putright.example, the address set for Substack.",
    );
    expect(
      (await refusal(save("https://letters.putright.example/"))).message,
    ).toContain("start page");
    await value(save("https://letters.putright.example/p/letter-41"));
    room.skip(16 * MINUTE);
    await playOn(room);
    const x = post("letter41").state.deliveries.find(
      ({ channelId }) => channelId === "x",
    );
    expect(x?.status).toBe("SENT");
  });
});

describe("the rest", () => {
  it("does nothing while offline, and says so", async () => {
    const room = sampleNewsroom();
    const { actions } = atDesk(room);
    room.setOnline(false);
    expect(await refusal(actions.schedule("bulb", sunday))).toEqual({
      code: "OFFLINE",
      message: "You are offline, so nothing was changed.",
    });
  });

  it("lets an admin change the publication, and nobody else", async () => {
    const room = sampleNewsroom();
    const rules = { requiredApprovals: 2, allowSelfApproval: false };
    expect(
      (await refusal(atDesk(room, "dario").actions.setReviewRules(rules))).code,
    ).toBe("FORBIDDEN");
    await value(atDesk(room).actions.setReviewRules(rules));
    expect(room.snapshot().rules.requiredApprovals).toBe(2);
  });

  it("finds ideas that the publication hasn't had", async () => {
    const { actions } = atDesk(sampleNewsroom());
    const find = async () => {
      const asking = { request: newRequest() };
      return (await value(actions.findIdeas({ slot: sunday }, asking))).ideas;
    };
    const first = await find();
    expect(first).toHaveLength(3);
    const post = {
      title: first[0].title,
      status: "IDEA",
      destinations: [],
    } as const;
    await value(actions.createPost(post));
    await find();
    expect(await find()).toEqual(first.slice(1));
  });

  it("has an empty publication, too", () => {
    const { posts, publication } = emptyNewsroom().snapshot();
    expect(posts).toEqual([]);
    expect(publication.state.members).toHaveLength(1);
  });
});

describe("the sample's posts", () => {
  it("could all be sent as they are, but for missing sign-ins", () => {
    const { posts, publication, modules } = sampleNewsroom().snapshot();
    const { channels } = publication.state;
    const written = posts.filter(({ state }) =>
      ["IN_REVIEW", "APPROVED"].includes(state.status),
    );
    const found = written.flatMap(({ id, state }) =>
      blocking(
        problems(
          state,
          (channelId) => modules.find((module) => module.id === channelId),
          (channelId) =>
            channels.some((channel) => channel.id === channelId)
              ? { enabled: true, connected: true }
              : undefined,
        ),
      ).map(({ message }) => `${id}: ${message}`),
    );
    expect(written.length).toBeGreaterThan(5);
    expect(found).toEqual([]);
  });
});

describe("creating a post with an origin", () => {
  const origin = "0123456789abcdef";
  const slot = { at: new Date("2027-01-17T10:00:00Z"), slotId: "7-10:00" };
  const post = {
    title: "Zips",
    status: "DRAFT",
    destinations: [{ channelId: "x", role: "POST", delayMinutes: 0 }],
  } as const;

  it("ends in the same post, with the revision it started with", async () => {
    vi.useFakeTimers({ now: SAMPLE_NOW });
    const newsroom = sampleNewsroom();
    const { actions } = newsroom.snapshot();
    const first = await value(actions.createPost({ ...post, slot, origin }));
    expect(first).toMatchObject({ withoutSlot: null, slot });
    await value(
      actions.editPost(first.postId, { body: "Text." }, first.madeOn),
    );
    await value(actions.schedule(first.postId, { at: new Date("2027-02-01") }));
    const again = await value(actions.createPost({ ...post, slot, origin }));
    // It names the time that it has by now.
    expect(again).toEqual({
      ...first,
      slot: { at: new Date("2027-02-01"), slotId: undefined },
    });
  });

  it("asks for the slot again if the post has none", async () => {
    vi.useFakeTimers({ now: SAMPLE_NOW });
    const newsroom = sampleNewsroom();
    const { actions } = newsroom.snapshot();
    const { postId } = await value(actions.createPost({ ...post, origin }));
    const again = await value(actions.createPost({ ...post, slot, origin }));
    expect(again).toMatchObject({ postId, slot, withoutSlot: null });
    await value(actions.unschedule(postId));
    const other = { ...post, title: "Other", slot, origin: `${origin}2` };
    await value(actions.createPost(other));
    const late = await value(actions.createPost({ ...post, slot, origin }));
    expect(late.withoutSlot?.code).toBe("SLOT_TAKEN");
    expect(late.slot).toBeNull();
  });
});

it("stays with whoever is there while an action of somebody else ends", async () => {
  vi.useFakeTimers({ now: SAMPLE_NOW });
  const newsroom = sampleNewsroom({ delay: 1000 });
  const seen: string[] = [];
  // As a screen does: it reads the snapshot during the change.
  newsroom.subscribe(() => seen.push(newsroom.snapshot().me.id));
  const { actions } = newsroom.snapshot();
  const post = { title: "Zips", status: "IDEA", destinations: [] } as const;
  const made = actions.createPost(post);
  await vi.advanceTimersByTimeAsync(100);
  newsroom.become("dario");
  const { postId } = await value(made);
  expect(new Set(seen)).toEqual(new Set(["dario"]));
  expect(newsroom.snapshot().me.id).toBe("dario");
  const zips = newsroom.snapshot().posts.find(({ id }) => id === postId);
  expect(zips?.state.author?.id).toBe("noor");
});
