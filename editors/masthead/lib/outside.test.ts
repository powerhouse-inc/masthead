import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleNewsroom } from "../dev/sample.js";
import { atDesk, refusal, value } from "../dev/testing.js";
import { outsideIn, shownOf, whyImagesWait } from "./outside.js";
import { stepSeen } from "./revision.js";
import { whatIsNew } from "./what-is-new.js";
import { roomOf } from "./room.js";

beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-26") }));
afterEach(() => void vi.useRealTimers());

const FINE = "https://pictures.example/mill.png";
const GONE = "https://pictures.example/gone.png";

/** Wren's post with these images, in review. */
async function inReview(...urls: string[]) {
  const room = sampleNewsroom();
  const wren = room.deskOf("wren").snapshot().actions;
  const post = () => room.snapshot().posts.find(({ id }) => id === "battery")!;
  const { state } = post();
  const body = `Look.\n\n${urls.map((url) => `![A mill](${url})`).join("\n\n")}`;
  const own = state.destinations.map((one) => ({
    ...{ channelId: one.channelId, role: one.role },
    delayMinutes: one.delayMinutes,
  }));
  const main = { channelId: "blog", role: "MAIN" as const, delayMinutes: 0 };
  const revision = await value(
    wren.setDestinations("battery", [main, ...own], {
      contentRevision: state.contentRevision,
      seenReviews: 0,
      seenPlaces: [],
    }),
  );
  await value(
    wren.editPost("battery", { body, slug: "dead-battery" }, revision),
  );
  return { room, post, wren };
}

describe("images from other servers", () => {
  it("are found in each text that is sent as a whole, once", async () => {
    const { post } = await inReview(FINE, FINE, GONE);
    expect(outsideIn(post().state)).toEqual([
      { url: FINE, alt: "A mill" },
      { url: GONE, alt: "A mill" },
    ]);
  });

  it("are copied once the post is in review, and nobody approves it before", async () => {
    const { room, post } = await inReview(FINE);
    expect(post().outside).toEqual([
      { url: FINE, state: "COPYING", why: null },
    ]);
    const { actions } = atDesk(room, "dario");
    expect((await refusal(actions.approve(post()))).message).toBe(
      "The image from pictures.example is still being copied. That takes a moment.",
    );
    room.skip(5000);
    room.tick();
    expect(post().outside).toMatchObject([{ state: "COPIED" }]);
    expect(whyImagesWait(post())).toBeNull();
    const { loadCopy } = room.snapshot();
    expect(await value(loadCopy("battery", FINE))).toMatch(/^(blob|data):/);
    expect(await value(actions.approve(post()))).toBe("approved");
  });

  it("arrive in a text that somebody has open already", async () => {
    const { room, post, wren } = await inReview(FINE);
    const opened = post();
    room.skip(5000);
    room.tick();
    const shown = shownOf(opened, post());
    expect(shown?.outside).toMatchObject([{ state: "COPIED" }]);
    // Of another text it is still what was opened.
    const body = "Look away.";
    await value(
      wren.editPost("battery", { body }, post().state.contentRevision),
    );
    expect(shownOf(opened, post())).toBe(opened);
    expect(shownOf(null, post())).toBeNull();
  });

  it("stop the post if one can't be had, with the reason", async () => {
    const { room, post, wren } = await inReview(FINE, GONE);
    room.skip(5000);
    room.tick();
    const [, failed] = post().outside;
    expect(failed.why).toMatch(/isn’t there/);
    const { actions } = atDesk(room, "dario");
    expect((await refusal(actions.approve(post()))).message).toMatch(
      /^The image from pictures.example can’t be had\./,
    );
    // Whoever writes takes it out.
    await value(
      wren.editPost("battery", { body: "Look." }, post().state.contentRevision),
    );
    expect(post().outside).toEqual([]);
  });

  it("can be copied again, by whoever may change the post", async () => {
    const LATER = "https://pictures.example/later.png";
    const { room, post, wren } = await inReview(LATER);
    room.skip(5000);
    room.tick();
    expect(post().outside).toMatchObject([{ state: "FAILED" }]);
    expect(whyImagesWait(post())).toMatch(/Have it copied again/);
    const mika = room.deskOf("mika").snapshot().actions;
    expect((await refusal(mika.copyAgain("battery", LATER))).code).toBe(
      "FORBIDDEN",
    );
    expect((await refusal(wren.copyAgain("battery", FINE))).message).toMatch(
      /doesn’t show this image/,
    );
    const { revision } = post();
    await value(wren.copyAgain("battery", LATER));
    expect(post()).toMatchObject({ revision, outside: [{ state: "COPYING" }] });
    room.skip(5000);
    room.tick();
    expect(post().outside).toMatchObject([{ state: "COPIED", why: null }]);
  });

  it("say what is wrong while Masthead still tries", async () => {
    const { room, post } = await inReview("https://pictures.example/slow.png");
    expect(whyImagesWait(post())).toMatch(/That takes a moment/);
    room.skip(3000);
    room.tick();
    expect(whyImagesWait(post())).toBe(
      "The image from pictures.example isn’t copied yet. pictures.example doesn’t answer. Masthead tries again by itself.",
    );
    room.skip(20_000);
    room.tick();
    expect(whyImagesWait(post())).toBeNull();
  });

  it("are something that a reviewer has to see", async () => {
    const { room, post } = await inReview(FINE);
    const { parts } = whatIsNew(post(), roomOf(room.snapshot()));
    expect(parts).toContainEqual(
      expect.objectContaining({
        key: `outside:${FINE}`,
        channelId: "blog",
        what: "new",
      }),
    );
  });

  it("load from where they are while somebody writes", async () => {
    const { room, post, wren } = await inReview(FINE);
    await value(wren.withdraw("battery", stepSeen(post().state)));
    expect(post().outside).toEqual([]);
    const { loadCopy } = room.snapshot();
    expect((await refusal(loadCopy("battery", FINE))).code).toBe("FAILED");
  });
});
