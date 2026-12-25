import type { PublishInput } from "../../integrations/types.js";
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
import { markdownForEmail } from "./lib/markdown.js";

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
    sendsAlt: true,
    sendsCanonical: true,
  });

  it("makes a draft, which reaches nobody, and sends as the last step", async () => {
    const { requests, done } = await send(undefined, { media: [cover] });
    expect(done).toEqual([
      "GET /v1/newsletters",
      "GET /v1/emails",
      "POST /v1/emails",
      "PATCH /v1/emails/em_1",
    ]);
    for (const { headers } of requests) {
      expect(headers["x-original-host"]).toBe("api.buttondown.com");
      expect(headers.authorization).toBe(`Token ${KEY}`);
      expect(headers["x-api-version"]).toBe("2026-11-10");
    }
    const [, , draft, last] = requests;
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
      expect(done).toEqual(["GET /v1/newsletters", "GET /v1/emails"]);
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
      expect(error?.message).toMatch(
        /earlier try.*Look in Buttondown.*Bad state/,
      );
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
    expect(done).toEqual(["GET /v1/newsletters"]);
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

  it("doesn't know when the email stays a draft", async () => {
    const { error } = await send((request) =>
      isPost(request) ? { json: EMAIL } : undefined,
    );
    expect(error?.name).toBe("Unclear");
    expect(error?.message).toMatch(/Look in Buttondown/);
  });

  it.each([
    ["{{ email.subject }}", /placeholder/],
    ["100 {% off %}", /placeholder/],
    ["x".repeat(2001), /2001 characters/],
  ])("refuses a title it can't send as it is: %s", async (title, message) => {
    const { error, requests } = await send(undefined, { title });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(message);
    expect(requests).toEqual([]);
  });

  it("refuses a cover that readers couldn't load", async () => {
    const media = [{ ...cover, url: "http://127.0.0.1:1/m/1" }];
    const { error, requests } = await send(undefined, { media });
    expect(error?.name).toBe("PostRefused");
    expect(requests).toEqual([]);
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
    // Buttondown fills in what stands in such brackets, in code as well.
    [
      "Hi {{ name }} `{% if %}` {# no #}",
      "Hi {% templatetag openvariable %} name }} `{% templatetag openblock %} if %}` {% templatetag opencomment %} no #}",
    ],
  ])("keeps %j as people see it in Masthead", (written, sent = written) => {
    expect(markdownForEmail(written)).toBe(sent);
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
    account: () => "Tide letter · 1,284 readers",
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
    expect(name).toBe("Tide letter · 1,284 readers");
    const { name: only } = await check([other]);
    expect(only).toBe("Other · 1,284 readers");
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
