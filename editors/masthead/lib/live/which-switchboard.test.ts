import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { findSwitchboard } from "./which-switchboard.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const BASE = "https://switchboard.example/api";

it("is the one that the drive comes from", async () => {
  const locate = vi.fn(() => Promise.resolve({ base: BASE }));
  const tell = vi.fn();
  findSwitchboard(locate, tell);
  await wait(0);
  expect(tell.mock.calls).toEqual([[BASE]]);
  await wait(60_000);
  // A drive doesn't move.
  expect(locate).toHaveBeenCalledTimes(1);
});

it("is looked for a while before anybody hears that there is none", async () => {
  let found: { base: string } | undefined;
  const tell = vi.fn();
  findSwitchboard(() => Promise.resolve(found), tell);
  await wait(4000);
  expect(tell).not.toHaveBeenCalled();
  await wait(2000);
  expect(tell.mock.calls).toEqual([[null]]);
  await wait(60_000);
  expect(tell).toHaveBeenCalledTimes(1);
  // Somebody has added it by its address meanwhile.
  found = { base: BASE };
  await wait(5000);
  expect(tell).toHaveBeenLastCalledWith(BASE);
});

it("isn't given up when Connect can't tell for a moment", async () => {
  const locate = vi.fn().mockRejectedValueOnce(new Error("Not ready"));
  locate.mockResolvedValue({ base: BASE });
  const tell = vi.fn();
  findSwitchboard(locate, tell);
  await wait(1000);
  expect(tell.mock.calls).toEqual([[BASE]]);
});

it("is told to nobody who has gone", async () => {
  const tell = vi.fn();
  findSwitchboard(() => Promise.resolve({ base: BASE }), tell)();
  await wait(60_000);
  expect(tell).not.toHaveBeenCalled();
});
