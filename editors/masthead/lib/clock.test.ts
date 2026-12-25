import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClock } from "./clock.js";

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_250 });
});
afterEach(() => vi.useRealTimers());

describe("the newsroom's clock", () => {
  it("is the server's, not this device's", () => {
    expect(createClock(5000).now()).toBe(1_005_250);
  });

  it("ticks when its second changes, not somewhere in between", async () => {
    const clock = createClock(500);
    const seen: number[] = [];
    const stop = clock.subscribe(() => seen.push(clock.now() % 1000));
    await vi.advanceTimersByTimeAsync(3000);
    expect(seen).toHaveLength(3);
    expect(Math.max(...seen)).toBeLessThan(20);
    stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(seen).toHaveLength(3);
  });

  it("runs once for everybody who listens, and stops after the last", () => {
    const clock = createClock(0);
    const stops = [clock.subscribe(vi.fn()), clock.subscribe(vi.fn())];
    expect(vi.getTimerCount()).toBe(1);
    stops[0]();
    expect(vi.getTimerCount()).toBe(1);
    stops[1]();
    expect(vi.getTimerCount()).toBe(0);
  });
});
