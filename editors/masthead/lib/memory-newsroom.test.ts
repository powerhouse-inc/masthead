import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blocking, problems } from "../../../lib/compose.js";
import { goesTo } from "../dev/build-post.js";
import {
  emptyNewsroom,
  SAMPLE_NOW,
  sampleNewsroom,
  type Person,
} from "../dev/sample.js";
import type { MemoryNewsroom } from "./memory-newsroom.js";
import type { Answer } from "./newsroom.js";
import { titleOf } from "./standing.js";
import { MINUTE } from "./time.js";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-25T12:00:00Z") });
});
afterEach(() => vi.useRealTimers());

/** The answer, after the time that the pretended server takes. */
async function done<T>(answering: Promise<Answer<T>>): Promise<Answer<T>> {
  await vi.runAllTimersAsync();
  return answering;
}
async function value<T>(answering: Promise<Answer<T>>): Promise<T> {
  const answer = await done(answering);
  if (!answer.ok) throw new Error(answer.error.message);
  return answer.value;
}
async function refusal(answering: Promise<Answer<unknown>>) {
  const answer = await done(answering);
  if (answer.ok) throw new Error("It was allowed.");
  return answer.error;
}
const at = (room: MemoryNewsroom, me: Person = "noor") => {
  room.become(me);
  const { actions } = room.snapshot();
  const post = (id: string) =>
    room.snapshot().posts.find((candidate) => candidate.id === id)!;
  return { actions, post };
};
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
    await value(at(room).actions.schedule("bulb", sunday));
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
    const { actions, post } = at(room);
    expect(post("battery").approved).toBeNull();
    expect(await value(actions.approve(post("battery")))).toBe("approved");
    expect(post("battery").state.status).toBe("APPROVED");
    expect(post("battery").approved?.texts.x).toContain("Phone won’t charge?");
  });

  it("refuses to approve a text that has changed since", async () => {
    const room = sampleNewsroom();
    const read = at(room).post("battery");
    await value(
      at(room, "wren").actions.editPost(
        "battery",
        { title: "New" },
        read.revision,
      ),
    );
    const error = await refusal(at(room).actions.approve(read));
    expect(error).toMatchObject({ code: "REFUSED" });
    expect(error.message).toContain("changed since you read it");
  });

  it("lets nobody approve their own words, and authors nothing", async () => {
    const room = sampleNewsroom();
    const { actions, post } = at(room);
    const id = await value(
      actions.createPost({
        title: "Mine",
        status: "DRAFT",
        destinations: [goesTo.alone("x", "My words.")],
      }),
    );
    await value(actions.submit(id));
    expect(await refusal(actions.approve(post(id)))).toMatchObject({
      code: "REFUSED",
    });
    // Noor's own change is what is still open here.
    expect(await value(actions.approve(post("kettle")))).toBe("waiting");
    expect(post("kettle").state.status).toBe("IN_REVIEW");
    const mika = at(room, "mika");
    expect(
      await refusal(mika.actions.approve(mika.post("battery"))),
    ).toMatchObject({ code: "FORBIDDEN" });
  });

  it("keeps the approved text while somebody changes it", async () => {
    const room = sampleNewsroom();
    const { actions, post } = at(room);
    const { revision, state } = post("sewing");
    const body = state.body.replace("eleven", "twelve");
    await value(actions.editPost("sewing", { body }, revision));
    expect(post("sewing").state.status).toBe("IN_REVIEW");
    expect(post("sewing").approved?.body).toBe(state.body);
    await value(actions.withdraw("sewing"));
    expect(post("sewing").approved?.body).toBe(state.body);
  });

  it("says what is missing before a review", async () => {
    const room = sampleNewsroom();
    const { actions, post } = at(room, "mika");
    const { revision } = post("zip");
    await value(
      actions.editDestination("zip", "x", { text: "No link" }, revision),
    );
    const error = await refusal(actions.submit("zip"));
    expect(error).toMatchObject({ code: "PROBLEMS" });
    if (error.code !== "PROBLEMS") throw new Error("unreachable");
    expect("problems" in error && error.problems[0].code).toBe("link-missing");
  });
});

describe("two people at once", () => {
  it("gives the later one the newer version, and changes nothing", async () => {
    const room = sampleNewsroom();
    const { actions, post } = at(room);
    const { revision } = post("zip");
    await value(actions.editPost("zip", { title: "First" }, revision));
    const error = await refusal(
      actions.editPost("zip", { title: "Second" }, revision),
    );
    expect(error.code).toBe("CONFLICT");
    if (!("newer" in error)) throw new Error("unreachable");
    expect(titleOf(error.newer)).toBe("First");
    expect(titleOf(post("zip"))).toBe("First");
  });
});

describe("slots", () => {
  it("holds one post each, and the past none", async () => {
    const { actions } = at(sampleNewsroom());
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
    const { actions } = at(sampleNewsroom(), "wren");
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
    const { actions, post } = at(room);
    const slotOf = (id: string) => post(id).state.schedule?.slotAt;
    const [battery, tram] = [slotOf("battery"), slotOf("tram")];
    await value(actions.swapSlots("battery", "tram"));
    expect([slotOf("battery"), slotOf("tram")]).toEqual([tram, battery]);
    await value(actions.swapSlots("bulb", "tram"));
    expect([slotOf("bulb"), slotOf("tram")]).toEqual([battery, undefined]);
  });
});

/** Lets a second and a half pass, twice for what follows a send. */
async function playOn(room: MemoryNewsroom) {
  for (let beat = 0; beat < 12; beat++) {
    room.tick();
    await vi.advanceTimersByTimeAsync(250);
  }
}

describe("going out", () => {
  it("sends an approved post at its slot, and its teasers after it", async () => {
    const room = sampleNewsroom();
    const { post } = at(room);
    room.skip(42 * MINUTE);
    room.tick();
    expect(post("sewing").state.status).toBe("PUBLISHING");
    room.tick();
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
    const { post } = at(room);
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
    const { post } = at(room);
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
    const { actions, post } = at(room);
    const save = (url: string) => actions.saveLink("letter41", "substack", url);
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
    const { actions } = at(room);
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
      (await refusal(at(room, "dario").actions.setReviewRules(rules))).code,
    ).toBe("FORBIDDEN");
    await value(at(room).actions.setReviewRules(rules));
    expect(room.snapshot().rules.requiredApprovals).toBe(2);
  });

  it("finds ideas that the publication hasn't had", async () => {
    const { actions } = at(sampleNewsroom());
    const first = await value(actions.findIdeas(sunday));
    expect(first).toHaveLength(3);
    const post = { title: first[0], status: "IDEA", destinations: [] } as const;
    await value(actions.createPost(post));
    await value(actions.findIdeas(sunday));
    expect(await value(actions.findIdeas(sunday))).toEqual(first.slice(1));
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
