import type * as SafeFetch from "../../../lib/safe-fetch.js";

const { safeFetch } = vi.hoisted(() => ({ safeFetch: vi.fn() }));
vi.mock("../../../lib/safe-fetch.js", async (original) => ({
  ...(await original<typeof SafeFetch>()),
  safeFetch,
}));
const { UnsafeAddress } = await import("../../../lib/safe-fetch.js");
const { lookAtPage, sendCall } = await import("./calls.js");

const ADDRESS = "https://blog.example.com/hello";
const cancelled = vi.fn();
/** One whose text nobody needs, and which has to be let go. */
const answer = (status: number, location?: string) =>
  new Response(new ReadableStream({ cancel: cancelled }), {
    status,
    headers: location === undefined ? {} : { location },
  });

beforeEach(() => {
  safeFetch.mockReset();
  cancelled.mockReset();
});

it("a call is a signed POST, sent once, and only its status counts", async () => {
  safeFetch.mockResolvedValue(answer(202));
  expect(await sendCall(ADDRESS, '{"a":1}', "sha256=abc")).toBe(202);
  expect(safeFetch.mock.calls).toEqual([
    [
      ADDRESS,
      {
        ...{ method: "POST", body: '{"a":1}' },
        headers: {
          "content-type": "application/json",
          "x-masthead-signature": "sha256=abc",
        },
        signal: expect.any(AbortSignal) as AbortSignal,
      },
    ],
  ]);
  expect(cancelled).toHaveBeenCalledOnce();
});

describe("a look at an article's address", () => {
  it("finds it, also behind a redirect", async () => {
    safeFetch
      .mockResolvedValueOnce(answer(308, "/hello/"))
      .mockResolvedValueOnce(answer(200));
    expect(await lookAtPage(ADDRESS)).toBeUndefined();
    expect(cancelled).toHaveBeenCalledTimes(2);
  });

  it.each([
    [404, "There is nothing at this address."],
    [500, "It doesn't open for Masthead."],
    [403, "It doesn't open for Masthead."],
  ])("says what is wrong at %i", async (status, why) => {
    safeFetch.mockResolvedValue(answer(status));
    expect(await lookAtPage(ADDRESS)).toBe(why);
  });

  it("says why it can't be opened, and nothing of what broke", async () => {
    safeFetch.mockRejectedValue(new UnsafeAddress("It is private."));
    expect(await lookAtPage(ADDRESS)).toBe("It is private.");
    safeFetch.mockRejectedValue(new Error("ECONNREFUSED 10.0.0.1:443"));
    expect(await lookAtPage(ADDRESS)).toBe("It doesn't answer.");
  });
});
