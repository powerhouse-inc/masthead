import { afterAccepted, keepAcceptedIn, noteAccepted } from "./accepted.js";
import { testDatabase } from "./testing.js";

/** Three groups that nobody has used yet. */
const groups = () => ({
  admins: crypto.randomUUID(),
  editors: "",
  authors: "",
});
beforeEach(() => keepAcceptedIn(testDatabase));

describe("the date of a change of a group", () => {
  it("is any, where nothing was let in", async () => {
    const start = performance.now();
    await expect(afterAccepted(groups())).resolves.toBeLessThan(Date.now());
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("is after the latest that was let in there, and has come", async () => {
    const [here, there] = [groups(), groups()];
    const date = Date.now() + 80;
    // The door lets in many at once, in any order.
    await Promise.all([
      noteAccepted(here, date - 50),
      noteAccepted(here, date),
      noteAccepted(here, date - 20),
      noteAccepted(there, date + 100_000),
    ]);
    await expect(afterAccepted(here)).resolves.toBe(date + 1);
    expect(Date.now()).toBeGreaterThanOrEqual(date);
  });

  it("is after it in another process, too, though the clock was put back", async () => {
    const own = groups();
    // An hour from now, by the clock of before.
    const date = Date.now() + 3_600_000;
    await noteAccepted(own, date);
    vi.resetModules();
    const key = Symbol.for("masthead.accepted");
    (globalThis as Record<symbol, unknown>)[key] = undefined;
    const again = await import("./accepted.js");
    again.keepAcceptedIn(testDatabase);
    const start = performance.now();
    await expect(again.afterAccepted(own)).resolves.toBe(date + 1);
    // Nobody waits that long.
    expect(performance.now() - start).toBeLessThan(5000);
  });

  it("isn't guessed if nobody has said where the dates are kept", async () => {
    const key = Symbol.for("masthead.accepted");
    (globalThis as Record<symbol, unknown>)[key] = undefined;
    await expect(afterAccepted(groups())).rejects.toThrow(/kept/);
    await expect(noteAccepted(groups(), 0)).rejects.toThrow(/kept/);
  });
});
