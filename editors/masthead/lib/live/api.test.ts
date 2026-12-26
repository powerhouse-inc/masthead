import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApi, type Fetch } from "./api.js";
import { NoAnswer, NotLetIn, Refused, SignedOut } from "./errors.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const apiWith = (fetch: Fetch, token: string | null = "token") =>
  createApi({
    ...{ base: "https://board.example/sub", driveId: "drive", fetch },
    desk: {
      address: "0xada",
      token: () => Promise.resolve(token),
      sign: (_, actions) => Promise.resolve(actions),
      recheck: () => Promise.resolve(),
    },
  });
const answers = (body: unknown, status = 200): Fetch =>
  vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
/** What it ends in, if that isn't a value. */
const endOf = (task: Promise<unknown>) =>
  task.then(
    () => "it worked",
    (error: unknown) => error,
  );

it("asks with the person's token, and gives what the field gives", async () => {
  const fetch = answers({ data: { mastheadTime: "now" } });
  const value = await apiWith(fetch).call("{ mastheadTime }", { a: 1 });
  expect(value).toBe("now");
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe("https://board.example/sub/graphql/masthead-api");
  expect(init.headers).toMatchObject({ authorization: "Bearer token" });
  expect(JSON.parse(init.body as string)).toEqual({
    query: "{ mastheadTime }",
    variables: { a: 1 },
  });
});

it("says the API's no, with all that the page needs", async () => {
  const extensions = { code: "CONFLICT", contentRevision: 4 };
  const fetch = answers({ errors: [{ message: "Newer.", extensions }] }, 400);
  const error = await endOf(apiWith(fetch).call(""));
  expect(error).toBeInstanceOf(Refused);
  expect(error).toMatchObject({
    ...{ message: "Newer.", code: "CONFLICT", more: { contentRevision: 4 } },
  });
});

it.each([
  ["a broken connection", () => Promise.reject(new TypeError("fetch"))],
  ["a server that is starting", answers({ error: "Starting" }, 503)],
  ["one without the API", answers({}, 404)],
  ["a page of a proxy", () => Promise.resolve(new Response("<html>"))],
] as [string, Fetch][])("knows nothing after %s", async (_, fetch) => {
  expect(await endOf(apiWith(fetch).call(""))).toBeInstanceOf(NoAnswer);
});

it("doesn't wait forever, neither for the answer nor for its end", async () => {
  const never: Fetch = (_, { signal }) =>
    new Promise((_go, stop) => {
      signal!.addEventListener("abort", () => stop(new Error("aborted")));
    });
  const endless: Fetch = (_, { signal }) =>
    Promise.resolve(
      new Response(
        new ReadableStream({
          start: (body) =>
            signal!.addEventListener("abort", () => body.error("aborted")),
        }),
      ),
    );
  for (const fetch of [never, endless]) {
    const end = endOf(apiWith(fetch).call("", {}, { limit: 1000 }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(await end).toBeInstanceOf(NoAnswer);
  }
});

it("tells a sign-in that isn't taken from one that has ended", async () => {
  const fetch = answers({ error: "Credentials no longer valid" }, 401);
  expect(await endOf(apiWith(fetch).call(""))).toBeInstanceOf(NotLetIn);
  const out = answers({ data: { a: 1 } });
  expect(await endOf(apiWith(out, null).call(""))).toBeInstanceOf(SignedOut);
  // Nothing goes out in nobody's name, or in that of somebody else.
  expect(out).not.toHaveBeenCalled();
  expect(await apiWith(out, null).call("", {}, { isOpen: true })).toBe(1);
});
