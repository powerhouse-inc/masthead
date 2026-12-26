import markdownit from "markdown-it";
import type { PublishInput } from "../../integrations/types.js";
import { buttondown as buttondownModule } from "../../integrations/buttondown/module.js";
import { isCertain } from "../shared/errors.js";
import {
  PNG,
  type Received,
  redirectHttps,
  type Reply,
  runPublish,
  startPlatform,
  testsOfConnection,
  testsOfPublishing,
  WHOLE_INPUT,
} from "../shared/testing.js";
import { buttondown } from "./index.js";
import { buttondownPublishAction } from "./lib/actions/publish.js";
import { buttondownAuth } from "./lib/auth.js";
import { markdownForEmail } from "../../lib/sent/buttondown.js";

const KEY = "b0bb1e55-4711-4a1b-9c1d-geheim000001";
const LIVE = "https://buttondown.com/tide/archive/a-title/";
const COVER = "https://masthead.example/masthead/m/1";

const publish = (address: string, input: PublishInput) => {
  redirectHttps(address);
  return runPublish(buttondownPublishAction, { apiKey: ` ${KEY}\n` }, input);
};

const sentJson = ({ body }: Received) =>
  JSON.parse(body.toString()) as Record<string, unknown>;

/** Only this status sends anything. */
const isPost = ({ body }: Received) => body.includes("about_to_send");

const NEWSLETTER = {
  id: "news_1",
  username: "tide",
  name: "Tide letter",
  test_mode: false,
  archive_visibility: "enabled",
  // Buttondown gives a primary key back.
  api_key: KEY,
};
const EMAIL = {
  id: "em_1",
  status: "draft",
  absolute_url: LIVE,
  // To all subscribers.
  filters: { filters: [], groups: [], predicate: "and" },
  email_type: "public",
  metadata: { masthead_delivery: "delivery-1" },
};

/** Buttondown, when all goes well. */
function reply({ method, path, ...request }: Received): Reply {
  switch (`${method} ${path.split("?")[0]}`) {
    case "GET /v1/newsletters":
      return { json: { results: [NEWSLETTER], count: 1 } };
    case "GET /v1/subscribers":
      return { json: { results: [{ email_address: "x@y.z" }], count: 1284 } };
    case "GET /v1/emails":
      return { json: { results: [], count: 0 } };
    case "POST /v1/emails":
      return { status: 201, json: EMAIL };
    case "GET /v1/emails/em_1":
      return { json: { ...EMAIL, status: "in_flight" } };
    case "PATCH /v1/emails/em_1": {
      const { status = "draft" } = JSON.parse(request.body.toString()) as {
        status?: string;
      };
      return { json: { ...EMAIL, status } };
    }
    default:
      return { status: 404 };
  }
}

const refusal = (reason: string) => ({ code: "email_invalid", detail: reason });

/** Sends with a Buttondown that has some answers of its own. */
async function send(
  answers: (request: Received) => Reply | undefined = () => undefined,
  input: Partial<PublishInput> = {},
) {
  await using server = await startPlatform((request) => {
    if (request.path === "/masthead/m/1") return { body: PNG };
    return answers(request) ?? reply(request);
  });
  const done = publish(server.address, { ...WHOLE_INPUT, media: [], ...input });
  const [result] = await Promise.allSettled([done]);
  const requests = server.requests.filter(({ path }) => path.startsWith("/v1"));
  return {
    result: result.status === "fulfilled" ? result.value : undefined,
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    requests,
    done: requests.map(({ method, path }) => `${method} ${path.split("?")[0]}`),
    posts: requests.filter(isPost).length,
  };
}

/** Another answer to one kind of request. */
const at =
  (which: string, answer: Reply) =>
  ({ method, path }: Received) =>
    `${method} ${path.split("?")[0]}` === which ? answer : undefined;

const cover = { ...WHOLE_INPUT.media[0], url: COVER };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the Buttondown piece", () => {
  it("lists every block", () => {
    expect(Object.keys(buttondown.actions())).toEqual(["publish"]);
    expect(Object.keys(buttondown.triggers())).toEqual([]);
  });

  testsOfPublishing({
    publish,
    isPost,
    reply,
    published: { id: "em_1", url: LIVE },
    refusal,
    secrets: [KEY],
    loadsMedia: true,
    mediaAddress: COVER,
    lookUps: 1,
    sendsAlt: true,
    sendsCanonical: true,
  });

  it("makes a draft, which reaches nobody, and sends as the last step", async () => {
    const { requests, done } = await send(undefined, { media: [cover] });
    expect(done).toEqual([
      "GET /v1/emails",
      "GET /v1/newsletters",
      "POST /v1/emails",
      "PATCH /v1/emails/em_1",
      "GET /v1/emails/em_1",
    ]);
    for (const { headers } of requests) {
      expect(headers["x-original-host"]).toBe("api.buttondown.com");
      expect(headers.authorization).toBe(`Token ${KEY}`);
      expect(headers["x-api-version"]).toBe("2026-11-10");
    }
    const [look, , draft, last] = requests;
    const { searchParams } = new URL(look.path, "https://x");
    const since = searchParams.get("creation_date__start") ?? "";
    expect(Object.fromEntries(searchParams)).toEqual({
      source: "api",
      creation_date__start: since,
      ordering: "-creation_date",
      excluded_fields: "body",
      page: "1",
    });
    expect(since).toMatch(/^\d{4}-\d\d-\d\d$/);
    const days = (Date.now() - Date.parse(since)) / (24 * 60 * 60_000);
    expect(Math.floor(days)).toBe(60);
    expect(sentJson(draft)).toEqual({
      status: "draft",
      subject: WHOLE_INPUT.title,
      body: `<!-- buttondown-editor-mode: plaintext -->\n\n![${cover.alt}](${COVER})\n\n${WHOLE_INPUT.markdown}`,
      description: WHOLE_INPUT.excerpt,
      canonical_url: WHOLE_INPUT.canonicalUrl,
      image: COVER,
      metadata: { masthead_delivery: "delivery-1" },
    });
    expect(sentJson(last)).toEqual({ status: "about_to_send" });
    expect(last.headers).toMatchObject({
      "x-idempotency-key": "delivery-1",
      // A key's first sending may have to be confirmed. The approval did that.
      "x-buttondown-live-dangerously": "true",
    });
    // If a draft were made with the key, a second try would get the old text.
    expect(draft.headers["x-idempotency-key"]).toBeUndefined();
  });

  const earlier = (status: string, delivery = "delivery-1") =>
    at("GET /v1/emails", {
      json: {
        results: [
          { id: "em_0", metadata: {} },
          {
            ...EMAIL,
            status,
            metadata: { masthead_delivery: delivery },
          },
        ],
      },
    });

  it.each(["about_to_send", "in_flight", "throttled", "sent", "resending"])(
    "returns the first email when it is asked twice: %s",
    async (status) => {
      const { result, done } = await send(earlier(status));
      expect(result).toEqual({ id: "em_1", url: LIVE });
      expect(done).toEqual(["GET /v1/emails", "GET /v1/newsletters"]);
    },
  );

  const newsletter = (more: object) =>
    at("GET /v1/newsletters", {
      json: { results: [{ ...NEWSLETTER, ...more }] },
    });

  // Each of these would refuse a new email. This one is with its readers.
  it.each<
    [string, Partial<PublishInput>, ReturnType<typeof at>, string | null]
  >([
    ["test mode is on", {}, newsletter({ test_mode: true }), LIVE],
    [
      "the newsletter can't be read",
      {},
      at("GET /v1/newsletters", { status: 403 }),
      null,
    ],
    ["the archive is off", {}, newsletter({ archive_visibility: "x" }), null],
    [
      "the title is too long now",
      { title: "x".repeat(2001) },
      newsletter({}),
      LIVE,
    ],
    [
      "the cover no longer loads",
      { media: [{ ...cover, url: "http://127.0.0.1:1/m/1" }] },
      newsletter({}),
      LIVE,
    ],
  ])("still says that it was sent when %s", async (_, input, answers, url) => {
    const { result } = await send(
      (request) => earlier("sent")(request) ?? answers(request),
      input,
    );
    expect(result).toEqual({ id: "em_1", url });
  });

  it("looks through several pages, and goes nowhere else for them", async () => {
    const pages: Record<string, unknown[]> = {
      1: [{ id: "em_9", metadata: {} }],
      2: [{ ...EMAIL, id: "em_8" }],
      3: [{ ...EMAIL, status: "sent" }],
    };
    const { result, requests } = await send(({ method, path }) => {
      const { pathname, searchParams } = new URL(path, "https://x");
      if (`${method} ${pathname}` !== "GET /v1/emails") return undefined;
      const page = searchParams.get("page") ?? "";
      const next = page === "3" ? null : "https://elsewhere.example/steal";
      return { json: { results: pages[page], next } };
    });
    // A sent one counts for more than a newer draft.
    expect(result?.id).toBe("em_1");
    expect(requests.every(isPost)).toBe(false);
    expect(
      new Set(requests.map(({ headers }) => headers["x-original-host"])),
    ).toEqual(new Set(["api.buttondown.com"]));
  });

  it("stops looking after some pages", async () => {
    const { posts, done } = await send(
      at("GET /v1/emails", { json: { results: [], next: "https://x" } }),
    );
    expect(done.filter((step) => step === "GET /v1/emails")).toHaveLength(5);
    expect(posts).toBe(1);
  });

  it("doesn't say refused when a repeat can't look", async () => {
    for (const status of [401, 429]) {
      const cant = at("GET /v1/emails", { status, json: refusal("No") });
      const first = await send(cant);
      expect(first.error?.name).toMatch(/SignInExpired|RateLimited/);
      const { error, posts } = await send(cant, { repeat: true });
      expect(error?.name).toBe("Unclear");
      expect(posts).toBe(0);
    }
  });

  it.each([
    ["about_to_send", { id: "em_1", url: LIVE }],
    ["sent", { id: "em_1", url: LIVE }],
    ["paused", undefined],
  ])(
    "sends nothing more if the draft has become %s meanwhile",
    async (status, expected) => {
      const { result, error, posts } = await send((request) =>
        request.method === "PATCH"
          ? { json: { ...EMAIL, status } }
          : earlier("draft")(request),
      );
      expect(result).toEqual(expected);
      expect(error?.name).toBe(expected ? undefined : "Unclear");
      expect(posts).toBe(0);
    },
  );

  /** A Buttondown that remembers, and runs each key once, as it promises. */
  function remembering() {
    const kept: Record<string, unknown>[] = [];
    const answered = new Map<string, unknown>();
    let sent = 0;
    const answers = (request: Received): Reply | undefined => {
      const { method, path, headers } = request;
      const [where] = path.split("?");
      if (`${method} ${where}` === "GET /v1/emails") {
        return { json: { results: kept } };
      }
      if (method === "GET") {
        const found = kept.find(({ id }) => where.endsWith(`/${String(id)}`));
        return found && { json: found };
      }
      if (method === "POST") {
        const id = `em_${kept.length + 1}`;
        kept.push({ ...EMAIL, ...sentJson(request), id });
        return { status: 201, json: kept.at(-1) };
      }
      if (method !== "PATCH") return undefined;
      const key = String(headers["x-idempotency-key"]);
      if (answered.has(key)) return { json: answered.get(key) };
      const email = kept.find(({ id }) => where.endsWith(`/${String(id)}`));
      Object.assign(email ?? {}, sentJson(request));
      if (isPost(request)) {
        sent++;
        answered.set(key, { ...email });
      }
      return { json: { ...email } };
    };
    return { answers, sent: () => sent };
  }

  it.each([0, 1, 2, 3])(
    "sends one when two runs overlap: %s requests apart",
    async (after) => {
      const { answers, sent } = remembering();
      const input = { ...WHOLE_INPUT, media: [] };
      let count = 0;
      let second: Promise<unknown> = Promise.resolve();
      await using server = await startPlatform((request) => {
        if (count++ === after) {
          const fields = { apiKey: KEY };
          second = runPublish(buttondownPublishAction, fields, input);
          second.catch(() => {});
        }
        return answers(request) ?? reply(request);
      });
      const first = await publish(server.address, input);
      await expect(second).resolves.toEqual(first);
      expect(sent()).toBe(1);
    },
  );

  it.each(["paused", "partially_sent", "errored", "scheduled", "deleted"])(
    "leaves it to a person when an email got stuck: %s",
    async (status) => {
      const { error, done } = await send(earlier(status));
      expect(error?.name).toBe("Unclear");
      expect(error?.message).toMatch(/Look in Buttondown/);
      expect(done.every((step) => step.startsWith("GET"))).toBe(true);
    },
  );

  it("goes on with the draft of an earlier run, with the text of now", async () => {
    const { result, requests, done } = await send(earlier("draft"));
    expect(result).toEqual({ id: "em_1", url: LIVE });
    expect(done.slice(2)).toEqual([
      "PATCH /v1/emails/em_1",
      "PATCH /v1/emails/em_1",
      "GET /v1/emails/em_1",
    ]);
    expect(sentJson(requests[2])).toMatchObject({ subject: WHOLE_INPUT.title });
    // Another run may be sending it right now, and this must not stop it.
    expect(sentJson(requests[2])).not.toHaveProperty("status");
    expect(sentJson(requests[3])).toEqual({ status: "about_to_send" });
  });

  // Buttondown refuses both for an email that is going out.
  it.each([false, true])(
    "never says refused about such a draft: sending %s",
    async (sending) => {
      const { error } = await send((request) => {
        const isAt = request.method === "PATCH" && isPost(request) === sending;
        return isAt
          ? { status: 400, json: refusal("Bad state") }
          : earlier("draft")(request);
      });
      expect(error?.name).toBe("Unclear");
      expect(error?.message).toMatch(/earlier try.*Look at.*Bad state/);
    },
  );

  it("isn't stopped by another delivery", async () => {
    const { done, posts } = await send(earlier("sent", "delivery-11"));
    expect(done).toContain("POST /v1/emails");
    expect(posts).toBe(1);
  });

  it.each<[string, Reply]>([
    ["GET /v1/newsletters", { json: {} }],
    ["GET /v1/emails", { json: {} }],
    ["GET /v1/emails", { status: 500 }],
    ["POST /v1/emails", { json: {} }],
    ["POST /v1/emails", { status: 400, json: refusal("No") }],
    ["POST /v1/emails", "drop"],
  ])("sends nothing when %s answers %o", async (step, answer) => {
    const { error, posts } = await send(at(step, answer));
    expect(error).toBeInstanceOf(Error);
    expect(posts).toBe(0);
  });

  it("shows what Buttondown found wrong in a field", async () => {
    const detail = [
      { loc: ["body", "payload", "canonical_url"], msg: "Too long" },
    ];
    const { error } = await send(
      at("POST /v1/emails", { status: 422, json: { detail } }),
    );
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/It said: canonical_url: Too long\.$/);
  });

  it("refuses while the newsletter is in test mode, as nobody would get it", async () => {
    const results = [{ ...NEWSLETTER, test_mode: true }];
    const { error, done } = await send(
      at("GET /v1/newsletters", { json: { results } }),
    );
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/test mode.*Danger Zone/i);
    expect(done).toEqual(["GET /v1/emails", "GET /v1/newsletters"]);
  });

  it("gives no address while the archive isn't public", async () => {
    const results = [{ ...NEWSLETTER, archive_visibility: "disabled" }];
    const { result, posts } = await send(
      at("GET /v1/newsletters", { json: { results } }),
    );
    expect(result).toEqual({ id: "em_1", url: null });
    expect(posts).toBe(1);
  });

  it.each(["idempotency_key_in_use", "email_duplicate"])(
    "doesn't say refused when another run may be sending: %s",
    async (code) => {
      const { error } = await send((request) =>
        isPost(request)
          ? { status: 400, json: { code, detail: "In use" } }
          : undefined,
      );
      expect(error?.name).toBe("Unclear");
      expect(error?.message).toMatch(/may be online/);
    },
  );

  const now = (answer: Reply) => at("GET /v1/emails/em_1", answer);

  // Buttondown repeats its old answer for a key it knows.
  it("doesn't know when the email is a draft again after sending", async () => {
    for (const list of [undefined, earlier("draft")]) {
      const { error, posts } = await send(
        (request) => list?.(request) ?? now({ json: EMAIL })(request),
      );
      expect(posts).toBe(1);
      expect(error?.name).toBe("Unclear");
      expect(error?.message).toMatch(/Look in Buttondown/);
    }
  });

  it("goes by the answer to a first sending if it can't look again", async () => {
    for (const answer of ["drop", { status: 500 }, { json: {} }] as const) {
      const { result } = await send(now(answer));
      expect(result).toEqual({ id: "em_1", url: LIVE });
      // An answer about an earlier draft may be an old one.
      const { error } = await send(
        (request) => earlier("draft")(request) ?? now(answer)(request),
      );
      expect(error).toBeInstanceOf(Error);
      expect(isCertain(error)).toBe(false);
    }
  });

  it("doesn't believe an old answer about an email that is gone", async () => {
    const { error } = await send((request) => {
      if (isPost(request)) {
        return { json: { ...EMAIL, id: "em_0", status: "about_to_send" } };
      }
      return at("GET /v1/emails/em_0", { status: 404 })(request);
    });
    expect(error?.name).toBe("Unclear");
  });

  const filter = {
    field: "subscriber.tags",
    operator: "contains",
    value: "tag_1",
  };

  // People can change a draft in Buttondown before the next try.
  it.each<[string, object | undefined]>([
    ["a filter", { filters: [filter], groups: [], predicate: "and" }],
    [
      "a group of filters",
      { filters: [], groups: [{ filters: [filter] }], predicate: "or" },
    ],
    ["nobody knows whom", undefined],
  ])("sends no draft that goes to %s", async (_, filters) => {
    const inList = at("GET /v1/emails", {
      json: { results: [{ ...EMAIL, filters }] },
    });
    const found = await send(inList);
    // Not even a change, as a person made it what it is.
    expect(found.done.every((step) => step.startsWith("GET"))).toBe(true);
    const changed = await send(
      (request) =>
        earlier("draft")(request) ??
        (request.method === "PATCH"
          ? { json: { ...EMAIL, filters } }
          : undefined),
    );
    for (const { error, posts } of [found, changed]) {
      expect(error?.name).toBe("Unclear");
      expect(error?.message).toMatch(/not go to all.*Look in Buttondown/);
      expect(posts).toBe(0);
    }
  });

  // "archival" goes to nobody, and "premium" only to those who pay.
  it.each(["premium", "free", "churned", "archival", "private", undefined])(
    "sends no draft of another type: %s",
    async (email_type) => {
      const other = { ...EMAIL, email_type };
      const found = await send(
        at("GET /v1/emails", { json: { results: [other] } }),
      );
      expect(found.done.every((step) => step.startsWith("GET"))).toBe(true);
      const changed = await send(
        (request) =>
          earlier("draft")(request) ??
          (request.method === "PATCH" ? { json: other } : undefined),
      );
      for (const { error, posts } of [found, changed]) {
        expect(error?.name).toBe("Unclear");
        expect(error?.message).toMatch(/Look in Buttondown/);
        expect(posts).toBe(0);
      }
    },
  );

  // Buttondown calls every email private then, and all subscribers get it.
  it("sends a private draft if the newsletter's archive isn't public", async () => {
    const list = at("GET /v1/emails", {
      json: { results: [{ ...EMAIL, email_type: "private" }] },
    });
    const { result } = await send(
      (request) =>
        list(request) ??
        newsletter({ archive_visibility: "disabled" })(request),
    );
    expect(result).toEqual({ id: "em_1", url: null });
  });

  it("sends no new email that wouldn't go to all subscribers", async () => {
    const filters = { filters: [filter], groups: [], predicate: "and" };
    const { posts } = await send(
      at("POST /v1/emails", { json: { ...EMAIL, filters } }),
    );
    expect(posts).toBe(0);
  });

  it("leaves it to a person when there is more than one draft", async () => {
    const { error, done } = await send(
      at("GET /v1/emails", {
        json: { results: [EMAIL, { ...EMAIL, id: "em_2" }] },
      }),
    );
    expect(error?.name).toBe("Unclear");
    expect(error?.message).toMatch(/more than one draft.*Look in Buttondown/);
    expect(done).toEqual(["GET /v1/emails"]);
  });

  it.each([
    ["{{ email.subject }}", /placeholder/],
    ["100 {% off %}", /placeholder/],
    ["x".repeat(2001), /2001 characters/],
  ])("refuses a title it can't send as it is: %s", async (title, message) => {
    const { error, done } = await send(undefined, { title });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(message);
    expect(done).toEqual(["GET /v1/emails"]);
  });

  it("refuses a cover that readers couldn't load", async () => {
    const media = [{ ...cover, url: "http://127.0.0.1:1/m/1" }];
    const { error, done } = await send(undefined, { media });
    expect(error?.name).toBe("PostRefused");
    expect(done).toEqual(["GET /v1/emails"]);
  });
});

describe("the Markdown of an email", () => {
  it.each([
    ["**Bold** and [a link](https://example.com)", undefined],
    // Masthead shows HTML as text, and Buttondown would run it.
    ["A List<String> and <b>", "A List&lt;String> and &lt;b>"],
    ["<https://example.com> <a@example.com>", undefined],
    ["`List<String>` ``a ` <b>``", undefined],
    ["```\nif (a < b) {}\n```\na < b", "```\nif (a < b) {}\n```\na &lt; b"],
    ["- x\n\n      <i>\n\n<i>", "- x\n\n      <i>\n\n&lt;i>"],
    // Pictures from elsewhere become their description.
    ["![A boat](https://e.example/x.png)", "*A boat*"],
    ['![A boat](<https://e.example/x y.png> "Title")!', "*A boat*!"],
    ["![A [red]\nboat](https://e.example/x_(1).png 'T')", "*A [red] boat*"],
    ["![](https://e.example/x.png)Text", "Text"],
    ["\\\\![A boat](https://e.example/x.png)", "\\\\*A boat*"],
    [
      "[![A <b> boat](https://e.example/x.png)](https://example.com)",
      "[*A &lt;b> boat*](https://example.com)",
    ],
    [
      "![A boat][Pic] ![pic][] ![pic]\n\n[pic]: https://e.example/x.png",
      "*A boat* *pic* *pic*\n\n[pic]: https://e.example/x.png",
    ],
    // No pictures in Masthead either.
    ["![A boat][none] and ![<b>]", "!\\[A boat][none] and !\\[&lt;b>]"],
    ["\\![a link](https://example.com)", undefined],
    // Code ends with its paragraph, its point of a list or its heading.
    [
      "One ` tick\n\n![A boat](https://e.example/x.png) <b>\n\nand ` one",
      "One ` tick\n\n*A boat* &lt;b>\n\nand ` one",
    ],
    [
      "- One ` tick\n- ![A boat](https://e.example/x.png) ` <b>",
      "- One ` tick\n- *A boat* ` &lt;b>",
    ],
    [
      "# One ` tick\n![A boat](https://e.example/x.png) `",
      "# One ` tick\n*A boat* `",
    ],
    ["`one\n<b> two` <b>", "`one\n<b> two` &lt;b>"],
    ["`![a](https://e.example/x.png)`", undefined],
    // Alone on a line, Buttondown would show what is behind the address.
    [
      "See:\nhttps://youtu.be/abc\n\nhttps://example.com and",
      "See:\n<https://youtu.be/abc>\n\nhttps://example.com and",
    ],
    // Buttondown fills in what stands in such brackets, in code as well.
    [
      "Hi {{ name }} `{% if %}` {# no #}",
      "Hi {% templatetag openvariable %} name }} `{% templatetag openblock %} if %}` {% templatetag opencomment %} no #}",
    ],
  ])("keeps %j as people see it in Masthead", (written, sent = written) => {
    expect(markdownForEmail(written)).toBe(sent);
  });
});

describe("any Markdown", () => {
  const reader = markdownit({ html: true });
  const kinds = (markdown: string) =>
    reader
      .parse(markdown, {})
      .flatMap(({ type, children }) => [
        type,
        ...(children ?? []).map((child) => child.type),
      ]);

  const PARTS = [
    ...["`", "``", "```", "~~~", "\n", "\n\n", "- ", "1. ", "> ", "# ", "    "],
    ...["![a](https://e.example/x)", "![a][r]", "![r]", "![", "](", "[", "]"],
    ...[
      "<b>",
      "<img src=x>",
      "<!-- ",
      " -->",
      "<https://e.example>",
      "\\",
      "*",
    ],
    ...[
      "| a | b |\n| - | - |\n",
      "| ",
      " |",
      "word",
      " ",
      "---",
      "(",
      ")",
      '"',
    ],
    "\n\n[r]: https://e.example/x\n\n",
  ];

  it("has no picture and no HTML left in the email", () => {
    // The same numbers every time.
    let seed = 20261225;
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    for (let round = 0; round < 5000; round++) {
      const written = Array.from(
        { length: 2 + random(14) },
        () => PARTS[random(PARTS.length)],
      ).join("");
      const found = kinds(markdownForEmail(written)).filter((type) =>
        ["image", "html_inline", "html_block"].includes(type),
      );
      expect(found, JSON.stringify(written)).toEqual([]);
    }
  });
});

describe("the Buttondown connection", () => {
  const fields = (address: string) => {
    redirectHttps(address);
    return { apiKey: KEY };
  };

  testsOfConnection({
    auth: buttondownAuth,
    fields,
    isPost,
    reply,
    refusal,
    secrets: [KEY],
    account: () => "Tide letter (tide) · 1,284 readers",
  });

  async function check(results: unknown[]) {
    await using server = await startPlatform(
      (request) =>
        at("GET /v1/newsletters", { json: { results } })(request) ??
        reply(request),
    );
    const given = { auth: fields(server.address) } as never;
    const result = await buttondownAuth.validate?.(given);
    const name = await buttondownAuth.getConnectionIdentifier?.(given);
    // It changes nothing.
    expect(server.requests.every(({ method }) => method === "GET")).toBe(true);
    return { result, name, requests: server.requests };
  }

  it("counts only those who get emails", async () => {
    const { requests } = await check([NEWSLETTER]);
    const asked = requests.find(({ path }) => path.includes("subscribers"));
    const { searchParams } = new URL(`https://x${asked?.path}`);
    expect(searchParams.getAll("-type")).toEqual([
      "blocked",
      "complained",
      "removed",
      "unactivated",
      "undeliverable",
      "unsubscribed",
    ]);
  });

  // The app asks people to approve by this number.
  it("never leaves an old number of readers standing", async () => {
    for (const answer of ["drop", { status: 500 }, { json: {} }] as const) {
      await using server = await startPlatform(
        (request) =>
          at("GET /v1/subscribers", answer)(request) ?? reply(request),
      );
      const given = { auth: fields(server.address) } as never;
      const name = await buttondownAuth.getConnectionIdentifier?.(given);
      expect(name).toBe("Number of readers unknown");
    }
  });

  const other = { ...NEWSLETTER, id: "news_2", name: "Other", api_key: null };

  it("finds the newsletter of the key among several", async () => {
    const { name } = await check([other, NEWSLETTER]);
    expect(name).toBe("Tide letter (tide) · 1,284 readers");
    const { name: only } = await check([other]);
    expect(only).toBe("Other (tide) · 1,284 readers");
  });

  it.each<[string, unknown[], RegExp]>([
    ["no newsletter", [], /no newsletter/i],
    [
      "a key for one of several",
      [other, { ...other, id: "news_3" }],
      /more than one newsletter/,
    ],
    ["test mode", [{ ...NEWSLETTER, test_mode: true }], /test mode/i],
  ])("refuses %s, and says what to do", async (_, results, message) => {
    const { result } = await check(results);
    expect(result).toMatchObject({ valid: false });
    expect((result as { error: string }).error).toMatch(message);
  });
});

/** The same input gives a problem before the review: see `lib/compose`. */
describe("what the module says of it", () => {
  const { title } = buttondownModule.content;

  it("is what the piece refuses", async () => {
    for (const bad of ["x".repeat(2001), "{{ a }}", "{% b %}", "{# c"]) {
      expect(
        title!.count(bad) > title!.max || title!.signs!(bad).length > 0,
      ).toBe(true);
      const { error } = await send(undefined, { title: bad });
      expect(error?.name).toBe("PostRefused");
    }
  });
});
