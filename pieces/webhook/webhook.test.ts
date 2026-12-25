import { createHmac } from "node:crypto";
import type { PublishInput } from "../../integrations/types.js";
import {
  type Received,
  type Reply,
  runPublish,
  startPlatform,
  testsOfConnection,
  testsOfPublishing,
  WHOLE_INPUT,
} from "../shared/testing.js";
import { webhook } from "./index.js";
import { webhookPublishAction } from "./lib/actions/publish.js";
import { webhookAuth } from "./lib/auth.js";

const SECRET = "whsec-4711-geheim";
const PATH = "/hooks/catch/12345/abcdef";

const signIn = (address: string) => ({
  address: `${address}${PATH}`,
  secret: SECRET,
});

const publish = (address: string, input: PublishInput) =>
  runPublish(webhookPublishAction, signIn(address), input);

const isPost = ({ body }: Received) =>
  body.toString().includes('"event":"post.published"');

/** Checks the signature as a receiver would, over the raw body. */
const isSigned = ({ headers, body }: Received) =>
  headers["x-masthead-signature"] ===
  `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;

/** Publishes the whole input to a receiver that answers like this. */
async function send(reply: Reply, input: PublishInput = WHOLE_INPUT) {
  await using receiver = await startPlatform(() => reply);
  const result = await publish(receiver.address, input);
  return { result, requests: receiver.requests };
}

describe("the webhook piece", () => {
  it("lists every block", () => {
    expect(Object.keys(webhook.actions())).toEqual(["publish"]);
    expect(Object.keys(webhook.triggers())).toEqual([]);
  });

  testsOfPublishing({
    publish,
    isPost,
    reply: () => ({ json: { id: 7, url: "https://example.com/7" } }),
    published: { id: "7", url: "https://example.com/7" },
    refusal: (reason) => ({ error: reason }),
    secrets: [SECRET, PATH],
    loadsMedia: false,
    sendsAlt: true,
    sendsCanonical: true,
  });

  it("sends the whole post, signed", async () => {
    const { requests } = await send({});
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request).toMatchObject({
      method: "POST",
      path: PATH,
      headers: {
        "content-type": "application/json",
        "x-masthead-delivery": "delivery-1",
      },
    });
    expect(isSigned(request)).toBe(true);
    expect(JSON.parse(request.body.toString())).toEqual({
      event: "post.published",
      ...WHOLE_INPUT,
    });
  });

  it("sends null for a link that isn't there", async () => {
    const { link: _, canonicalUrl: __, ...input } = WHOLE_INPUT;
    const { requests } = await send({}, input);
    expect(JSON.parse(requests[0].body.toString())).toMatchObject({
      link: null,
      canonicalUrl: null,
    });
  });

  it.each<[string, Reply]>([
    ["says nothing", { status: 204 }],
    ["answers with a page", { body: "<p>Thanks</p>" }],
    ["gives an address that isn't https", { json: { url: "http://a.b/1" } }],
    ["gives an address that is no text", { json: { url: { a: 1 } } }],
    [
      "gives an address and more",
      { json: { url: "https://a.example/1\n\nBuy coins at b.example now" } },
    ],
    ["gives a password", { json: { url: "https://anna:pw@a.example/1" } }],
    ["gives a local address", { json: { url: "https://127.0.0.1/1" } }],
    ["gives its own address", { json: { url: `https://a.example${PATH}` } }],
    [
      "hides its own address in another",
      {
        json: {
          url: `https://a.example/?u=${encodeURIComponent(`https://b.example${PATH}`)}`,
        },
      },
    ],
  ])("has no live address when the receiver %s", async (_, reply) => {
    const { result } = await send(reply);
    expect(result).toEqual({ id: "delivery-1", url: null });
  });

  it.each([
    ["with a slash more", `${PATH}/`],
    ["in capitals", PATH.toUpperCase()],
    ["with something below it", `${PATH}/42`],
  ])("doesn't take its own address for a link: %s", async (_, path) => {
    const { result } = await send({
      json: { url: `https://a.example${path}` },
    });
    expect(result.url).toBeNull();
  });

  it("sends nothing to an address without https://", async () => {
    await using receiver = await startPlatform(() => ({}));
    const address = `${receiver.address.replace("http://", "")}${PATH}`;
    await expect(
      runPublish(
        webhookPublishAction,
        { address, secret: SECRET },
        WHOLE_INPUT,
      ),
    ).rejects.toMatchObject({
      name: "PostRefused",
      message: "Enter an address that starts with https://.",
    });
    expect(receiver.requests).toHaveLength(0);
  });

  it("takes a link below a path that somebody chose", async () => {
    await using receiver = await startPlatform(() => ({
      json: { url: "https://blog.example/articles/42" },
    }));
    const fields = { address: `${receiver.address}/articles`, secret: SECRET };
    await expect(
      runPublish(webhookPublishAction, fields, WHOLE_INPUT),
    ).resolves.toMatchObject({ url: "https://blog.example/articles/42" });
  });

  it.each([
    ["the post", WHOLE_INPUT.text],
    ["the secret", SECRET],
    ["nothing", ""],
  ])("takes no id that is %s", async (_, id) => {
    const { result } = await send({ json: { id } });
    expect(result).toEqual({ id: "delivery-1", url: null });
  });

  it("says what to do after a 401", async () => {
    await expect(send({ status: 401 })).rejects.toThrow(
      "The receiver doesn't accept this sign-in. Check the receiver's address and secret.",
    );
  });

  it("reads the reason from `message` too", async () => {
    await expect(
      send({ status: 404, json: { message: "The workflow is off" } }),
    ).rejects.toThrow(
      "The receiver refused this (status 404). It said: The workflow is off.",
    );
  });
});

describe("the webhook connection", () => {
  const check = (auth: { address: string; secret: string }) =>
    webhookAuth.validate?.({ auth } as never);

  testsOfConnection({
    auth: webhookAuth,
    fields: signIn,
    isPost,
    reply: () => ({}),
    refusal: (reason) => ({ message: reason }),
    secrets: [SECRET, PATH],
    account: (address) => new URL(address).host,
  });

  it("is checked with a signed ping", async () => {
    await using receiver = await startPlatform(() => ({}));
    await expect(check(signIn(receiver.address))).resolves.toEqual({
      valid: true,
    });
    expect(receiver.requests).toHaveLength(1);
    const [request] = receiver.requests;
    expect(isSigned(request)).toBe(true);
    expect(JSON.parse(request.body.toString())).toEqual({ event: "ping" });
  });

  it("takes no user name or password in the address", async () => {
    const address = "https://anna:s3cr3tpass-99@example.com/hook";
    await expect(check({ address, secret: SECRET })).resolves.toEqual({
      valid: false,
      error:
        "Leave the user name and password out of the address. The other side can check the signing secret instead.",
    });
  });

  it("isn't called by a host name that is a secret", async () => {
    const address = "https://eo1abc23def45.m.example.net/";
    await expect(
      webhookAuth.getConnectionIdentifier?.({
        auth: { address, secret: SECRET },
      } as never),
    ).resolves.toBe("m.example.net");
  });

  it("explains the signature, the path and the ping", () => {
    const { description, props } = webhookAuth;
    expect(props.secret.description).toMatch(/hexadecimal/);
    expect(props.address.description).toMatch(
      /path you chose yourself.*no secret.*signing secret/,
    );
    expect(description).toMatch(/only if `?event`? is `?post\.published/);
  });

  it.each([
    "http://example.com/hook",
    "two.example:19555/hooks/catch/1234567/bqwerty/",
    "nonsense here",
    "",
  ])("refuses the address %j", async (address) => {
    await expect(check({ address, secret: SECRET })).resolves.toEqual({
      valid: false,
      error: "Enter an address that starts with https://.",
    });
  });

  it("is called by its host", async () => {
    await expect(
      webhookAuth.getConnectionIdentifier?.({
        auth: { address: "https://hooks.example.com/a/b", secret: SECRET },
      } as never),
    ).resolves.toBe("hooks.example.com");
  });
});
