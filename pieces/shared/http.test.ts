import { isCertain } from "./errors.js";
import {
  type Answer,
  checkAnswer,
  httpsUrl,
  request,
  typedAddress,
} from "./http.js";
import { errorOf, startPlatform } from "./testing.js";

afterEach(() => {
  vi.useRealTimers();
});

const PLATFORM = {
  name: "Example",
  reason: ({ json }: Answer) => (json as { error?: unknown } | null)?.error,
};

const answer = (status: number, json?: unknown, headers = {}): Answer => ({
  status,
  headers,
  json,
  text: json === undefined ? "" : JSON.stringify(json),
});

describe("request", () => {
  it("sends JSON and reads JSON", async () => {
    await using platform = await startPlatform(() => ({
      status: 201,
      headers: { "x-extra": "yes" },
      json: { id: "1" },
    }));
    const result = await request({
      method: "POST",
      url: `${platform.address}/posts?a=1`,
      headers: { Authorization: "Bearer t" },
      json: { text: "Grüße 👋" },
    });
    expect(result).toMatchObject({
      status: 201,
      json: { id: "1" },
      text: '{"id":"1"}',
      headers: { "x-extra": "yes" },
    });
    const [sent] = platform.requests;
    expect(sent).toMatchObject({
      method: "POST",
      path: "/posts?a=1",
      headers: {
        authorization: "Bearer t",
        "content-type": "application/json",
        accept: "application/json",
      },
    });
    expect(JSON.parse(sent.body.toString())).toEqual({ text: "Grüße 👋" });
  });

  it("sends a form with a file, and a form with fields only", async () => {
    await using platform = await startPlatform(() => ({}));
    const form = new FormData();
    form.set("description", "A cat");
    form.set("file", new File(["bytes"], "image.png", { type: "image/png" }));
    const url = platform.address;
    await request({ method: "POST", url, form });
    await request({
      method: "POST",
      url,
      form: new URLSearchParams({ a: "1 2" }),
    });

    const [first, second] = platform.requests;
    expect(first.headers["content-type"]).toMatch(
      /^multipart\/form-data; boundary=/,
    );
    expect(first.headers["content-length"]).toBe(String(first.body.length));
    expect(first.body.toString()).toMatch(
      /name="description"\r\n\r\nA cat[^]*filename="image.png"\r\nContent-Type: image\/png\r\n\r\nbytes/,
    );
    expect(second.headers["content-type"]).toMatch(
      /^application\/x-www-form-urlencoded/,
    );
    expect(second.body.toString()).toBe("a=1+2");
  });

  it("sends a form that any server can read, whatever is in it", async () => {
    await using platform = await startPlatform(() => ({}));
    const form = new FormData();
    form.set('a "name"', "Line 1\nLine 2 – Grüße 👋");
    form.set("file", new File(["--x\r\n\0"], 'my "cat".bin'));
    await request({ method: "POST", url: platform.address, form });

    const [{ headers, body }] = platform.requests;
    const read = await new Response(new Uint8Array(body), {
      headers: { "content-type": headers["content-type"] ?? "" },
    }).formData();
    const [[name, text], [, file]] = [...read];
    expect(name).toBe('a "name"');
    expect(text).toBe("Line 1\r\nLine 2 – Grüße 👋");
    expect((file as File).name).toBe('my "cat".bin');
    await expect((file as File).text()).resolves.toBe("--x\r\n\0");
  });

  it("sends a body as it is", async () => {
    await using platform = await startPlatform(() => ({}));
    await request({
      method: "PUT",
      url: platform.address,
      headers: { "content-type": "image/png" },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(platform.requests[0].headers["content-type"]).toBe("image/png");
    expect([...platform.requests[0].body]).toEqual([1, 2, 3]);
  });

  it("has no JSON when the answer is something else", async () => {
    await using platform = await startPlatform(() => ({ body: "<p>Hi</p>" }));
    const result = await request({ method: "GET", url: platform.address });
    expect(result).toMatchObject({ json: undefined, text: "<p>Hi</p>" });
  });

  it("follows no redirect, and never sends twice", async () => {
    // Node's own fetch sends a POST again after a 421.
    for (const status of [301, 302, 303, 307, 308, 401, 421, 503]) {
      await using platform = await startPlatform(() => ({
        status,
        headers: { location: "/elsewhere" },
      }));
      const result = await request({
        method: "POST",
        url: platform.address,
        json: {},
      });
      expect(result.status).toBe(status);
      expect(platform.requests).toHaveLength(1);
    }
  });

  it("gives up on an answer over 5 MB", async () => {
    const body = Buffer.alloc(5 * 1024 * 1024 + 1, "a");
    for (const headers of [
      { "transfer-encoding": "chunked" },
      { "content-length": String(body.length) },
    ] as Record<string, string>[]) {
      await using platform = await startPlatform(() => ({ body, headers }));
      const error = await errorOf(
        request({ method: "GET", url: platform.address }),
      );
      expect(error.message).toMatch(/more than 5 MB/);
      expect(isCertain(error)).toBe(false);
    }
  });

  it("gives up at the deadline, also in the middle of an answer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await using platform = await startPlatform(() => "hang");
    const failed = errorOf(
      request({ method: "POST", url: platform.address, timeoutMs: 5000 }),
    );
    await vi.waitFor(() => expect(platform.requests).toHaveLength(1));
    vi.advanceTimersByTime(5000);
    const error = await failed;
    expect(error.message).toBe("127.0.0.1 didn't answer within 5 seconds.");
    expect(isCertain(error)).toBe(false);
  });

  it.each(["drop", "cut"] as const)(
    "says that the connection broke: %s",
    async (reply) => {
      await using platform = await startPlatform(() => reply);
      const error = await errorOf(
        request({ method: "POST", url: platform.address, json: {} }),
      );
      expect(error.message).toMatch(/^The connection to 127\.0\.0\.1 failed/);
      expect(isCertain(error)).toBe(false);
      expect(platform.requests).toHaveLength(1);
    },
  );

  it("sends nothing over http, except on this computer", async () => {
    const error = await errorOf(
      request({ method: "GET", url: "http://example.com/" }),
    );
    expect(error.name).toBe("PostRefused");
    expect(error.message).toMatch(/https:\/\//);
  });
});

describe("checkAnswer", () => {
  const check = (given: Answer, platform = PLATFORM) =>
    errorOf(Promise.resolve().then(() => checkAnswer(given, platform)));

  it("accepts every 2xx", () => {
    for (const status of [200, 201, 202, 204, 206]) {
      expect(() => checkAnswer(answer(status), PLATFORM)).not.toThrow();
    }
  });

  it.each([400, 403, 404, 413, 422])(
    "%s is a refusal, with the platform's reason",
    async (status) => {
      const error = await check(
        answer(status, { error: "Text is\n too long" }),
      );
      expect(error.name).toBe("PostRefused");
      expect(error.message).toBe("Example refused this: Text is too long.");
    },
  );

  it("says so when there is no reason, or one that isn't text", async () => {
    for (const json of [undefined, null, { error: { code: 1 } }, "text"]) {
      const error = await check(answer(400, json));
      expect(error.message).toBe(
        "Example refused this without giving a reason (status 400).",
      );
    }
  });

  it("takes the tags out of a reason", async () => {
    const error = await check(answer(400, { error: "<b>Too</b> long!" }));
    expect(error.message).toBe("Example refused this: Too long!");
  });

  it("401 means that the sign-in must be renewed", async () => {
    const error = await check(answer(401, { error: "The token is invalid" }));
    expect(error.name).toBe("SignInExpired");
    expect(error.message).toBe(
      "Example doesn't accept this sign-in: The token is invalid. Renew it and connect again.",
    );
  });

  it.each([
    [{ "retry-after": "17" }, 17],
    [{ "retry-after": new Date(Date.now() + 60_000).toUTCString() }, 60],
    [{ "retry-after": "soon" }, 300],
    [{}, 300],
  ])("429 with %o says when to try again", async (headers, seconds) => {
    const error = await check(answer(429, undefined, headers));
    expect(error.name).toBe("RateLimited");
    const said = Number(/retry after (\d+) s$/.exec(error.message)?.[1]);
    expect(Math.abs(said - seconds)).toBeLessThanOrEqual(1);
  });

  it("429 can be read the platform's own way", async () => {
    const platform = { ...PLATFORM, retryAfter: () => 42 };
    const error = await check(answer(429), platform);
    expect(error.message).toMatch(/retry after 42 s$/);
  });

  it.each([301, 307, 308])("%s: the address is wrong", async (status) => {
    const error = await check(
      answer(status, undefined, { location: "https://www.example.com/x?k=1" }),
    );
    expect(error.name).toBe("PostRefused");
    expect(error.message).toBe(
      "Example has moved to https://www.example.com. Check the address in the connection.",
    );
  });

  it.each([302, 303])(
    "%s is unclear: many servers answer a form like that once they took it",
    async (status) => {
      const error = await check(answer(status));
      expect(isCertain(error)).toBe(false);
      expect(error.message).toMatch(/Check the address/);
    },
  );

  it.each([304, 408, 409, 421, 500, 502, 503])(
    "%s is unclear",
    async (status) => {
      const error = await check(answer(status, { error: "Oh no" }));
      expect(isCertain(error)).toBe(false);
      expect(error.message).toContain(String(status));
    },
  );

  it("a refusal that may follow a post is unclear", async () => {
    const platform = {
      ...PLATFORM,
      mayBeOnline: ({ json }: Answer) =>
        (json as { error?: string }).error === "Duplicate",
    };
    const unclear = await check(answer(422, { error: "Duplicate" }), platform);
    expect(isCertain(unclear)).toBe(false);
    const clear = await check(answer(422, { error: "Too long" }), platform);
    expect(clear.name).toBe("PostRefused");
  });
});

describe("addresses", () => {
  it("reads what a person types", () => {
    expect(typedAddress(" example.com ").href).toBe("https://example.com/");
    expect(typedAddress("https://example.com/a?b=1").href).toBe(
      "https://example.com/a?b=1",
    );
    expect(typedAddress("http://localhost:4001/x").href).toBe(
      "http://localhost:4001/x",
    );
  });

  it.each(["", "http://example.com", "ftp://example.com", "https://", "a b"])(
    "refuses %j, before anything is sent",
    (typed) => {
      expect(() => typedAddress(typed)).toThrow(/starts with https:\/\//);
    },
  );

  it("takes only an https address as a live one", () => {
    expect(httpsUrl("https://example.com/1")).toBe("https://example.com/1");
    for (const other of ["http://example.com/1", "javascript:1", "", 7, null]) {
      expect(httpsUrl(other)).toBeNull();
    }
  });
});
