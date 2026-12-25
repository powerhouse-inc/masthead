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

describe("when this device's clock is set right or wrong", () => {
  it("goes on by itself when the clock is set back", async () => {
    const jumped = vi.fn();
    const clock = createClock(0, jumped);
    clock.subscribe(vi.fn());
    const before = clock.now();
    vi.setSystemTime(Date.now() - 600_000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(clock.now() - before).toBe(5000);
    expect(jumped).toHaveBeenCalledOnce();
  });

  it("follows it ahead, since a computer that slept looks the same", async () => {
    const jumped = vi.fn();
    const clock = createClock(0, jumped);
    clock.subscribe(vi.fn());
    const before = clock.now();
    vi.setSystemTime(Date.now() + 3_600_000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(clock.now() - before).toBe(3_602_000);
    expect(jumped).toHaveBeenCalledOnce();
  });

  it("doesn't mind a clock that is a little off", async () => {
    const jumped = vi.fn();
    const clock = createClock(0, jumped);
    clock.subscribe(vi.fn());
    const before = clock.now();
    vi.setSystemTime(Date.now() + 300);
    await vi.advanceTimersByTimeAsync(4000);
    expect(clock.now() - before).toBe(4000);
    expect(jumped).not.toHaveBeenCalled();
  });
});
