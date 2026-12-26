import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { busyNewsroom, SAMPLE_NOW } from "../dev/sample.js";
import { value } from "../dev/testing.js";
import { DAY } from "./time.js";

beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-26") }));
afterEach(() => void vi.useRealTimers());

it("has all that is unfinished at first, and the rest once it is asked for", async () => {
  const newsroom = busyNewsroom();
  const { posts, older } = newsroom.snapshot();
  const isOut = ({ state }: (typeof posts)[number]) =>
    state.status === "PUBLISHED" || state.status === "ARCHIVED";
  const unfinished = posts.filter((post) => !isOut(post)).length;
  expect(unfinished).toBeGreaterThan(40);
  expect(older!.since).toBe(SAMPLE_NOW - 28 * DAY);
  expect(newsroom.snapshot()).toBe(newsroom.snapshot());

  const onChange = vi.fn();
  newsroom.subscribe(onChange);
  const from = SAMPLE_NOW - 300 * DAY;
  await value(older!.load(from));
  expect(onChange).toHaveBeenCalled();
  const now = newsroom.snapshot();
  expect(now.older!.since).toBe(from);
  expect(now.posts.length).toBeGreaterThan(200);
  expect(now.posts.filter((post) => !isOut(post))).toHaveLength(unfinished);
});
