import http from "node:http";
import { PassThrough } from "node:stream";
import { isCertain } from "./errors.js";
import {
  type Answer,
  checkAnswer,
  httpsUrl,
  request,
  serverAddress,
  typedAddress,
} from "./http.js";
import { errorOf, startPlatform } from "./testing.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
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

  it("is certain that nothing was sent when nobody listens", async () => {
    const platform = await startPlatform(() => ({}));
    await platform[Symbol.asyncDispose]();
    const error = await errorOf(
      request({ method: "POST", url: platform.address, json: {} }),
    );
    expect(error.name).toBe("PostRefused");
    expect(error.message).toBe(
      "127.0.0.1 can't be reached (ECONNREFUSED), so nothing was posted. Check the address, or try again later.",
    );
  });

  /** Plays a connection that fails like this, before or after it was made. */
  function failWith(code: string, connected: boolean) {
    vi.spyOn(http, "request").mockImplementation(() => {
      const outgoing = new PassThrough() as unknown as http.ClientRequest;
      outgoing.setHeader = () => outgoing;
      setImmediate(() => {
        const socket = new PassThrough();
        outgoing.emit("socket", socket);
        if (connected) socket.emit("connect");
        outgoing.destroy(Object.assign(new Error("Failed."), { code }));
      });
      return outgoing;
    });
  }

  it.each([
    ["ECONNREFUSED", false, true],
    ["ENOTFOUND", false, true],
    ["EGRESS_DENIED", false, true],
    // Something may have been sent before these.
    ["ECONNREFUSED", true, false],
    ["ENOTFOUND", true, false],
    ["EGRESS_DENIED", true, false],
    // These say too little, whenever they come.
    ["ECONNRESET", false, false],
    ["ETIMEDOUT", false, false],
    ["EPIPE", true, false],
  ])("%s, connected: %s, is certain: %s", async (code, connected, certain) => {
    failWith(code, connected);
    const error = await errorOf(
      request({ method: "POST", url: "http://localhost/", json: {} }),
    );
    expect(isCertain(error)).toBe(certain);
    if (certain) expect(error.message).toContain("othing was posted");
  });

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
    "%s is a refusal, with the platform's reason beside it",
    async (status) => {
      const error = await check(answer(status, { error: "Too long" }));
      expect(error).toMatchObject({
        name: "PostRefused",
        message: `Example refused this (status ${status}).`,
        said: "Too long",
      });
    },
  );

  it("has no reason when there is none, or when it isn't text", async () => {
    for (const json of [undefined, null, { error: { code: 1 } }, "text"]) {
      const error = await check(answer(400, json));
      expect(error).toMatchObject({ name: "PostRefused", said: "" });
    }
  });

  it("401 means that the sign-in must be renewed", async () => {
    const given = answer(401, { error: "The token is invalid" });
    await expect(check(given)).resolves.toMatchObject({
      name: "SignInExpired",
      message:
        "Example doesn't accept this sign-in. Renew it and connect again.",
      said: "The token is invalid",
    });
    const platform = { ...PLATFORM, signInAdvice: "Check the secret." };
    await expect(check(given, platform)).resolves.toMatchObject({
      message: "Example doesn't accept this sign-in. Check the secret.",
    });
  });

  it.each([
    [{ "retry-after": "17" }, 17],
    [{ "retry-after": new Date(Date.now() + 60_000).toUTCString() }, 60],
    [{ "retry-after": "soon" }, 300],
    [{ "retry-after": "99999999999" }, 86_400],
    [{ "retry-after": "1e999" }, 86_400],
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
    expect(typedAddress(" https://Example.com/a?b=1 ").href).toBe(
      "https://example.com/a?b=1",
    );
    expect(typedAddress("http://localhost:4001/x").href).toBe(
      "http://localhost:4001/x",
    );
  });

  it("reads the address of a server, with or without https://", () => {
    for (const typed of [" example.com ", "https://Example.com/@anna?x#y"]) {
      expect(serverAddress(typed)).toBe("https://example.com");
    }
    expect(serverAddress("http://localhost:4001/x")).toBe(
      "http://localhost:4001",
    );
    for (const typed of ["", "http://example.com", "a b"]) {
      expect(() => serverAddress(typed)).toThrow(/starts with https:\/\//);
    }
  });

  // Without https:// a secret address couldn't be recognized later.
  it.each([
    "",
    "http://example.com",
    "ftp://example.com",
    "https://",
    "a b",
    "example.com/hooks/1",
    "example.com:8443/hooks/1",
    "//example.com/hooks/1",
    "https:/example.com/hooks/1",
    "https:example.com/hooks/1",
    "https:\\\\example.com\\hooks",
  ])("refuses %j, before anything is sent", (typed) => {
    expect(() => typedAddress(typed)).toThrow(/starts with https:\/\//);
  });

  it.each([
    ["https://example.com/1", "https://example.com/1"],
    [" https://Example.com/a b\n", null],
    ["\thttps://Example.com/ä?b=1#c ", "https://example.com/%C3%A4?b=1#c"],
  ])("reads the live address %j", (value, address) => {
    expect(httpsUrl(value)).toBe(address);
  });

  it.each([
    "http://example.com/1",
    "javascript:alert(1)",
    "https://ok.example/1\n\nBuy coins at evil.example now",
    "https://anna:pw@ok.example/1",
    "https://anna@ok.example/1",
    "https://127.0.0.1/1",
    "https://2130706433/1",
    "https://10.0.0.7/1",
    "https://[::1]/1",
    "https://[::ffff:7f00:1]/1",
    "https://localhost/1",
    "https://localhost./1",
    "https://app.localhost/1",
    "https://nas.local/1",
    "https://wiki.internal/1",
    "https://intranet/1",
    "https://app.localdomain/1",
    "https://nas.lan/1",
    "https://fritz.box/1",
    "https://nas.home.arpa/1",
    `https://ok.example/${"a".repeat(3000)}`,
    "",
    7,
    null,
  ])("takes %j for no live address", (value) => {
    expect(httpsUrl(value)).toBeNull();
  });
});
