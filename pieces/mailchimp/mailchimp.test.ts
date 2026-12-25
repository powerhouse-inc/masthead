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
import { mailchimp as mailchimpModule } from "../../integrations/mailchimp/module.js";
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
  const [, id, fields] =
    /^\/3\.0\/campaigns\/(c\d+)\?fields=(.*)$/.exec(path) ?? [];
  if (method === "GET" && fields) {
    if (fields === "status") return { json: { status: "save" } };
    return fields === "recipients"
      ? { json: { recipients: { list_id: "list1" } } }
      : { json: { id, long_archive_url: LIVE } };
  }
  switch (`${method} ${path.split("?")[0]}`) {
    case "GET /3.0/":
      return { json: { role: "owner" } };
    case "GET /3.0/verified-domains/example.com":
      return { json: { domain: "example.com", verified: true } };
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
    lookUps: 1,
    sendsAlt: true,
    sendsCanonical: true,
  });

  it("prepares and checks everything, and sends as the last step", async () => {
    const { requests, done, campaign } = await send();
    expect(done).toEqual([
      "GET /3.0/campaigns",
      "GET /3.0/lists",
      "POST /3.0/campaigns",
      // Whether another run did the same at the same time.
      "GET /3.0/campaigns",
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

  it("shows no picture from elsewhere, whatever way it is written", async () => {
    const elsewhere = "https://elsewhere.example/x";
    const { content } = await send(undefined, {
      html: [
        `<style>p { background: url(${elsewhere}) }</style>`,
        `<p style="background-image:url('${elsewhere}')" class="a">One</p>`,
        `<table background="${elsewhere}"><tr><td style="text-align:right">Two</td></tr></table>`,
        `<video poster="${elsewhere}" src="${elsewhere}">Old browser</video>`,
        `<picture><source srcset="${elsewhere}"><img src='${elsewhere}' alt='A > B'></picture>`,
        `<svg><image href="${elsewhere}"/></svg><iframe src="${elsewhere}"></iframe>`,
        `<p><a href="${elsewhere}">Three</a></p>`,
      ].join("\n"),
    });
    // Only the link stays.
    expect(content.html.split(elsewhere)).toHaveLength(2);
    for (const kept of [
      '<p class="a">One</p>',
      '<td style="text-align:right">Two</td>',
      "<em>A &gt; B</em>",
      `<a href="${elsewhere}">Three</a>`,
    ]) {
      expect(content.html).toContain(kept);
    }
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
    ["a title it cut short", { settings: { title: "A title nobody" } }],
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

  const earlier = (status: string, title = TITLE, more = {}) =>
    at("GET /3.0/campaigns", {
      json: { campaigns: [{ id: "c0", status, settings: { title }, ...more }] },
    });

  it.each([
    ["sent", {}],
    ["sending", {}],
    ["archived", { send_time: "2026-12-24T10:00:00+00:00" }],
  ])(
    "returns the first email when it is asked twice: %s",
    async (status, more) => {
      const { result, done } = await send(earlier(status, TITLE, more));
      expect(result).toEqual({ id: "c0", url: LIVE });
      expect(done).toEqual(["GET /3.0/campaigns", "GET /3.0/campaigns/c0"]);
    },
  );

  // An answer may have 5 MB, and a list of 1,000 campaigns with everything in
  // them is larger. Every newsletter would then stop.
  it("asks the list only for what it needs to find the campaign", async () => {
    const { requests } = await send();
    const lists = requests
      .map(({ path }) => new URL(path, "https://x"))
      .filter(({ pathname }) => pathname === "/3.0/campaigns")
      .map(({ searchParams }) => searchParams.get("fields"))
      .filter((fields) => fields !== null);
    const fields = ["id", "status", "create_time", "send_time"];
    const wanted = [...fields, "settings.title"].map(
      (name) => `campaigns.${name}`,
    );
    expect(lists).toEqual([wanted.join(), wanted.join()]);
  });

  it("says that it was sent also when its page can't be read", async () => {
    const { result } = await send(
      (request) =>
        earlier("sent")(request) ??
        at("GET /3.0/campaigns/c0", { status: 500 })(request),
    );
    expect(result).toEqual({ id: "c0", url: null });
  });

  // Each of these would refuse a new email. This one is with its readers.
  it.each<[string, Partial<PublishInput>, object, Reply?]>([
    ["the audience has another name", {}, { audience: "Old name" }],
    ["the segment is gone", {}, { segment: "Divers" }],
    ["audiences can't be read", {}, {}, { status: 403 }],
    ["the title is too long now", { title: "x".repeat(151) }, {}],
    [
      "the cover no longer loads",
      { media: [{ ...cover, url: "http://127.0.0.1:1/m/1" }] },
      {},
    ],
  ])("still says that it was sent when %s", async (_, input, more, lists) => {
    const { result } = await send(
      (request) =>
        earlier("sent")(request) ??
        (lists && at("GET /3.0/lists", lists)(request)),
      input,
      more,
    );
    expect(result).toEqual({ id: "c0", url: LIVE });
  });

  it("doesn't say refused when a repeat can't look", async () => {
    for (const status of [401, 429]) {
      const cant = at("GET /3.0/campaigns", { status, json: refusal("No") });
      const first = await send(cant);
      expect(first.error?.name).toMatch(/SignInExpired|RateLimited/);
      const { error, posts } = await send(cant, { repeat: true });
      expect(error?.name).toBe("Unclear");
      expect(posts).toBe(0);
    }
  });

  describe("when another run sends the same email at the same time", () => {
    /** A Mailchimp that remembers, and sends each campaign once. */
    function remembering() {
      type Kept = { id: string; status: string; create_time: string };
      const kept: (Kept & Record<string, unknown>)[] = [];
      let sent = 0;
      const answers = (request: Received): Reply | undefined => {
        const { method } = request;
        const [path] = request.path.split("?");
        if (`${method} ${path}` === "GET /3.0/campaigns") {
          return { json: { campaigns: [...kept].reverse() } };
        }
        if (`${method} ${path}` === "POST /3.0/campaigns") {
          const campaign = {
            ...sentJson(request),
            id: `c${kept.length + 1}`,
            status: "save",
            create_time: "2026-12-25T10:00:00+00:00",
            long_archive_url: LIVE,
          };
          kept.push(campaign);
          return { json: campaign };
        }
        const match = /^\/3\.0\/campaigns\/(c\d+)(.*)$/.exec(path);
        if (!match) return undefined;
        const [, id, rest] = match;
        const at = kept.findIndex((campaign) => campaign.id === id);
        if (at === -1) return { status: 404, json: refusal("Not found") };
        if (method === "GET" && rest === "") return { json: kept[at] };
        if (method === "GET") return { json: { is_ready: true } };
        if (kept[at].status !== "save") {
          return { status: 400, json: refusal("This campaign was changed") };
        }
        if (method === "DELETE") kept.splice(at, 1);
        if (method === "POST") {
          kept[at].status = "sending";
          sent++;
        }
        if (method === "PATCH") Object.assign(kept[at], sentJson(request));
        return method === "PATCH" ? { json: kept[at] } : { status: 204 };
      };
      return { answers, sent: () => sent };
    }

    /** Runs the same delivery twice, the second after so many requests. */
    async function twice(after: number) {
      const { answers, sent } = remembering();
      let count = 0;
      let second: Promise<unknown> = Promise.resolve();
      const input = { ...WHOLE_INPUT, media: [] };
      await using server = await startPlatform((request) => {
        if (count++ === after) {
          second = runPublish(mailchimpPublishAction, FIELDS, input);
          second.catch(() => {});
        }
        return answers(request) ?? reply(request);
      });
      const first = publish(server.address, input);
      const [one] = await Promise.allSettled([first]);
      const [two] = await Promise.allSettled([second]);
      return { outcomes: [one, two], sent: sent() };
    }

    it.each([0, 1, 2, 3, 4, 5, 6])(
      "sends one and never says refused: %s requests apart",
      async (after) => {
        const { outcomes, sent } = await twice(after);
        expect(sent).toBe(1);
        for (const outcome of outcomes) {
          if (outcome.status === "fulfilled") continue;
          expect((outcome.reason as Error).name).toBe("Unclear");
        }
        expect(outcomes.some(({ status }) => status === "fulfilled")).toBe(
          true,
        );
      },
    );

    it("stops if it can't tell which run was first", async () => {
      let made = false;
      const { error, posts } = await send((request) => {
        if (request.method === "POST") made = true;
        // Without the time at which this run's own campaign was made.
        return made
          ? earlier("save", TITLE, { create_time: "2026-12-25T10:00:00Z" })(
              request,
            )
          : undefined;
      });
      expect(error?.name).toBe("Unclear");
      expect(error?.message).toMatch(/Another run/);
      expect(posts).toBe(0);
    });

    const goingOut = at("GET /3.0/campaigns/c1", {
      json: { status: "sending" },
    });

    it.each([
      "PUT /3.0/campaigns/c1/content",
      "GET /3.0/campaigns/c1/send-checklist",
      "POST /3.0/campaigns/c1/actions/send",
    ])("deletes nothing that is going out, after %s", async (step) => {
      for (const status of [
        goingOut,
        at("GET /3.0/campaigns/c1", "drop"),
        at("GET /3.0/campaigns/c1", { status: 401 }),
      ]) {
        const { error, done } = await send(
          (request) =>
            at(step, { status: 400, json: refusal("Bad state") })(request) ??
            status(request),
        );
        expect(error?.name).toBe("Unclear");
        expect(error?.message).toMatch(/Look in Mailchimp.*Bad state/);
        expect(done.some((each) => each.startsWith("DELETE"))).toBe(false);
      }
    });

    it.each([
      "This campaign is currently sent",
      "Cannot send a campaign that is currently sending",
      "The campaign has already been sent",
    ])("reads that it was sent from Mailchimp's words: %s", async (words) => {
      const { error } = await send(
        at("POST /3.0/campaigns/c1/actions/send", {
          status: 400,
          json: refusal(words),
        }),
      );
      expect(error?.name).toBe("Unclear");
    });
  });

  it.each([
    ...["schedule", "paused", "canceling", "canceled", "something new"],
    // Without a time of sending, it may have been put away as a draft.
    "archived",
  ])("leaves it to a person when somebody stepped in: %s", async (status) => {
    const { error, done } = await send(earlier(status));
    expect(error?.name).toBe("Unclear");
    expect(error?.message).toMatch(/changed in Mailchimp\. Look in Mailchimp/);
    expect(done.every((step) => step.startsWith("GET"))).toBe(true);
  });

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
        recipients: { list_id: "list1" },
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
      "GET /3.0/campaigns",
      "GET /3.0/lists",
      // Whom the draft is for.
      "GET /3.0/campaigns/c0",
      "PATCH /3.0/campaigns/c0",
      "PUT /3.0/campaigns/c0/content",
      "GET /3.0/campaigns/c0/send-checklist",
      "POST /3.0/campaigns/c0/actions/send",
      "GET /3.0/campaigns/c0",
    ]);
    expect(sentJson(requests[3])).toMatchObject({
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
    expect(error?.message).toMatch(/earlier try.*Look at.*Bad state/);
    expect(done.some((each) => each.startsWith("DELETE"))).toBe(false);
  });

  const SAILORS = { list_id: "list1", segment_opts: { saved_segment_id: 77 } };
  const ALL = { list_id: "list1" };
  const conditions = [{ field: "EMAIL", op: "is", value: "a@b.c" }];

  const isTag = { condition_type: "StaticSegment", field: "static_segment" };
  const TAG = { id: 77, type: "static" };

  /** Uses a draft whose audience is this one when it is found and changed. */
  const useDraft = (
    found: object,
    changed: object,
    segment?: string,
    itself: object = TAG,
  ) =>
    send(
      (request) =>
        earlier("save")(request) ??
        (request.path.endsWith("/c0?fields=recipients")
          ? { json: { recipients: found } }
          : undefined) ??
        at("GET /3.0/lists/list1/segments/77", { json: itself })(request) ??
        (request.method === "PATCH"
          ? { json: { id: "c0", ...sentJson(request), recipients: changed } }
          : reply({ ...request, path: request.path.replace("/c0", "/c1") })),
      {},
      { segment },
    );

  // People can change a draft in Mailchimp before the next try.
  it.each<[string, object, string?]>([
    ["another audience", { list_id: "list2" }],
    ["fewer people", { ...ALL, segments: { excluded: [{ id: "9" }] } }],
    ["a segment", SAILORS],
    ["a target", { ...ALL, segments: { targets: [{ id: "9" }] } }],
    ["a target without an id", { ...ALL, segments: { targets: [{}] } }],
    ["conditions", { ...ALL, segment_opts: { match: "any", conditions } }],
    [
      "a ready-made segment",
      { ...ALL, segment_opts: { prebuilt_segment_id: "x" } },
    ],
    ["everybody", ALL, "Sailors"],
    [
      "another segment",
      { ...ALL, segment_opts: { saved_segment_id: 78 } },
      "Sailors",
    ],
    [
      "two segments",
      { ...SAILORS, segments: { targets: [{ id: "77" }, { id: "78" }] } },
      "Sailors",
    ],
    ["no known target", { ...SAILORS, segments: { targets: [] } }, "Sailors"],
    [
      "an exclusion",
      { ...SAILORS, segments: { excluded: [{ id: "9" }] } },
      "Sailors",
    ],
    [
      "conditions of unknown origin",
      { ...ALL, segment_opts: { saved_segment_id: 77, conditions } },
      "Sailors",
    ],
    ["nobody knows whom", {}],
  ])("sends no draft that goes to %s", async (_, recipients, segment) => {
    const right = segment ? SAILORS : ALL;
    const found = await useDraft(recipients, right, segment);
    // Not even a change, as a person made it what it is.
    expect(found.done.every((step) => step.startsWith("GET"))).toBe(true);
    const changed = await useDraft(right, recipients, segment);
    for (const { error, posts, done } of [found, changed]) {
      expect(error?.name).toBe("Unclear");
      expect(error?.message).toMatch(/other people.*Look in Mailchimp/);
      expect(posts).toBe(0);
      expect(done.some((step) => step.startsWith("DELETE"))).toBe(false);
    }
  });

  const sailorsBy = (match: string, ...conditions: object[]) => ({
    list_id: "list1",
    segment_opts: { saved_segment_id: 77, match, conditions },
    segments: { targets: [{ id: "77" }], excluded: [] },
  });
  const tag = (value: unknown, op = "static_is") => ({ ...isTag, op, value });
  const berlin = { field: "MMERGE1", op: "is", value: "Berlin" };
  const active = {
    field: "aim",
    op: "open",
    value: "any",
    extra: { a: 1, b: 2 },
  };
  const SAVED = {
    id: 77,
    type: "saved",
    options: { match: "all", conditions: [berlin, active] },
  };

  it("sends a draft described with empty lists", async () => {
    const recipients = {
      ...ALL,
      segment_opts: { match: "any", conditions: [], saved_segment_id: 0 },
      segments: { targets: [], excluded: [] },
    };
    const { result, posts } = await useDraft(recipients, recipients);
    expect(result?.id).toBe("c0");
    expect(posts).toBe(1);
  });

  it.each<[string, object, object]>([
    ["a tag, without a condition", TAG, sailorsBy("any")],
    ["a tag and its one condition", TAG, sailorsBy("any", tag(77))],
    ["a tag as text", TAG, sailorsBy("all", tag("77"))],
    ["a segment, without conditions", SAVED, sailorsBy("all")],
    [
      "a segment's own conditions in another order",
      SAVED,
      sailorsBy("all", { ...active, extra: { b: 2, a: 1 } }, berlin),
    ],
  ])("sends a draft for %s", async (_, itself, recipients) => {
    const { result, posts } = await useDraft(
      recipients,
      recipients,
      "Sailors",
      itself,
    );
    expect(result?.id).toBe("c0");
    expect(posts).toBe(1);
  });

  // All of these name the right target.
  it.each<[string, object, object]>([
    ["a tag and more", TAG, sailorsBy("any", tag(77), berlin)],
    ["a tag twice", TAG, sailorsBy("any", tag(77), tag(77))],
    ["all but a tag", TAG, sailorsBy("any", tag(77, "static_not"))],
    ["another tag", TAG, sailorsBy("any", tag(78))],
    ["something else than a tag", TAG, sailorsBy("any", berlin)],
    ["a segment and more", SAVED, sailorsBy("all", berlin, active, tag(77))],
    // With "all", fewer conditions mean more people.
    ["a part of a segment", SAVED, sailorsBy("all", berlin)],
    ["either part of a segment", SAVED, sailorsBy("any", berlin, active)],
    ["a segment nobody can describe", {}, sailorsBy("all", berlin)],
  ])("sends no draft for %s", async (_, itself, recipients) => {
    const right = sailorsBy("all");
    for (const [found, changed] of [
      [recipients, right],
      [right, recipients],
    ]) {
      const { error, posts } = await useDraft(
        found,
        changed,
        "Sailors",
        itself,
      );
      expect(error?.name).toBe("Unclear");
      expect(error?.message).toMatch(/other people.*Look in Mailchimp/);
      expect(posts).toBe(0);
    }
  });

  it("changes no draft whose audience can't be read", async () => {
    for (const which of ["/c0?fields=recipients", "/segments/77?"]) {
      const { error, done } = await send(
        (request) =>
          earlier("save")(request) ??
          (request.path.includes(which)
            ? { status: 403, json: refusal("No") }
            : undefined) ??
          (request.path.endsWith("fields=recipients")
            ? { json: { recipients: sailorsBy("any") } }
            : undefined),
        {},
        { segment: "Sailors" },
      );
      expect(error?.name).toBe("Unclear");
      expect(done.every((step) => step.startsWith("GET"))).toBe(true);
    }
  });

  const several = (...campaigns: [status: string, title: string][]) =>
    at("GET /3.0/campaigns", {
      json: {
        campaigns: campaigns.map(([status, title], index) => ({
          id: `c${index}`,
          status,
          settings: { title },
        })),
      },
    });

  it.each<[string, ...Parameters<typeof several>]>([
    ["two drafts", ["save", TITLE], ["save", TITLE]],
    ["a copy", ["save", `${TITLE} (copy 01)`]],
    ["a copy that was sent", ["sent", `${TITLE} (copy 01)`]],
    ["a draft and a copy", ["save", TITLE], ["save", `${TITLE} (copy 01)`]],
    ["a renamed one", ["sending", "Final (delivery-1), really"]],
  ])("leaves it to a person when there is %s", async (_, ...campaigns) => {
    const { error, done } = await send(several(...campaigns));
    expect(error?.name).toBe("Unclear");
    expect(error?.message).toMatch(/more than one|renamed/);
    expect(error?.message).toMatch(/Look in Mailchimp/);
    expect(done).toEqual(["GET /3.0/campaigns"]);
  });

  it("returns the one that was sent, whatever else there is", async () => {
    const { result } = await send(
      several(["save", `${TITLE} (copy 01)`], ["save", TITLE], ["sent", TITLE]),
    );
    expect(result).toEqual({ id: "c2", url: LIVE });
  });

  it("sends nothing when it can't tell whether it sent already", async () => {
    for (const answer of [{ json: {} }, { status: 500 }]) {
      const { error, posts } = await send(at("GET /3.0/campaigns", answer));
      expect(error).toBeInstanceOf(Error);
      expect(posts).toBe(0);
    }
  });

  it("refuses a title that is too long for a subject", async () => {
    const { error, done } = await send(undefined, { title: "x".repeat(151) });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/151 characters.*150/);
    expect(done).toEqual(["GET /3.0/campaigns"]);
  });

  it("goes by the mark at the end of a title, not by its words", async () => {
    const changed = "Fish &amp; &quot;chips&quot; (delivery-1)";
    const { result, posts } = await send((request) =>
      request.method === "POST" && request.path === "/3.0/campaigns"
        ? {
            json: {
              id: "c1",
              ...sentJson(request),
              settings: { title: changed },
            },
          }
        : undefined,
    );
    expect(result?.url).toBe(LIVE);
    expect(posts).toBe(1);
    const again = await send(earlier("sent", changed));
    expect(again.result?.id).toBe("c0");
  });

  it("refuses a cover that readers couldn't load", async () => {
    const media = [{ ...cover, url: "http://127.0.0.1:1/m/1" }];
    const { error, done } = await send(undefined, { media });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/public.*Nothing was posted/);
    expect(done).toEqual(["GET /3.0/campaigns"]);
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
    account: () => "Tide letter (list1) · 1,284 readers",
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
    expect(name).toBe("Tide letter, Sailors (list1/77) · 312 readers");
  });

  // The app asks people to approve by this number.
  it("never leaves an old number of readers standing", async () => {
    for (const answer of ["drop", { status: 500 }, { json: {} }] as const) {
      const { name } = await check(at("GET /3.0/lists", answer));
      expect(name).toBe("Number of readers unknown");
    }
    const lists = [{ id: "list1", name: "Tide letter" }];
    const { name } = await check(at("GET /3.0/lists", { json: { lists } }));
    expect(name).toBe("Tide letter (list1) · number of readers unknown");
  });

  it.each([
    ...["gmail.com", "yahoo.com.br", "yahoo.co.jp", "ymail.com", "hotmail.be"],
    ...["live.ca", "live.com.au", "outlook.es", "outlook.com.br", "msn.com"],
    ...["gmx.co.uk", "GMX.net", "web.de", "icloud.com", "proton.me"],
  ])("allows an address at %s, which nobody can verify", async (domain) => {
    const more = { fromEmail: `anna@${domain}` };
    const { result } = await check(undefined, more);
    expect(result).toEqual({ valid: true });
  });

  it("asks Mailchimp whether another domain is a public one", async () => {
    const { result } = await check(
      at("GET /3.0/verified-domains/post.example", {
        json: { verified: false, is_free_email_provider: true },
      }),
      { fromEmail: "anna@post.example" },
    );
    expect(result).toEqual({ valid: true });
  });

  it.each([
    "web.example.com",
    "mail.example.com",
    "gmail.example",
    "me.uk",
    "gmail.com.example.org",
    "yahoo.example",
    "example.yahoo.com",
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
        at("GET /3.0/verified-domains/example.com", {
          json: { domain: "example.com", verified: false },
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
  const { error, done } = await send(undefined, { media });
  expect(error?.name).toBe("PostRefused");
  expect(done).toEqual(["GET /3.0/campaigns"]);
});

/** The same input gives a problem before the review: see `lib/compose`. */
describe("what the module says of it", () => {
  const { title, excerpt } = mailchimpModule.content;

  it("is what the piece refuses in a title", async () => {
    const long = `  ${"a".repeat(75)}   ${"a".repeat(75)}`;
    expect(title?.count(long)).toBe(151);
    const { error } = await send(undefined, { title: long });
    expect(error?.message).toMatch(/151 characters/);
  });

  it("is what the piece shortens in a summary", async () => {
    const long = "word ".repeat(31);
    expect(excerpt?.count(long)).toBe(154);
    const { requests } = await send(undefined, { excerpt: long });
    const made = requests.find(
      ({ method, path }) => method === "POST" && path === "/3.0/campaigns",
    );
    const { settings } = sentJson(made!) as {
      settings: { preview_text: string };
    };
    expect(settings.preview_text).toMatch(/…$/);
    expect(settings.preview_text.length).toBeLessThanOrEqual(150);
  });

  it("shortens a summary whose link alone is too long", async () => {
    const long = `Read more: https://example.com/${"x".repeat(150)}`;
    const { error, requests } = await send(undefined, { excerpt: long });
    expect(error).toBeUndefined();
    const made = requests.find(
      ({ method, path }) => method === "POST" && path === "/3.0/campaigns",
    );
    expect(sentJson(made!)).toMatchObject({
      settings: { preview_text: "Read more…" },
    });
  });
});
