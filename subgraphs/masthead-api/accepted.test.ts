import { afterAccepted, noteAccepted } from "./accepted.js";

/** Three groups that nobody has used yet. */
const groups = () => ({
  admins: crypto.randomUUID(),
  editors: "",
  authors: "",
});
const LOADED = Date.now();

describe("the date of a change of a group", () => {
  it("is after what the door may have let in before a restart", async () => {
    // Up to half a second ahead, by a process that has ended before this one.
    await expect(afterAccepted(groups())).resolves.toBeGreaterThan(
      LOADED + 400,
    );
  });

  it("is after the latest that was let in there, and has come", async () => {
    const [here, there] = [groups(), groups()];
    const date = Date.now() + 700;
    noteAccepted(here, date);
    noteAccepted(here, date - 100);
    noteAccepted(there, date + 100_000);
    await new Promise((go) => setTimeout(go, 300));
    await expect(afterAccepted(here)).resolves.toBe(date + 1);
    expect(Date.now()).toBeGreaterThanOrEqual(date);
  });

  it("doesn't wait for long if the clock was put back", async () => {
    const own = groups();
    const date = Date.now() + 3_600_000;
    noteAccepted(own, date);
    const start = performance.now();
    await expect(afterAccepted(own)).resolves.toBe(date + 1);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
