import { createClient } from "./client.js";
import type { Environment } from "./deps.js";

const KEY = "sk-or-v1-secret";
const TEXT = "The mayor resigns on Monday";
const code = (name: string) => ({ extensions: { code: name } });

interface Call {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

let calls: Call[];
let lines: string[];

beforeEach(() => {
  calls = [];
  lines = [];
});

/** A client whose every request gets this answer. */
function clientWith(
  answer: () => Response | Promise<Response>,
  env: Environment = {},
  key: { key: string; own: boolean } | null = { key: KEY, own: false },
) {
  return createClient(
    {
      fetch: async (url, init = {}) => {
        const body = init.body as string | undefined;
        calls.push({
          url: url as string,
          init,
          body: body ? (JSON.parse(body) as Record<string, unknown>) : {},
        });
        return answer();
      },
      key: () => Promise.resolve(key),
      log: (line) => lines.push(line),
    },
    env,
  );
}

const json =
  (body: unknown, status = 200) =>
  () =>
    Response.json(body, { status });

const said = (content: string, more: object = {}) =>
  json({
    choices: [{ finish_reason: "stop", message: { content } }],
    usage: { cost: 0.0123 },
    ...more,
  });

const chat = (client: ReturnType<typeof createClient>) =>
  client.chat(KEY, {
    model: "anthropic/claude-sonnet-5.6",
    messages: [{ role: "user", content: TEXT }],
    maxTokens: 500,
  });

const CLIP = {
  model: "bytedance/seedance-2.6-flash",
  prompt: TEXT,
  seconds: 5,
  resolution: "720p",
  aspectRatio: "16:9",
};

describe("where a call goes", () => {
  it("is OpenRouter, with its key", async () => {
    const client = clientWith(said("Hello"));
    expect(await client.access("daily")).toEqual({ key: KEY, own: false });
    await chat(client);
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(calls[0].init).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: { authorization: `Bearer ${KEY}` },
    });
  });

  it("is another address with that address's own key only", async () => {
    const env = {
      MASTHEAD_AI_BASE_URL: "http://localhost:19600/v1/",
      MASTHEAD_AI_API_KEY: "local",
    };
    const client = clientWith(said("Hello"), env, { key: KEY, own: true });
    expect(await client.access("daily")).toEqual({ key: "local", own: false });
    await chat(client);
    expect(calls[0].url).toBe("http://localhost:19600/v1/chat/completions");
  });

  it.each(["https://models.example.com/v1", "https://openrouter.ai.evil.com"])(
    "never gives OpenRouter's key to %s",
    async (address) => {
      const client = clientWith(said(""), { MASTHEAD_AI_BASE_URL: address });
      await expect(client.access("daily")).rejects.toThrow(
        /MASTHEAD_AI_API_KEY/,
      );
    },
  );

  it("may be OpenRouter's address for a region, with its key", async () => {
    const env = { MASTHEAD_AI_BASE_URL: "https://eu.openrouter.ai/api/v1" };
    const client = clientWith(said("Hello"), env);
    expect(await client.access("daily")).toEqual({ key: KEY, own: false });
    await chat(client);
    expect(calls[0].url).toMatch(/^https:\/\/eu\.openrouter\.ai\/api\/v1\//);
  });

  it.each([
    "http://openrouter.ai/api/v1",
    "not an address",
    "ftp://models.example.com",
    "https://user:pass@models.example.com/v1",
  ])("is never %s", async (address) => {
    const env = { MASTHEAD_AI_BASE_URL: address, MASTHEAD_AI_API_KEY: "k" };
    await expect(
      clientWith(said(""), env).access("daily"),
    ).rejects.toMatchObject(code("AI_BAD_ADDRESS"));
  });

  it("is nowhere without a key", async () => {
    await expect(
      clientWith(said(""), {}, null).access("daily"),
    ).rejects.toMatchObject(code("AI_NO_KEY"));
    await expect(
      clientWith(said(""), {}, { key: " ", own: true }).access("daily"),
    ).rejects.toMatchObject(code("AI_NO_KEY"));
    await expect(
      clientWith(said(""), {}, { key: "a\nb", own: true }).access("daily"),
    ).rejects.toMatchObject(code("AI_KEY_REFUSED"));
  });
});

describe("chat", () => {
  it("asks providers that keep nothing, and gives the text and its cost", async () => {
    const client = clientWith(said("Hello"));
    expect(await chat(client)).toEqual({
      ok: true,
      value: { text: "Hello", cut: false },
      costUsd: 0.0123,
      searched: false,
    });
    expect(calls[0].body).toEqual({
      model: "anthropic/claude-sonnet-5.6",
      messages: [{ role: "user", content: TEXT }],
      max_tokens: 500,
      plugins: [{ id: "web", enabled: false }],
      provider: { zdr: true, data_collection: "deny" },
    });
  });

  it("has 90 seconds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    await chat(clientWith(said("Hello")));
    expect(timeout).toHaveBeenCalledWith(90_000);
    expect(calls[0].init.signal).toBe(timeout.mock.results[0].value);
    timeout.mockRestore();
  });

  it("says when the answer was cut off", async () => {
    const cut = { finish_reason: "length", message: { content: "Hel" } };
    expect(await chat(clientWith(said("", { choices: [cut] })))).toMatchObject({
      value: { text: "Hel", cut: true },
    });
  });

  it.each([undefined, null, "0.1", -1, NaN])(
    "doesn't know the cost if the answer says %s",
    async (cost) => {
      const outcome = await chat(
        clientWith(said("Hello", { usage: { cost } })),
      );
      expect(outcome).toMatchObject({ ok: true, costUsd: null });
    },
  );

  it("adds what a provider bills by itself", async () => {
    const usage = {
      cost: 0.01,
      is_byok: true,
      cost_details: { upstream_inference_cost: 0.2 },
    };
    expect(await chat(clientWith(said("Hello", { usage })))).toMatchObject({
      costUsd: expect.closeTo(0.21, 9) as number,
    });
    const unknown = { cost: 0, is_byok: true };
    expect(
      await chat(clientWith(said("Hello", { usage: unknown }))),
    ).toMatchObject({ costUsd: null });
  });

  it.each([
    [400, {}, "AI_NOT_TAKEN"],
    [400, { error_type: "context_length_exceeded" }, "AI_TOO_LONG"],
    [401, {}, "AI_KEY_REFUSED"],
    [402, {}, "AI_NO_CREDIT"],
    [402, { limit_source: "openrouter_in_flight_budget" }, "AI_BUSY"],
    [403, {}, "AI_REFUSED"],
    [403, { limit_source: "openrouter_key_limit" }, "AI_NO_CREDIT"],
    [403, { error_type: "permission_denied" }, "AI_KEY_REFUSED"],
    [404, {}, "AI_MODEL_GONE"],
    [413, {}, "AI_TOO_LONG"],
    [429, {}, "AI_BUSY"],
    [502, {}, "AI_BUSY"],
    [503, {}, "AI_BUSY"],
    [529, {}, "AI_BUSY"],
  ])(
    "answered %s %o is %s, and cost nothing",
    async (status, metadata, name) => {
      const error = { code: status, message: `${TEXT} ${KEY}`, metadata };
      expect(await chat(clientWith(json({ error }, status)))).toMatchObject({
        ok: false,
        costUsd: 0,
        error: code(name),
      });
      expect(calls).toHaveLength(1);
    },
  );

  it.each([502, 503, 529])(
    "answered %s by another service may have cost something",
    async (status) => {
      const env = {
        MASTHEAD_AI_BASE_URL: "https://models.example.com/v1",
        MASTHEAD_AI_API_KEY: "k",
      };
      const answer = json({ error: { code: status } }, status);
      expect(await chat(clientWith(answer, env))).toMatchObject({
        ok: false,
        costUsd: null,
      });
    },
  );

  it.each([408, 500, 504, 524])(
    "answered %s is unclear, and isn't tried again",
    async (status) => {
      const client = clientWith(json({ error: { code: status } }, status));
      expect(await chat(client)).toMatchObject({
        ok: false,
        costUsd: null,
        error: code("AI_UNCLEAR"),
      });
      expect(calls).toHaveLength(1);
    },
  );

  it("is unclear if something on the way answers for the service", async () => {
    const client = clientWith(
      () => new Response("<h1>Bad gateway</h1>", { status: 502 }),
    );
    expect(await chat(client)).toMatchObject({
      costUsd: null,
      error: code("AI_UNCLEAR"),
    });
  });

  it("is unclear if the connection breaks or the time is up", async () => {
    for (const broken of [
      new TypeError(`fetch failed ${KEY}`),
      new DOMException("The operation timed out", "TimeoutError"),
      Object.assign(new TypeError("fetch failed"), {
        cause: { code: "ECONNRESET" },
      }),
    ]) {
      expect(
        await chat(clientWith(() => Promise.reject(broken))),
      ).toMatchObject({ costUsd: null, error: code("AI_UNCLEAR") });
    }
    expect(calls).toHaveLength(3);
  });

  it("cost nothing if it never reached the service", async () => {
    for (const reason of ["ENOTFOUND", "ECONNREFUSED", "EAI_AGAIN"]) {
      const broken = Object.assign(new TypeError("fetch failed"), {
        cause: { code: reason },
      });
      expect(
        await chat(clientWith(() => Promise.reject(broken))),
      ).toMatchObject({ costUsd: 0, error: code("AI_UNREACHABLE") });
    }
  });

  it("can fail with a status of 200", async () => {
    const failed = json({ error: { code: 503, message: TEXT } });
    expect(await chat(clientWith(failed))).toMatchObject({
      ok: false,
      costUsd: null,
      error: code("AI_BUSY"),
    });
    const refusal = json({
      choices: [{ finish_reason: "content_filter", message: { content: "" } }],
      usage: { cost: 0.002 },
    });
    expect(await chat(clientWith(refusal))).toMatchObject({
      ok: false,
      costUsd: 0.002,
      error: code("AI_REFUSED"),
    });
  });

  it("is unclear if the answer holds neither a message nor an error", async () => {
    const empty = json({ choices: [], usage: { cost: 0.01 } });
    for (const [answer, costUsd] of [
      [json({}), null],
      [json({ error: "no" }), null],
      [empty, 0.01],
    ] as const) {
      expect(await chat(clientWith(answer))).toMatchObject({
        ok: false,
        costUsd,
        error: code("AI_UNCLEAR"),
      });
    }
  });

  it("is unclear if the answer isn't JSON, or has no end", async () => {
    expect(await chat(clientWith(() => new Response("<html>")))).toMatchObject({
      costUsd: null,
      error: code("AI_UNCLEAR"),
    });

    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent++;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    expect(await chat(clientWith(() => new Response(endless)))).toMatchObject({
      costUsd: null,
      error: code("AI_UNCLEAR"),
    });
    expect(sent).toBeLessThan(20);
  });

  it("puts neither the key nor the text into a log or an error", async () => {
    const answers = [
      json({ error: { code: 400, message: `${TEXT} ${KEY}` } }, 400),
      json({ error: { code: 500, message: `${TEXT} ${KEY}` } }, 500),
      json({ error: { code: TEXT, message: KEY } }),
      () => new Response(`${TEXT} ${KEY}`),
      () => Promise.reject(new TypeError(`${TEXT} ${KEY}`)),
    ];
    for (const answer of answers) {
      const outcome = await chat(clientWith(answer));
      if (outcome.ok) throw new Error("should fail");
      lines.push(
        JSON.stringify(outcome),
        String(outcome.error),
        outcome.error.stack ?? "",
      );
    }
    expect(lines.length).toBeGreaterThan(answers.length * 3 - 1);
    expect(lines.join("\n")).not.toContain(KEY);
    expect(lines.join("\n")).not.toContain("mayor");
  });
});

describe("images", () => {
  const PNG = Buffer.from("89504e470d0a1a0a", "hex");
  const image = { b64_json: PNG.toString("base64"), media_type: "image/png" };
  const ask = (client: ReturnType<typeof createClient>) =>
    client.images(KEY, {
      model: "google/gemini-nano-banana-3",
      prompt: "A quiet harbour",
      count: 2,
      resolution: "1K",
      aspectRatio: "4:5",
      from: "data:image/png;base64,AAAA",
    });

  it("sends what is asked for, with zero retention", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const answer = { data: [image, image], usage: { cost: 0.08 } };
    const outcome = await ask(clientWith(json(answer)));
    expect(outcome).toMatchObject({ ok: true, costUsd: 0.08 });
    expect(outcome.ok && outcome.value.map((one) => Buffer.from(one))).toEqual([
      PNG,
      PNG,
    ]);
    expect(timeout).toHaveBeenCalledWith(180_000);
    timeout.mockRestore();
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/images");
    expect(calls[0].body).toEqual({
      model: "google/gemini-nano-banana-3",
      prompt: "A quiet harbour",
      n: 2,
      resolution: "1K",
      aspect_ratio: "4:5",
      input_references: [
        {
          type: "image_url",
          image_url: { url: "data:image/png;base64,AAAA" },
        },
      ],
      provider: { zdr: true, data_collection: "deny" },
    });
  });

  it("leaves out what isn't an image in the answer", async () => {
    const data = [image, { url: "https://example.com/a.png" }, { b64_json: 1 }];
    const outcome = await ask(clientWith(json({ data, usage: { cost: 1 } })));
    expect(outcome.ok && outcome.value).toHaveLength(1);
  });

  it("cost nothing if the service says that they failed", async () => {
    for (const answer of [503, 500]) {
      const failed = json({ error: { code: answer } });
      expect(await ask(clientWith(failed))).toMatchObject({
        ok: false,
        costUsd: 0,
        error: code("AI_BUSY"),
      });
    }
  });
});

describe("videos", () => {
  it("start without zero retention, which no video has", async () => {
    const client = clientWith(
      json({ id: "job-1", status: "pending", polling_url: "x" }, 202),
    );
    const outcome = await client.startVideo(KEY, {
      ...CLIP,
      audio: false,
      firstFrame: "data:image/png;base64,AAAA",
    });
    expect(outcome).toMatchObject({ ok: true, value: "job-1" });
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/videos");
    expect(calls[0].body).toEqual({
      model: "bytedance/seedance-2.6-flash",
      prompt: TEXT,
      duration: 5,
      resolution: "720p",
      aspect_ratio: "16:9",
      generate_audio: false,
      frame_images: [
        {
          type: "image_url",
          image_url: { url: "data:image/png;base64,AAAA" },
          frame_type: "first_frame",
        },
      ],
      provider: { data_collection: "deny" },
    });
  });

  it.each([500, 502, 503, 529])(
    "may have started after an answer of %s",
    async (status) => {
      const client = clientWith(json({ error: { code: status } }, status));
      expect(await client.startVideo(KEY, CLIP)).toMatchObject({
        ok: false,
        costUsd: null,
        error: code("AI_UNCLEAR"),
      });
    },
  );

  it.each([{}, { id: 7 }, { id: "" }, { id: "../../key" }])(
    "are unclear when the answer names no job: %o",
    async (answer) => {
      const outcome = await clientWith(json(answer, 202)).startVideo(KEY, CLIP);
      expect(outcome).toMatchObject({ ok: false, costUsd: null });
    },
  );

  it("cost nothing when they are refused", async () => {
    const client = clientWith(json({ error: { code: 400 } }, 400));
    expect(await client.startVideo(KEY, CLIP)).toMatchObject({
      ok: false,
      costUsd: 0,
      error: code("AI_NOT_TAKEN"),
    });
  });

  it("tell their state by the job's id, at the service's own address", async () => {
    const client = clientWith(
      json({
        status: "completed",
        polling_url: "https://evil.example.com",
        usage: { cost: 0.4 },
      }),
    );
    expect(await client.videoState(KEY, "job-1")).toEqual({
      state: "completed",
      costUsd: 0.4,
      refused: false,
    });
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/videos/job-1");
    expect(calls[0].init.method).toBe("GET");
  });

  it("say whether they failed because of content rules, without the reason", async () => {
    const error = `Content policy violation: ${TEXT}`;
    const state = await clientWith(
      json({ status: "failed", error }),
    ).videoState(KEY, "job-1");
    expect(state).toEqual({ state: "failed", costUsd: null, refused: true });
  });

  it("have no state while the service gives none", async () => {
    for (const answer of [
      json({ error: { code: 500 } }, 500),
      json({ error: { code: 404 } }, 404),
      json({}),
      () => Promise.reject(new TypeError("fetch failed")),
    ]) {
      expect(await clientWith(answer).videoState(KEY, "job-1")).toBeNull();
    }
  });

  it("are fetched with the key, and only up to 100 MB", async () => {
    const client = clientWith(() => new Response("film"));
    const file = await client.videoFile(KEY, "job-1");
    expect(file instanceof Uint8Array && Buffer.from(file).toString()).toBe(
      "film",
    );
    expect(calls[0].url).toBe(
      "https://openrouter.ai/api/v1/videos/job-1/content?index=0",
    );
    const huge = clientWith(
      () =>
        new Response("film", {
          headers: { "content-length": String(101 * 1024 * 1024) },
        }),
    );
    expect(await huge.videoFile(KEY, "job-1")).toBe("too-large");
  });

  it.each([
    [410, "gone"],
    [404, "later"],
    [409, "later"],
    [500, "later"],
  ])("answered %s are %s", async (status, answer) => {
    const client = clientWith(() => new Response("", { status }));
    expect(await client.videoFile(KEY, "job-1")).toBe(answer);
  });
});

describe("lists", () => {
  it("are read without the key", async () => {
    const client = clientWith(json({ data: [1] }));
    expect(await client.list("/models")).toEqual({ data: [1] });
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/models");
    expect(JSON.stringify(calls[0].init)).not.toContain(KEY);
  });

  it("say plainly that they can't be read", async () => {
    for (const answer of [
      json({}, 500),
      () => new Response("<html>"),
      () => Promise.reject(new TypeError("fetch failed")),
    ]) {
      await expect(clientWith(answer).list("/models")).rejects.toMatchObject(
        code("AI_NO_LIST"),
      );
    }
  });
});
