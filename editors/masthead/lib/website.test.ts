import { describe, expect, it } from "vitest";
import { roomFor, SAMPLE_AT } from "../dev/testing.js";
import type { SiteCall } from "./newsroom.js";
import {
  callSays,
  choiceOf,
  linksSay,
  removalSays,
  testStands,
} from "./website.js";

const { room } = roomFor("noor");
const NEWS = "https://news.example/a/{slug}";
const call = (change: Partial<SiteCall>): { lastCall: SiteCall } => ({
  lastCall: {
    ...{ event: "blog.changed", tries: 1, ok: true, problem: null },
    ...{ at: "2027-01-12T09:00:00.000Z", ...change },
  },
});

describe("one's own website", () => {
  it("says what becomes of links that are out already", () => {
    expect(linksSay(null, NEWS)).toBe(
      "New links lead to news.example. Links that are out already lead to the built-in blog, and go on working.",
    );
    expect(linksSay(NEWS, null)).toMatch(
      /built in\. .* lead to news\.example, and work only as long as/,
    );
    expect(linksSay(NEWS, NEWS)).toBeNull();
    expect(choiceOf("  ", " https://a.example ")).toEqual({
      ...{ address: null, refreshUrl: "https://a.example" },
    });
  });

  it("says that a call has worked only once the website took it", () => {
    const says = (change: Partial<SiteCall>) =>
      callSays(call(change), room, SAMPLE_AT);
    expect(says({})?.text).toMatch(/^Your website took the last call, today/);
    expect(says({ ok: null })?.text).toBe("Masthead is calling your website.");
    const problem = "It doesn't answer.";
    expect(says({ ok: null, problem })).toMatchObject({
      isBad: true,
      text: expect.stringMatching(
        /hasn’t taken .* It doesn’t answer\. /,
      ) as string,
    });
    const gone = says({ ok: false, problem, event: "article.removed" });
    expect(gone?.text).toMatch(/may still show an article/);
    expect(callSays({ lastCall: null }, room, SAMPLE_AT)).toBeNull();
  });

  it("isn't said to have lost an article before it has heard", () => {
    const address = NEWS;
    expect(removalSays({ address: null, lastCall: null })).toBeNull();
    const removed = { event: "article.removed" };
    expect(removalSays({ address, ...call(removed) })).toMatch(/was told/);
    for (const change of [{}, { ...removed, ok: null }]) {
      expect(removalSays({ address, ...call(change) })).toMatch(
        /may still show it/,
      );
    }
    expect(removalSays({ address, lastCall: null })).toMatch(/may still show/);
  });

  it("counts only a call that came after the press as a test", () => {
    const at = Date.parse(call({}).lastCall.at);
    expect(testStands(call({}), at + 1)).toBe("nothing");
    expect(testStands(call({ ok: null }), at)).toBe("calling");
    expect(testStands(call({ ok: null, problem: "No." }), at)).toBe("over");
    expect(testStands(call({}), at)).toBe("over");
  });
});
