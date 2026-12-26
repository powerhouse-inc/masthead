import { meaningOf, shortened, type Known } from "./results.js";

const AT = "2026-01-05T09:00:00.000Z";
const LOOK = "Look at @ada.";
const row = { unsure: false, failures: 0, handed_at: null as string | null };
const situation = { isAwaited: false, channel: "Slack", where: LOOK };
const mean = (
  result: Known,
  more: Partial<typeof row & typeof situation> = {},
) => meaningOf({ ...row, ...more }, result, AT, { ...situation, ...more });

const REFUSED = { kind: "refused", reason: "Too long." } as const;
const NOT_SENT = { kind: "not-sent", reason: "Busy." } as const;
const STOPPED = { kind: "stopped", reason: "Off." } as const;
const UNCLEAR = { kind: "unclear", reason: "It broke off." } as const;

describe("what a result means", () => {
  it("is SENT with its link, if that is one", () => {
    const url = "https://a.example/1";
    expect(mean({ kind: "sent", url })).toEqual({ status: "SENT", url });
    for (const other of [
      ...["not a link", "http://a.example/1", undefined],
      ...["https://a.example/{link}", "https://a.example/1\nhttps://b.example"],
    ]) {
      expect(mean({ kind: "sent", url: other })).toEqual({ status: "SENT" });
    }
    // In the one form that everybody reads the same.
    expect(mean({ kind: "sent", url: "https://a.example/ü\n" }).url).toBe(
      "https://a.example/%C3%BC",
    );
  });

  it("asks for the link if others wait for it", () => {
    expect(mean({ kind: "sent" }, { isAwaited: true })).toMatchObject({
      status: "NEEDS_ACTION",
      error: expect.stringMatching(/is out, .*Slack gave no link/) as string,
    });
  });

  it("is a new delivery after a certain refusal, and the same one after 'not sent'", () => {
    const limited = { ...REFUSED, retryAfterMs: 90_000 };
    expect(mean(limited).again).toEqual({
      isNewId: true,
      notBefore: "2026-01-05T09:01:30.000Z",
    });
    // The channel said it then, whenever anybody reads it.
    const at = "2026-01-02T08:00:00.000Z";
    const due = "2026-01-02T08:01:30.000Z";
    expect(mean({ ...limited, at }).again).toEqual({
      ...{ isNewId: true, notBefore: due, dueAt: due },
    });
    // Without a date, no later than it can have been.
    expect(mean(limited, { handed_at: at }).again).toEqual({
      ...{ isNewId: true, notBefore: "2026-01-05T09:01:30.000Z", dueAt: due },
    });
    expect(mean(NOT_SENT, { handed_at: at }).again).toEqual({
      isNewId: false,
      notBefore: "2026-01-05T09:00:30.000Z",
    });
  });

  it("is tried again so often, and then a person is told", () => {
    const turns = (result: Known) => {
      let failures = 0;
      while (mean(result, { failures }).status === "QUEUED") failures++;
      expect(mean(result, { failures }).status).toBe("FAILED");
      return failures;
    };
    expect(turns({ ...REFUSED, retryAfterMs: 1000 })).toBe(5);
    expect(turns(NOT_SENT)).toBe(4);
    expect(turns(REFUSED)).toBe(0);
    expect(turns(STOPPED)).toBe(0);
    // Tomorrow would be a surprise.
    expect(turns({ ...REFUSED, retryAfterMs: 86_400_000 })).toBe(0);
  });

  it("is never better than unclear once nobody knew", () => {
    expect(mean(UNCLEAR)).toEqual({
      status: "UNCLEAR",
      error: `It broke off. ${LOOK}`,
    });
    for (const result of [
      REFUSED,
      { ...REFUSED, retryAfterMs: 1000 },
      NOT_SENT,
      STOPPED,
      UNCLEAR,
    ]) {
      const { status, error, again } = mean(result, { unsure: true });
      expect([status, again]).toEqual(["UNCLEAR", undefined]);
      expect(error).toContain(LOOK);
    }
    expect(mean({ kind: "sent" }, { unsure: true }).status).toBe("SENT");
  });

  it("is told in few words, with what to do about it", () => {
    const page = `Bad gateway 👋 ${"<p>x</p>".repeat(5000)} Look at the channel before you send it again.`;
    for (const unsure of [false, true]) {
      const { error = "" } = mean(
        { kind: "unclear", reason: page },
        { unsure },
      );
      expect(error.length).toBeLessThanOrEqual(501);
      expect(error).toMatch(
        /^Bad gateway 👋 .* … .* before you send it again\. /,
      );
      expect(error.endsWith(LOOK)).toBe(true);
    }
    expect(shortened("👋".repeat(20), 9)).toBe("👋👋👋 … 👋👋👋");
    expect(shortened("Short.")).toBe("Short.");
  });
});
