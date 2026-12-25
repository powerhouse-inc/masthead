import {
  AppConnectionType,
  createMockActionContext,
  createPiece,
  PieceAuth,
  Property,
} from "@powerhousedao/pieces-framework";
import type { PublishInput } from "../../integrations/types.js";
import { PostRefused, RateLimited } from "./errors.js";
import { publishAction, type Published } from "./publish.js";
import { errorOf, WHOLE_INPUT } from "./testing.js";

const TOKEN = "tok_4711-geheim";

const exampleAuth = PieceAuth.CustomAuth({
  required: true,
  props: {
    address: Property.ShortText({ displayName: "Address", required: true }),
    key: PieceAuth.SecretText({ displayName: "Key", required: true }),
  },
});

type Given = { auth: { props: { key: string } }; input: PublishInput };

function run(
  publish: (given: Given) => Promise<Published>,
  propsValue: object = WHOLE_INPUT,
) {
  const action = publishAction({ auth: exampleAuth, publish });
  return action.run({
    ...createMockActionContext<typeof action.props>({
      propsValue: propsValue as never,
    }),
    auth: {
      type: AppConnectionType.CUSTOM_AUTH,
      props: { address: "https://example.com", key: TOKEN },
    },
  });
}

/** What the piece gets for these fields. */
async function inputFor(propsValue: object): Promise<PublishInput> {
  const publish = vi.fn((_: Given) => Promise.resolve({ id: "1", url: null }));
  await run(publish, propsValue);
  return publish.mock.calls[0][0].input;
}

describe("publishAction", () => {
  it("is an action that runs once", () => {
    const publish = () => Promise.resolve({ id: "1", url: null });
    const action = publishAction({ auth: exampleAuth, publish });
    expect(action).toMatchObject({
      name: "publish",
      defaultRetry: { maxAttempts: 1 },
      defaultTimeoutSeconds: 60,
      requireAuth: true,
    });
    const slow = publishAction({
      auth: exampleAuth,
      timeoutSeconds: 300,
      publish,
    });
    expect(slow.defaultTimeoutSeconds).toBe(300);
    const piece = createPiece({
      displayName: "Example",
      logoUrl: "",
      authors: [],
      auth: exampleAuth,
      actions: [action],
      triggers: [],
    });
    expect(Object.keys(piece.actions())).toEqual(["publish"]);
  });

  // `WHOLE_INPUT` has every field of `PublishInput`, or `pnpm tsc` fails.
  it("has the fields of PublishInput, and passes them on", async () => {
    const publish = () => Promise.resolve({ id: "1", url: null });
    const { props } = publishAction({ auth: exampleAuth, publish });
    expect(Object.keys(props).sort()).toEqual(Object.keys(WHOLE_INPUT).sort());
    await expect(inputFor(WHOLE_INPUT)).resolves.toEqual(WHOLE_INPUT);
  });

  it("fills in what a person left empty", async () => {
    await expect(
      inputFor({ role: "POST", text: "Hi", deliveryId: "d", link: "" }),
    ).resolves.toEqual({
      role: "POST",
      title: "",
      text: "Hi",
      html: "",
      markdown: "",
      excerpt: "",
      tags: [],
      link: undefined,
      canonicalUrl: undefined,
      media: [],
      deliveryId: "d",
    });
  });

  it.each<[string, object, RegExp]>([
    ["no delivery id", { deliveryId: " " }, /delivery id/],
    ["an unknown role", { role: "BOSS" }, /MAIN, TEASER, COPY or POST/],
    ["media that is no list", { media: { url: "x" } }, /JSON list/],
    [
      "media without a type",
      { media: [{ url: "x", kind: "IMAGE" }] },
      /mimeType/,
    ],
    ["tags that are no list", { tags: "a, b" }, /tags/],
  ])("refuses %s before the piece runs", async (_, wrong, message) => {
    const publish = vi.fn(() => Promise.resolve({ id: "1", url: null }));
    const error = await errorOf(run(publish, { ...WHOLE_INPUT, ...wrong }));
    expect(error.name).toBe("PostRefused");
    expect(error.message).toMatch(message);
    expect(publish).not.toHaveBeenCalled();
  });

  it("returns the id and the live address, and nothing else", async () => {
    const more = { id: "1", url: "https://example.com/1", token: TOKEN };
    await expect(run(() => Promise.resolve(more))).resolves.toEqual({
      id: "1",
      url: "https://example.com/1",
    });
  });

  it("has no address rather than one that isn't https", async () => {
    await expect(
      run(() => Promise.resolve({ id: "1", url: "/posts/1" })),
    ).resolves.toEqual({ id: "1", url: null });
  });

  it("keeps an error's name, and only its message", async () => {
    const cause = Object.assign(new PostRefused("No."), {
      response: { body: WHOLE_INPUT.text, headers: { key: TOKEN } },
    });
    const refused = await errorOf(run(() => Promise.reject(cause)));
    expect(refused).toMatchObject({ name: "PostRefused", message: "No." });
    expect(Object.keys(refused)).toEqual(["name"]);
    expect(refused.cause).toBeUndefined();

    const unclear = await errorOf(
      run(() => Promise.reject(new TypeError("fetch failed"))),
    );
    expect(unclear).toMatchObject({
      name: "TypeError",
      message: "fetch failed",
    });
  });

  it("takes credentials and the post out of every message", async () => {
    const quote = `${TOKEN} | ${JSON.stringify(WHOLE_INPUT)}`;
    for (const thrown of [
      new PostRefused(quote),
      new RateLimited(quote, 30),
      new Error(quote),
    ]) {
      const error = await errorOf(run(() => Promise.reject(thrown)));
      expect(error.name).toBe(thrown.name);
      const { title, text, excerpt, media } = WHOLE_INPUT;
      for (const secret of [TOKEN, title, text, excerpt, media[0].alt]) {
        expect(error.message).not.toContain(secret);
      }
    }
    const limited = await errorOf(
      run(() => Promise.reject(new RateLimited(quote, 30))),
    );
    expect(limited.message).toMatch(/retry after 30 s$/);
  });

  it("finds the tokens of other kinds of sign-in", async () => {
    const auth = PieceAuth.OAuth2({
      required: true,
      authUrl: "https://example.com/auth",
      tokenUrl: "https://example.com/token",
      scope: [],
    });
    const action = publishAction({
      auth,
      publish: ({ auth: { access_token } }) =>
        Promise.reject(new Error(`No ${access_token}, no refresh-4711-geheim`)),
    });
    const error = await errorOf(
      action.run({
        ...createMockActionContext<typeof action.props>({
          propsValue: WHOLE_INPUT as never,
        }),
        auth: {
          access_token: "access-4711-geheim",
          data: { refresh_token: "refresh-4711-geheim" },
        } as never,
      }),
    );
    expect(error.message).toBe("No …, no …");
  });
});
