import { expect, it } from "vitest";
import { createServerClock } from "./server-clock.js";

/** A device whose clock is off, and a way there and back. */
function setting(off: number) {
  let real = Date.parse("2027-01-12T09:00:00Z");
  let ownOff = off;
  const clock = createServerClock(() => real + ownOff);
  return {
    clock,
    ask: (there: number, back: number) => {
      real += there;
      const time = new Date(real).toISOString();
      real += back;
      clock.hear(time, there + back);
    },
    pass: (ms: number) => void (real += ms),
    setBack: (ms: number) => void (ownOff -= ms),
    isOffBy: () => clock.now() - real,
  };
}

it.each([0, 240_000, -240_000])("finds the server's time: %d ms", (off) => {
  const { clock, ask, isOffBy } = setting(off);
  ask(20, 20);
  expect(isOffBy()).toBe(0);
  expect(clock.shown() + off).toBeCloseTo(0);
});

it("goes by the quickest answer, and not by the last one", () => {
  const { ask, pass, isOffBy } = setting(5000);
  // The first one takes long on the server.
  ask(3000, 50);
  expect(Math.abs(isOffBy())).toBeGreaterThan(1000);
  ask(20, 24);
  pass(3000);
  ask(10, 900);
  expect(Math.abs(isOffBy())).toBeLessThan(5);
});

it("follows when somebody sets the clock", () => {
  const { clock, ask, pass, setBack, isOffBy } = setting(0);
  ask(20, 20);
  pass(3000);
  setBack(600_000);
  ask(100, 100);
  expect(isOffBy()).toBe(0);
  expect(clock.shown()).toBe(600_000);
});

it("shows the same as long as that is about right", () => {
  const { clock, ask, pass } = setting(0);
  ask(20, 20);
  const { length } = new Set(
    Array.from({ length: 50 }, (_, index) => {
      pass(3000);
      ask(index * 7, 300);
      return clock.shown();
    }),
  )
    .values()
    .toArray();
  expect(length).toBe(1);
});

it("isn't misled when the clock is set while an answer is on its way", () => {
  const { clock, setBack, isOffBy } = setting(0);
  setBack(240_000);
  clock.hear("2027-01-12T09:00:00.000Z", 40);
  expect(Math.abs(isOffBy())).toBeLessThanOrEqual(20);
});
