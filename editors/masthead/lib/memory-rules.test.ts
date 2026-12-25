import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { atDesk, done, refusal, value } from "../dev/testing.js";
import { titleOf } from "./standing.js";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-25T12:00:00Z") });
});
afterEach(() => vi.useRealTimers());

const desk = () => atDesk(sampleNewsroom());

describe("what the API will refuse, too", () => {
  it("is a review of a main post without an address", async () => {
    const { actions, post } = desk();
    const { contentRevision } = post("zip").state;
    await value(actions.editPost("zip", { slug: null }, contentRevision));
    expect((await refusal(actions.submit("zip"))).message).toBe(
      "Give the post an address first, such as the-daily.",
    );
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

  it("is a time that the slot doesn't have", async () => {
    const slot = { at: new Date("2027-01-17T11:00:00Z"), slotId: "7-10:00" };
    expect((await refusal(desk().actions.schedule("bulb", slot))).code).toBe(
      "INVALID",
    );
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
    await value(atDesk(room).actions.resubmit("bulb"));
    const { actions, post } = atDesk(room, "dario");
    expect(post("bulb").state.status).toBe("IN_REVIEW");
    // Noor had approved it, and that still counts for the same text.
    expect(await value(actions.approve(post("bulb")))).toBe("approved");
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

  it("work again after a sign-in", async () => {
    const { actions } = desk();
    expect((await refusal(actions.testChannel("linkedin"))).message).toBe(
      "LinkedIn needs a new sign-in.",
    );
    await value(actions.signInToChannel("linkedin"));
    expect((await done(actions.testChannel("linkedin"))).ok).toBe(true);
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
