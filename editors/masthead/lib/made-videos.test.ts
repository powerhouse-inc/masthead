import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createVideos, EVERY, VIDEOS_KEPT_IN } from "./made-videos.js";
import type { Answer, AiVideo } from "./newsroom.js";

const FILE = {
  ref: "attachment://v1:film" as const,
  ...{ mimeType: "video/mp4", bytes: 9 },
};
const video = (state: AiVideo["state"], id = "one"): AiVideo => ({
  ...{ id, postId: "kettle", state, message: null },
  file: state === "READY" ? FILE : null,
  createdAt: "2027-01-12T09:00:00.000Z",
});

function open(store = new Map<string, string>()) {
  let there: Answer<readonly AiVideo[]> = { ok: true, value: [] };
  const videosOf = vi.fn((_: string) => Promise.resolve(there));
  const onOver = vi.fn();
  const videos = createVideos({
    key: "the-daily:eli",
    store: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, text) => void store.set(key, text),
      removeItem: (key) => void store.delete(key),
    },
    ask: () => videosOf,
    onOver,
  });
  const answer = (...all: AiVideo[]) => {
    there = { ok: true, value: all };
  };
  const lose = () => {
    there = { ok: false, error: { code: "OFFLINE", message: "No." } };
  };
  return { videos, videosOf, onOver, answer, lose, store };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("asks nobody as long as there is none", async () => {
  const { videosOf } = open();
  await pass(10 * EVERY);
  expect(videosOf).not.toHaveBeenCalled();
});

it("goes on looking until it is ready, and says so once", async () => {
  const { videos, videosOf, onOver, answer } = open();
  videos.follow(video("RUNNING"));
  answer(video("RUNNING"));
  await pass(EVERY);
  expect(videosOf).toHaveBeenCalledExactlyOnceWith("kettle");
  expect(videos.over()).toEqual([]);
  answer(video("READY"));
  await pass(EVERY);
  expect(videos.over()).toEqual([video("READY")]);
  expect(onOver).toHaveBeenCalledExactlyOnceWith(video("READY"));
  await pass(10 * EVERY);
  expect(videosOf).toHaveBeenCalledTimes(2);
});

it("goes on after a failure, and tells nobody", async () => {
  const { videos, answer, lose } = open();
  videos.follow(video("RUNNING"));
  lose();
  await pass(3 * EVERY);
  expect(videos.of("kettle")).toEqual([video("RUNNING")]);
  answer(video("READY"));
  await pass(EVERY);
  expect(videos.over()).toHaveLength(1);
});

it("finds it again on a page that is loaded anew", async () => {
  const before = open();
  before.videos.follow(video("RUNNING"));
  before.videos.end();
  // Which post it is for, and nothing of what it shows.
  expect([...before.store.values()].join()).not.toMatch(/READY|film/);
  const next = open(before.store);
  next.answer(video("READY"));
  await pass(EVERY);
  expect(next.videos.over()).toEqual([video("READY")]);
});

it("finds one from another device once the post is open", async () => {
  const { videos, answer } = open();
  answer(video("READY"));
  await videos.look("kettle");
  expect(videos.of("kettle")).toEqual([video("READY")]);
});

it("forgets what somebody has seen to, for good", async () => {
  const { videos, answer, store } = open();
  answer(video("READY"), video("FAILED", "two"));
  await videos.look("kettle");
  const back = videos.dismiss("one");
  expect(videos.over().map(({ id }) => id)).toEqual(["two"]);
  back();
  expect(videos.over()).toHaveLength(2);
  videos.dismiss("one");
  videos.dismiss("two");
  const next = open(store);
  next.answer(video("READY"), video("FAILED", "two"));
  await next.videos.look("kettle");
  expect(next.videos.over()).toEqual([]);
  // Nothing is left to ask about.
  await pass(10 * EVERY);
  expect(next.videosOf).toHaveBeenCalledTimes(1);
  expect(store.has(`${VIDEOS_KEPT_IN}the-daily:eli`)).toBe(true);
});

it("looks again for the videos of an open post after a failure", async () => {
  const { videos, videosOf, answer, lose } = open();
  lose();
  await videos.look("kettle");
  // Whether one is still being made isn't known.
  expect(videos.isKnown("kettle")).toBe(false);
  answer(video("RUNNING"));
  await pass(EVERY);
  expect(videosOf).toHaveBeenCalledTimes(2);
  expect(videos.isKnown("kettle")).toBe(true);
  expect(videos.of("kettle")).toEqual([video("RUNNING")]);
});
