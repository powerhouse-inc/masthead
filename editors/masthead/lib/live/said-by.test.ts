/** What people read of a no that isn't Masthead's own. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Refused } from "./errors.js";
import { refusalFrom } from "./refusing.js";

const page = { latest: () => Promise.resolve(null), isOnline: () => true };
const says = async (message: string, code: string) =>
  (await refusalFrom(new Refused(message, code), {}, page)).message;

const log = vi.fn();
beforeEach(() => vi.spyOn(console, "error").mockImplementation(log));
afterEach(() => void vi.restoreAllMocks());

it.each(["FAILED", "INTERNAL_SERVER_ERROR"])(
  "a raw failure is for the console: %s",
  async (code) => {
    const raw = "Cannot read properties of undefined (reading 'id')";
    expect(await says(raw, code)).toBe(
      "Something went wrong. Try again in a moment.",
    );
    expect(log).toHaveBeenCalledWith(`[masthead] ${code}: ${raw}`);
  },
);

it("somebody else's no is said in the app's words", async () => {
  expect(await says("Forbidden", "FORBIDDEN")).toBe(
    "You may not do that here. Ask an admin of the publication.",
  );
});

it("Masthead's own words stay", async () => {
  const own = "Only an admin of the publication can change this. Ask one.";
  expect(await says(own, "FORBIDDEN")).toBe(own);
  const address = "Masthead has no public https address here. Ask for one.";
  expect(await says(address, "NO_PUBLIC_ADDRESS")).toBe(address);
});
