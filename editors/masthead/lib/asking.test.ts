import { expect, it, vi } from "vitest";
import { mayRepeat, newRequest, unlessGivenUp } from "./asking.js";
import { refusalFrom } from "./live/refusing.js";
import { NeverSent, NoAnswer, Refused } from "./live/errors.js";
import type { Answer } from "./newsroom.js";

const latest = () => Promise.resolve(null);
const page = { latest, isOnline: () => true };
const codeFor = async (error: Error) =>
  (await refusalFrom(error, { isPaid: true }, page)).code;

it("has a request that says nothing, and that the API takes", () => {
  expect(newRequest()).toMatch(/^[\w-]{16,200}$/);
  expect(newRequest()).not.toBe(newRequest());
});

it("asks the same again only where the first try may be paid for", async () => {
  expect(mayRepeat(await codeFor(new NoAnswer("")))).toBe(true);
  expect(mayRepeat(await codeFor(new NeverSent("")))).toBe(true);
  // The server keeps these, and would only say them again.
  for (const code of ["AI_UNREACHABLE", "AI_UNCLEAR", "AI_LOST", "AI_BUSY"]) {
    expect(mayRepeat(await codeFor(new Refused("No.", code)))).toBe(false);
  }
});

it("still calls a change without an answer FAILED", async () => {
  const { code } = await refusalFrom(new NoAnswer(""), {}, page);
  expect(code).toBe("FAILED");
});

it("names the post that has the video", async () => {
  const more = { postId: "kettle" };
  const error = new Refused("Wait.", "AI_VIDEO_RUNNING", more);
  expect(await refusalFrom(error, {}, page)).toEqual({
    ...{ code: "BUSY", message: "Wait.", postId: "kettle" },
  });
});

it("ends once somebody has given up, and only once", async () => {
  const stop = new AbortController();
  let end = (_: Answer<string>) => {};
  const asked = unlessGivenUp(
    stop.signal,
    new Promise<Answer<string>>((resolve) => (end = resolve)),
  );
  const heard = vi.fn();
  void asked.then(heard);
  await Promise.resolve();
  expect(heard).not.toHaveBeenCalled();
  stop.abort();
  expect(await asked).toMatchObject({ error: { code: "CANCELLED" } });
  end({ ok: true, value: "too late" });
  expect(await asked).toMatchObject({ ok: false });
  const never = new Promise<Answer>(() => undefined);
  expect((await unlessGivenUp(stop.signal, never)).ok).toBe(false);
});
