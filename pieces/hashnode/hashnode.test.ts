import type { PublishInput } from "../../integrations/types.js";
import { hashnode } from "../../integrations/hashnode/module.js";
import {
  errorOf,
  PNG,
  type Received,
  type Reply,
  runPublish,
  startPlatform,
  testsOfConnection,
  testsOfPublishing,
  WHOLE_INPUT,
} from "../shared/testing.js";
import { HASHNODE_API } from "./lib/api.js";
import { hashnodePublishAction } from "./lib/actions/publish.js";
import { hashnodeAuth } from "./lib/auth.js";

const TOKEN = "hn-4711-geheim";
const LIVE = "https://anna.hashnode.dev/a-title";
const CDN = "https://cdn.hashnode.com/res/image.png";
const BLOG = "anna.hashnode.dev";

const signIn = { token: ` ${TOKEN}\n`, blog: `https://${BLOG}/some/page` };

const publish = (address: string, input: PublishInput) => {
  HASHNODE_API.address = address;
  return runPublish(hashnodePublishAction, signIn, input);
};

interface Call {
  query: string;
  variables: Record<string, unknown> & { input?: Record<string, unknown> };
}

const callOf = ({ body }: Received) => JSON.parse(body.toString()) as Call;

const asks = (request: Received, what: string) =>
  request.path === "/" && request.body.toString().includes(what);

const isPost = (request: Received) => asks(request, "publishPost(");

const members = (role: string) => ({
  edges: [{ node: { role, user: { id: "u1" } } }],
});

function reply(request: Received): Reply {
  const data = (value: object) => ({ json: { data: value } });
  if (request.path === "/storage/key-1") return { status: 200 };
  if (isPost(request)) {
    return data({ publishPost: { post: { id: "11", url: LIVE } } });
  }
  if (asks(request, "createImageUploadURL(")) {
    const url = `http://${request.headers.host}/storage/key-1`;
    const presignedPut = { url, key: "key-1" };
    return data({ createImageUploadURL: { presignedPut } });
  }
  if (asks(request, "confirmImageUpload(")) {
    return data({ confirmImageUpload: { ok: true, cdnUrl: CDN } });
  }
  if (asks(request, "publication(")) {
    return data({ publication: { id: "p1", members: members("OWNER") } });
  }
  if (asks(request, "me {")) {
    const publications = { edges: [{ node: { id: "p1" } }] };
    return data({ me: { id: "u1", username: "anna", publications } });
  }
  return { status: 404 };
}

const failure = (message: string, code: string, path?: string[]) => ({
  errors: [{ message, extensions: { code }, path }],
});

const refusal = (message: string) => failure(message, "BAD_USER_INPUT");

const NO_PRO =
  "Publication does not have an active Pro plan. Upgrade in your dashboard to access this via the API.";

/** Publishes with one cover and tells what was sent. */
async function send(
  more: Partial<PublishInput> = {},
  answer: (request: Received) => Reply | undefined = () => undefined,
) {
  await using server = await startPlatform((request) => {
    if (request.path === "/m/1") return { body: PNG };
    return answer(request) ?? reply(request);
  });
  const media = [{ ...WHOLE_INPUT.media[0], url: `${server.address}/m/1` }];
  const done = publish(server.address, { ...WHOLE_INPUT, media, ...more });
  const [result] = await Promise.allSettled([done]);
  const requests = server.requests.filter(({ path }) => path !== "/m/1");
  const post = requests.find(isPost);
  return {
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    requests,
    input: post && callOf(post).variables.input,
  };
}

async function validate(answer: (request: Received) => Reply | undefined) {
  await using server = await startPlatform(
    (request) => answer(request) ?? reply(request),
  );
  HASHNODE_API.address = server.address;
  return await hashnodeAuth.validate?.({ auth: signIn } as never);
}

describe("the Hashnode piece", () => {
  testsOfPublishing({
    publish,
    isPost,
    reply,
    published: { id: "11", url: LIVE },
    refusal,
    secrets: [TOKEN],
    loadsMedia: true,
    sendsAlt: "Hashnode has no field for the alt text of a cover",
    sendsCanonical: true,
  });

  testsOfConnection({
    auth: hashnodeAuth,
    fields: (address) => {
      HASHNODE_API.address = address;
      return { token: TOKEN, blog: BLOG };
    },
    isPost,
    reply,
    refusal,
    secrets: [TOKEN],
    account: () => `@anna on ${BLOG}`,
  });

  it("uploads the cover, then posts once, as approved", async () => {
    const { requests, input } = await send();
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "POST /",
      "POST /",
      "PUT /storage/key-1",
      "POST /",
      "POST /",
    ]);
    expect(callOf(requests[0]).variables).toEqual({ host: BLOG });
    expect(requests[2].body).toEqual(PNG);
    expect(requests[2].headers["content-type"]).toBe("image/png");
    // The token stays with Hashnode.
    expect(requests[2].headers.authorization).toBeUndefined();
    expect(requests[0].headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(input).toEqual({
      publicationId: "p1",
      title: WHOLE_INPUT.title,
      contentMarkdown: WHOLE_INPUT.markdown,
      subtitle: WHOLE_INPUT.excerpt,
      tags: [
        { slug: "harbour", name: "harbour" },
        { slug: "sunrise", name: "sunrise" },
      ],
      originalArticleURL: WHOLE_INPUT.canonicalUrl,
      coverImage: CDN,
    });
  });

  it("writes tags as Hashnode takes them, 15 at most", async () => {
    const tags = ["Web Dev", "web-dev", " ", "Node.js", "Über uns"];
    const many = Array.from({ length: 20 }, (_, at) => `t${at}`);
    const { input } = await send({ tags: [...tags, ...many] });
    const sent = input?.tags as { slug: string; name: string }[];
    expect(sent).toHaveLength(15);
    expect(sent.slice(0, 3)).toEqual([
      { slug: "web-dev", name: "Web Dev" },
      { slug: "node-js", name: "Node.js" },
      { slug: "über-uns", name: "Über uns" },
    ]);
  });

  it("sends nothing with more text than Hashnode takes", async () => {
    const { error, requests } = await send({ markdown: "ü".repeat(50_000) });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/too long/);
    expect(requests).toHaveLength(0);
  });

  it.each([
    ["UNAUTHENTICATED", "SignInExpired"],
    ["FORBIDDEN", "PostRefused"],
    ["NOT_FOUND", "PostRefused"],
    ["BAD_USER_INPUT", "PostRefused"],
    ["INTERNAL_SERVER_ERROR", "Unclear"],
    ["SOMETHING_NEW", "Unclear"],
  ])("reads a %s that comes with a 200", async (code, name) => {
    const { error } = await send({}, (request) =>
      isPost(request)
        ? { json: { data: null, ...failure("No", code, ["publishPost"]) } }
        : undefined,
    );
    expect(error?.name).toBe(name);
  });

  it.each([
    ["a field of the new post failed", ["publishPost", "post", "url"], null],
    [
      "the post is in the answer",
      ["publishPost"],
      { publishPost: { post: { id: "11", url: LIVE } } },
    ],
  ])("doesn't claim refused when %s", async (_, path, data) => {
    const json = { data, ...failure("No", "FORBIDDEN", path) };
    const { error } = await send({}, (request) =>
      isPost(request) ? { json } : undefined,
    );
    expect(error?.name ?? "Unclear").toBe("Unclear");
  });

  it("posts nothing when the upload is too large for Hashnode", async () => {
    const { error, input } = await send({}, (request) =>
      asks(request, "confirmImageUpload(")
        ? { json: { data: { confirmImageUpload: { ok: false } } } }
        : undefined,
    );
    expect(error?.name).toBe("PostRefused");
    expect(input).toBeUndefined();
  });

  it("says in plain words that a paid plan is needed", async () => {
    const paid = { json: failure(NO_PRO, "FORBIDDEN", ["publication"]) };
    const result = await validate((request) =>
      asks(request, "publication(") ? paid : undefined,
    );
    expect(result).toEqual({
      valid: false,
      error: expect.stringMatching(/paid Pro plan.*Billing/) as string,
    });
  });

  it.each([
    ["CONTRIBUTOR", false],
    ["EDITOR", true],
    ["OWNER", true],
  ])("knows whether a %s may publish", async (role, valid) => {
    const publication = { id: "p2", members: members(role) };
    const result = await validate((request) =>
      asks(request, "publication(")
        ? { json: { data: { publication } } }
        : undefined,
    );
    expect(result?.valid).toBe(valid);
  });

  it.each([
    ["there is no such blog", null, /no blog/],
    [
      "the account isn't a member",
      { id: "p2", members: { edges: [] } },
      /isn't a member/,
    ],
  ])("says when %s", async (_, publication, message) => {
    const result = await validate((request) =>
      asks(request, "publication(")
        ? { json: { data: { publication } } }
        : undefined,
    );
    expect(result).toEqual({
      valid: false,
      error: expect.stringMatching(message) as string,
    });
  });

  it("keeps HTML in the text from being read as HTML", async () => {
    const markdown = "Vec<String> {{ x }} `<b>`";
    const { input } = await send({ markdown });
    expect(input?.contentMarkdown).toBe("Vec&lt;String> {{ x }} `<b>`");
  });

  it("names C# and C++ apart from C", async () => {
    const { input } = await send({ tags: ["C#", "C++", "C"] });
    expect(input?.tags).toEqual([
      { slug: "csharp", name: "C#" },
      { slug: "cpp", name: "C++" },
      { slug: "c", name: "C" },
    ]);
  });

  it("never says refused on a second try, as it can't look", async () => {
    await using server = await startPlatform(() => ({ status: 401 }));
    const input = { ...WHOLE_INPUT, media: [], repeat: true };
    const error = await errorOf(publish(server.address, input));
    expect(error.name).toBe("Unclear");
    expect(error.message).toMatch(/earlier try/);
  });
});

/** The same input gives a problem before the review: see `lib/compose`. */
describe("what the module says of it", () => {
  const { tags, count, maxLength } = hashnode.content;

  it("names the tags that the piece leaves out", async () => {
    const given = ["!!", ...Array.from({ length: 16 }, (_, at) => `t${at}`)];
    const { input } = await send({ tags: given });
    const sent = (input!.tags as { name: string }[]).map(({ name }) => name);
    const { tooMany, noLetters } = tags!.lost(given, "");
    const leftOut = [...noLetters, ...tooMany];
    expect(leftOut).toStrictEqual(["!!", "t15"]);
    expect(sent).toStrictEqual(given.filter((tag) => !leftOut.includes(tag)));
  });

  it("counts the Markdown as the piece does", async () => {
    const markdown = `**${"ü".repeat(44_999)}**`;
    expect(count(markdown)).toBeGreaterThan(maxLength!);
    const { error } = await send({ markdown });
    expect(error?.message).toMatch(/too long/);
  });
});
