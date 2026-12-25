import type { PublishInput } from "../../integrations/types.js";
import {
  JPEG,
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
import { mailchimp } from "./index.js";
import { mailchimpPublishAction } from "./lib/actions/publish.js";
import { mailchimpAuth } from "./lib/auth.js";

const KEY = "0123456789abcdef0123456789abcdef-us21";
const LIVE = "https://mailchi.mp/abc/a-title";
const DRAFT = "https://us21.campaign-archive.com/?u=1&id=c1";
const FIELDS = {
  apiKey: ` ${KEY}\n`,
  audience: "Tide letter",
  fromName: "Anna Example",
  fromEmail: "anna@example.com",
};
const COVER = "https://masthead.example/masthead/m/1";

const publish = (address: string, input: PublishInput, more = {}) => {
  redirectHttps(address);
  return runPublish(mailchimpPublishAction, { ...FIELDS, ...more }, input);
};

const isPost = ({ path }: Received) => path.endsWith("/actions/send");

const TITLE = `${WHOLE_INPUT.title} (delivery-1)`;
const sentJson = ({ body }: Received) =>
  JSON.parse(body.toString()) as Record<string, unknown>;

/** Mailchimp, when all goes well. */
function reply(request: Received): Reply {
  const { method, path } = request;
  switch (`${method} ${path.split("?")[0]}`) {
    case "GET /3.0/":
      return { json: { role: "owner" } };
    case "GET /3.0/verified-domains":
      return { json: { domains: [{ domain: "example.com", verified: true }] } };
    case "GET /3.0/lists":
      return {
        json: {
          lists: [
            { id: "list1", name: "Tide letter", stats: { member_count: 1284 } },
            { id: "list2", name: "Customers", stats: { member_count: 90000 } },
          ],
        },
      };
    case "GET /3.0/lists/list1/segments":
      return {
        json: {
          segments: [
            { id: 77, name: "Sailors", member_count: 312 },
            { id: 78, name: "Swimmers", member_count: 5 },
          ],
        },
      };
    case "GET /3.0/campaigns":
      return { json: { campaigns: [] } };
    case "POST /3.0/campaigns": {
      const { settings, recipients } = sentJson(request);
      const json = { id: "c1", settings, recipients, long_archive_url: DRAFT };
      return { json };
    }
    case "PUT /3.0/campaigns/c1/content":
      return { json: {} };
    case "GET /3.0/campaigns/c1/send-checklist":
      return { json: { is_ready: true, items: [{ type: "success" }] } };
    case "POST /3.0/campaigns/c1/actions/send":
    case "DELETE /3.0/campaigns/c1":
      return { status: 204 };
    case "GET /3.0/campaigns/c1":
      return { json: { id: "c1", status: "sent", long_archive_url: LIVE } };
    default:
      return { status: 404 };
  }
}

const refusal = (reason: string) => ({
  type: "/marketing/api-concepts/errors",
  title: "Bad Request",
  detail: reason,
});

/** Sends with a Mailchimp that has some answers of its own. */
async function send(
  answers: (request: Received) => Reply | undefined = () => undefined,
  input: Partial<PublishInput> = {},
  more = {},
) {
  await using server = await startPlatform((request) => {
    if (request.path === "/masthead/m/1") return { body: PNG };
    return answers(request) ?? reply(request);
  });
  const done = publish(
    server.address,
    { ...WHOLE_INPUT, media: [], ...input },
    more,
  );
  const [result] = await Promise.allSettled([done]);
  const requests = server.requests.filter(({ path }) =>
    path.startsWith("/3.0"),
  );
  return {
    result: result.status === "fulfilled" ? result.value : undefined,
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    requests,
    done: requests.map(({ method, path }) => `${method} ${path.split("?")[0]}`),
    posts: requests.filter(isPost).length,
    campaign: requests
      .filter(
        ({ method, path }) => method === "POST" && path === "/3.0/campaigns",
      )
      .map(sentJson)
      .at(0) as {
      settings: Record<string, unknown>;
      recipients: Record<string, unknown>;
    },
    content: requests
      .filter(({ method }) => method === "PUT")
      .map(sentJson)
      .at(0) as { html: string; plain_text: string },
  };
}

/** Another answer to one kind of request. */
const at =
  (which: string, answer: Reply) =>
  ({ method, path }: Received) =>
    `${method} ${path.split("?")[0]}` === `${which}` ? answer : undefined;

const cover = { ...WHOLE_INPUT.media[0], url: COVER };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the Mailchimp piece", () => {
  it("lists every block", () => {
    expect(Object.keys(mailchimp.actions())).toEqual(["publish"]);
    expect(Object.keys(mailchimp.triggers())).toEqual([]);
  });

  testsOfPublishing({
    publish,
    isPost,
    reply,
    published: { id: "c1", url: LIVE },
    refusal,
    secrets: [KEY],
    loadsMedia: true,
    mediaAddress: COVER,
    sendsAlt: true,
    sendsCanonical: true,
  });

  it("prepares and checks everything, and sends as the last step", async () => {
    const { requests, done, campaign } = await send();
    expect(done).toEqual([
      "GET /3.0/lists",
      "GET /3.0/campaigns",
      "POST /3.0/campaigns",
      "PUT /3.0/campaigns/c1/content",
      "GET /3.0/campaigns/c1/send-checklist",
      "POST /3.0/campaigns/c1/actions/send",
      "GET /3.0/campaigns/c1",
    ]);
    for (const { headers } of requests) {
      // The server's part of the key names the host.
      expect(headers["x-original-host"]).toBe("us21.api.mailchimp.com");
      expect(headers.authorization).toBe(`Bearer ${KEY}`);
    }
    expect(campaign).toEqual({
      type: "regular",
      recipients: { list_id: "list1" },
      settings: {
        title: TITLE,
        subject_line: WHOLE_INPUT.title,
        preview_text: WHOLE_INPUT.excerpt,
        from_name: "Anna Example",
        reply_to: "anna@example.com",
        auto_footer: true,
        inline_css: true,
      },
    });
  });

  it("writes an email that mail programs can show", async () => {
    const { content } = await send(undefined, {
      title: "Fish & <chips>",
      html: '<p>Hello <img src="https://elsewhere.example/x.png" alt="A &quot;red&quot; boat"></p>\n<p>*|FNAME|*</p>',
      text: "Hello A boat\n\n*|FNAME|*",
      media: [cover],
    });
    expect(content.html).toMatch(/^<!DOCTYPE html>/);
    expect(content.html).toContain("Fish &amp; &lt;chips&gt;</h1>");
    // The only picture is the cover, from Masthead's own address.
    expect(content.html.match(/<img[^>]*>/g)).toEqual([
      expect.stringContaining(`src="${COVER}" alt="${cover.alt}"`),
    ]);
    expect(content.html).toContain("<em>A &quot;red&quot; boat</em>");
    expect(content.html).toContain(`href="${WHOLE_INPUT.canonicalUrl}"`);
    // Without it, mail programs show the first line in place of the preview.
    expect(content.html).toContain("*|MC_PREVIEW_TEXT|*");
    // What people wrote is never read as a merge tag.
    expect(content.html).not.toContain("*|FNAME|*");
    expect(content.plain_text).not.toContain("*|FNAME|*");
    expect(content.plain_text.replaceAll("\u200b", "")).toBe(
      `Fish & <chips>\n\nHello A boat\n\n*|FNAME|*\n\nRead it online: ${WHOLE_INPUT.canonicalUrl}\n\nUnsubscribe: *|UNSUB|*\n*|LIST:ADDRESSLINE|*`,
    );
  });

  it("leaves the link out if there is none", async () => {
    const { content } = await send(undefined, {
      canonicalUrl: undefined,
      link: undefined,
    });
    expect(`${content.html} ${content.plain_text}`).not.toContain("online");
  });

  it("writes to a tag or segment only, by its name or number", async () => {
    const only = { list_id: "list1", segment_opts: { saved_segment_id: 77 } };
    for (const segment of ["sailors", "77"]) {
      const { campaign, posts } = await send(undefined, {}, { segment });
      expect(campaign.recipients).toEqual(only);
      expect(posts).toBe(1);
    }
    const byId = await send(undefined, {}, { audience: "list1" });
    expect(byId.campaign.recipients).toEqual({ list_id: "list1" });
  });

  it.each([
    [{ audience: "Nobody" }, /no audience.*Tide letter/],
    [{ segment: "Divers" }, /no tag or segment/],
  ])("never writes to somebody else instead: %o", async (more, message) => {
    const { error, done } = await send(undefined, {}, more);
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(message);
    expect(done.every((step) => step.startsWith("GET"))).toBe(true);
  });

  it("refuses when two audiences have the same name", async () => {
    const lists = ["a", "b"].map((id) => ({ id, name: "Tide letter" }));
    const { error, posts } = await send(
      at("GET /3.0/lists", { json: { lists } }),
    );
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/audience ID/);
    expect(posts).toBe(0);
  });

  it.each<[string, Record<string, unknown>]>([
    ["other people", { recipients: { list_id: "list2" } }],
    ["everybody", { recipients: { list_id: "list1" } }],
    ["a title it changed", { settings: { title: "Cut" } }],
  ])("sends nothing if Mailchimp made the campaign for %s", async (_, part) => {
    const { error, done, posts } = await send(
      (request) => {
        const isNew = `${request.method} ${request.path}`;
        if (isNew !== "POST /3.0/campaigns") return undefined;
        return { json: { id: "c1", ...sentJson(request), ...part } };
      },
      {},
      { segment: "Sailors" },
    );
    expect(error?.name).toBe("PostRefused");
    expect(done.at(-1)).toBe("DELETE /3.0/campaigns/c1");
    expect(posts).toBe(0);
  });

  it("refuses what the checklist refuses, and deletes the campaign", async () => {
    const items = [
      { type: "success", heading: "List" },
      { type: "error", heading: "From", details: "Domain isn't verified" },
    ];
    for (const is_ready of [true, false]) {
      const { error, done, posts } = await send(
        at("GET /3.0/campaigns/c1/send-checklist", {
          json: { is_ready, items },
        }),
      );
      expect(error?.name).toBe("PostRefused");
      expect(error?.message).toMatch(
        /Nothing was sent.*From: Domain isn't verified/,
      );
      expect(done.at(-1)).toBe("DELETE /3.0/campaigns/c1");
      expect(posts).toBe(0);
    }
  });

  it("sends nothing without a clear yes from the checklist", async () => {
    const { posts, done } = await send(
      at("GET /3.0/campaigns/c1/send-checklist", { json: {} }),
    );
    expect(posts).toBe(0);
    expect(done.at(-1)).toBe("DELETE /3.0/campaigns/c1");
  });

  it.each([
    ["PUT /3.0/campaigns/c1/content", 400, "PostRefused"],
    ["PUT /3.0/campaigns/c1/content", 500, "Unclear"],
    ["GET /3.0/campaigns/c1/send-checklist", 429, "RateLimited"],
  ])("deletes the campaign when %s answers %s", async (step, status, name) => {
    const { error, done, posts } = await send(
      at(step, { status, json: refusal("No") }),
    );
    expect(error?.name).toBe(name);
    expect(done.at(-1)).toBe("DELETE /3.0/campaigns/c1");
    expect(posts).toBe(0);
  });

  it("gives the real reason when deleting fails as well", async () => {
    const { error } = await send((request) =>
      request.method === "PUT" || request.method === "DELETE"
        ? { status: request.method === "PUT" ? 400 : 500, json: refusal("Bad") }
        : undefined,
    );
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/Bad\.$/);
  });

  // It is the proof that something may have been sent.
  it.each([400, 500])("never deletes after sending: %s", async (status) => {
    const { done, posts } = await send(
      at("POST /3.0/campaigns/c1/actions/send", { status }),
    );
    expect(posts).toBe(1);
    expect(done.some((step) => step.startsWith("DELETE"))).toBe(false);
  });

  const earlier = (status: string, title = TITLE) =>
    at("GET /3.0/campaigns", {
      json: {
        campaigns: [
          { id: "c0", status, settings: { title }, long_archive_url: LIVE },
        ],
      },
    });

  it.each(["sent", "sending", "archived"])(
    "returns the first email when it is asked twice: %s",
    async (status) => {
      const { result, done } = await send(earlier(status));
      expect(result).toEqual({ id: "c0", url: LIVE });
      expect(done).toEqual(["GET /3.0/lists", "GET /3.0/campaigns"]);
    },
  );

  it.each(["schedule", "paused", "canceling", "canceled", "something new"])(
    "leaves it to a person when somebody stepped in: %s",
    async (status) => {
      const { error, done } = await send(earlier(status));
      expect(error?.name).toBe("Unclear");
      expect(error?.message).toMatch(/changed in Mailchimp. Look there/);
      expect(done.every((step) => step.startsWith("GET"))).toBe(true);
    },
  );

  it.each([
    ["another delivery", "sent", TITLE.replace("delivery-1", "delivery-11")],
    ["a longer id", "sent", TITLE.replace("delivery-1", "x-delivery-1")],
  ])("isn't stopped by %s", async (_, status, title) => {
    const { result, posts } = await send(earlier(status, title));
    expect(result?.id).toBe("c1");
    expect(posts).toBe(1);
  });

  /** An earlier run left this draft, and Mailchimp may still be sending it. */
  const leftOver =
    (answers: (request: Received) => Reply | undefined = () => undefined) =>
    (request: Received) => {
      const path = request.path.replace("/c0", "/c1");
      const patched = {
        id: "c0",
        long_archive_url: DRAFT,
        ...(request.method === "PATCH" ? sentJson(request) : {}),
      };
      return (
        answers({ ...request, path }) ??
        earlier("save")(request) ??
        at("PATCH /3.0/campaigns/c0", { json: patched })(request) ??
        reply({ ...request, path })
      );
    };

  it("sends the draft of an earlier run, never a second campaign", async () => {
    const { result, done, requests } = await send(leftOver());
    expect(result).toEqual({ id: "c0", url: LIVE });
    expect(done).toEqual([
      "GET /3.0/lists",
      "GET /3.0/campaigns",
      "PATCH /3.0/campaigns/c0",
      "PUT /3.0/campaigns/c0/content",
      "GET /3.0/campaigns/c0/send-checklist",
      "POST /3.0/campaigns/c0/actions/send",
      "GET /3.0/campaigns/c0",
    ]);
    expect(sentJson(requests[2])).toMatchObject({
      recipients: { list_id: "list1" },
      settings: { title: TITLE, subject_line: WHOLE_INPUT.title },
    });
  });

  // Mailchimp refuses all of these for an email that is going out.
  it.each([
    "PATCH /3.0/campaigns/c1",
    "PUT /3.0/campaigns/c1/content",
    "GET /3.0/campaigns/c1/send-checklist",
    "POST /3.0/campaigns/c1/actions/send",
  ])("never says refused about such a draft: %s", async (step) => {
    const { error, done } = await send(
      leftOver(at(step, { status: 400, json: refusal("Bad state") })),
    );
    expect(error?.name).toBe("Unclear");
    expect(error?.message).toMatch(/earlier try.*Look in Mailchimp.*Bad state/);
    expect(done.some((each) => each.startsWith("DELETE"))).toBe(false);
  });

  it("doesn't keep a draft's segment that the connection no longer has", async () => {
    const { error, posts } = await send(
      leftOver((request) =>
        request.method === "PATCH"
          ? {
              json: {
                id: "c0",
                ...sentJson(request),
                recipients: {
                  list_id: "list1",
                  segment_opts: { saved_segment_id: 77 },
                },
              },
            }
          : undefined,
      ),
    );
    expect(error?.name).toBe("Unclear");
    expect(posts).toBe(0);
  });

  it("sends nothing when it can't tell whether it sent already", async () => {
    for (const answer of [{ json: {} }, { status: 500 }]) {
      const { error, posts } = await send(at("GET /3.0/campaigns", answer));
      expect(error).toBeInstanceOf(Error);
      expect(posts).toBe(0);
    }
  });

  it("refuses a title that is too long for a subject", async () => {
    const { error, requests } = await send(undefined, {
      title: "x".repeat(151),
    });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/151 characters.*150/);
    expect(requests).toEqual([]);
  });

  it("refuses a cover that readers couldn't load", async () => {
    const media = [{ ...cover, url: "http://127.0.0.1:1/m/1" }];
    const { error, requests } = await send(undefined, { media });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/public.*Nothing was posted/);
    expect(requests).toEqual([]);
  });

  it("gives the address from before if it can't be read afterwards", async () => {
    const { result } = await send(at("GET /3.0/campaigns/c1", "drop"));
    expect(result).toEqual({ id: "c1", url: DRAFT });
  });

  it("takes a key without the server's part as well", async () => {
    const { requests } = await send(undefined, {}, { apiKey: "0123456789" });
    expect(requests[0].headers["x-original-host"]).toBe("api.mailchimp.com");
  });
});

describe("the Mailchimp connection", () => {
  const fields = (address: string, more = {}) => {
    redirectHttps(address);
    return { ...FIELDS, ...more };
  };

  testsOfConnection({
    auth: mailchimpAuth,
    fields,
    isPost,
    reply,
    refusal,
    secrets: [KEY],
    account: () => "Tide letter · 1,284 readers",
  });

  async function check(
    answers: (request: Received) => Reply | undefined = () => undefined,
    more = {},
  ) {
    await using server = await startPlatform(
      (request) => answers(request) ?? reply(request),
    );
    const given = { auth: fields(server.address, more) } as never;
    const result = await mailchimpAuth.validate?.(given);
    const name = await mailchimpAuth.getConnectionIdentifier?.(given);
    // It changes nothing.
    expect(server.requests.every(({ method }) => method === "GET")).toBe(true);
    return { result, name };
  }

  it("counts only the readers of the tag or segment", async () => {
    const { result, name } = await check(undefined, { segment: "Sailors" });
    expect(result).toEqual({ valid: true });
    expect(name).toBe("Tide letter, Sailors · 312 readers");
  });

  // The app asks people to approve by this number.
  it("never leaves an old number of readers standing", async () => {
    for (const answer of ["drop", { status: 500 }, { json: {} }] as const) {
      const { name } = await check(at("GET /3.0/lists", answer));
      expect(name).toBe("Number of readers unknown");
    }
    const lists = [{ id: "list1", name: "Tide letter" }];
    const { name } = await check(at("GET /3.0/lists", { json: { lists } }));
    expect(name).toBe("Tide letter · number of readers unknown");
  });

  it("allows an address at a public mail service, which can't be verified", async () => {
    const more = { fromEmail: "anna@gmail.com" };
    expect((await check(undefined, more)).result).toEqual({ valid: true });
  });

  it.each([
    "web.example.com",
    "mail.example.com",
    "gmail.example",
    "me.uk",
    "gmail.com.example.org",
  ])("takes only whole domains for a public service: %s", async (domain) => {
    const { result } = await check(undefined, { fromEmail: `anna@${domain}` });
    expect(result).toMatchObject({ valid: false });
  });

  it.each<[string, Parameters<typeof check>, RegExp]>([
    [
      "somebody who may not send",
      [at("GET /3.0/", { json: { role: "author" } })],
      /may not send/,
    ],
    [
      "a domain that isn't verified",
      [
        at("GET /3.0/verified-domains", {
          json: { domains: [{ domain: "example.com", verified: false }] },
        }),
      ],
      /verify example\.com/i,
    ],
    [
      "a domain Mailchimp doesn't know",
      [undefined, { fromEmail: "anna@exmaple.org" }],
      /verify exmaple\.org/i,
    ],
    ["a sender without an address", [undefined, { fromEmail: "Anna" }], /@/],
    ["an unknown audience", [undefined, { audience: "x" }], /no audience/],
    ["an unknown segment", [undefined, { segment: "x" }], /no tag or segment/],
  ])("refuses %s, and says what to do", async (_, given, message) => {
    const { result } = await check(...given);
    expect(result).toMatchObject({ valid: false });
    expect((result as { error: string }).error).toMatch(message);
  });
});

it("checks the type of the cover", async () => {
  const media = [{ ...cover, mimeType: "image/jpeg", bytes: JPEG.length }];
  const { error, requests } = await send(undefined, { media });
  expect(error?.name).toBe("PostRefused");
  expect(requests).toEqual([]);
});
