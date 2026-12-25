import {
  AppConnectionType,
  createMockActionContext,
  createPiece,
  PieceAuth,
  Property,
} from "@powerhousedao/pieces-framework";
import type { PublishInput } from "../../integrations/types.js";
import { PostRefused, RateLimited, Unclear } from "./errors.js";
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
    ["a delivery id for no header", { deliveryId: "d-ü" }, /delivery id/],
    ["a delivery id of two lines", { deliveryId: "a\nb" }, /delivery id/],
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

  it("passes on the size of an image or video, if it is given", async () => {
    const item = WHOLE_INPUT.media[0];
    const media = [
      { ...item, width: 800, height: 1000 },
      { ...item, width: null, height: null },
    ];
    const input = await inputFor({ ...WHOLE_INPUT, media });
    expect(input.media.map(({ width, height }) => [width, height])).toEqual([
      [800, 1000],
      [undefined, undefined],
    ]);
  });

  it("refuses a size that is no number", async () => {
    const media = [{ ...WHOLE_INPUT.media[0], width: "800" }];
    const publish = vi.fn(() => Promise.resolve({ id: "1", url: null }));
    const error = await errorOf(run(publish, { ...WHOLE_INPUT, media }));
    expect(error.name).toBe("PostRefused");
    expect(publish).not.toHaveBeenCalled();
  });

  it("returns the id and the live address, and nothing else", async () => {
    const more = { id: "1", url: "https://example.com/1", token: TOKEN };
    await expect(run(() => Promise.resolve(more))).resolves.toEqual({
      id: "1",
      url: "https://example.com/1",
    });
  });

  it.each([
    "/posts/1",
    "http://example.com/1",
    "https://anna:pw@example.com/1",
    "https://127.0.0.1/1",
    `https://example.com/?key=${TOKEN}`,
    `https://example.com/${encodeURIComponent(`/${TOKEN}/`)}`,
    `https://example.com/${Buffer.from(TOKEN).toString("base64")}`,
  ])("has no address rather than %s", async (url) => {
    await expect(run(() => Promise.resolve({ id: "1", url }))).resolves.toEqual(
      { id: "1", url: null },
    );
  });

  it("gives the address as the browser reads it", async () => {
    const url = " https://EXAMPLE.com/ä ";
    await expect(run(() => Promise.resolve({ id: "1", url }))).resolves.toEqual(
      { id: "1", url: "https://example.com/%C3%A4" },
    );
  });

  it.each([
    ["a line of its own", " a\n\nb\u0000 ", "a b"],
    ["a long one", "x".repeat(300), "x".repeat(200)],
    ["none", " ", "delivery-1"],
    ["a credential", TOKEN, "delivery-1"],
    ["the post", WHOLE_INPUT.text, "delivery-1"],
    ["the title as a word", "a-title-nobody-knows", "delivery-1"],
  ])("cleans the id: %s", async (_, id, clean) => {
    await expect(
      run(() => Promise.resolve({ id, url: null })),
    ).resolves.toEqual({ id: clean, url: null });
  });

  it("only shows an example when a person tests the step", async () => {
    const publish = vi.fn(() => Promise.resolve({ id: "1", url: null }));
    const action = publishAction({ auth: exampleAuth, publish });
    await expect(action.test({} as never)).resolves.toEqual({
      id: "example",
      url: "https://example.com/example",
    });
    expect(publish).not.toHaveBeenCalled();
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
      message: "fetch failed.",
    });
  });

  it("takes credentials and the post out of every message", async () => {
    const { title, text, excerpt, media, tags } = WHOLE_INPUT;
    for (const quote of [title, text, excerpt, media[0].alt]) {
      for (const thrown of [
        new PostRefused("No.", `Not ${quote}`),
        new Unclear("No.", `Not ${quote}`),
      ]) {
        const error = await errorOf(run(() => Promise.reject(thrown)));
        expect(error).toMatchObject({ name: thrown.name, message: "No." });
      }
      const other = new SyntaxError(`Unexpected ${quote}`);
      const error = await errorOf(run(() => Promise.reject(other)));
      expect(error.name).toBe("SyntaxError");
      expect(error.message).not.toContain(quote);
    }
    const said = `Not with ${TOKEN} or ${tags[0]}`;
    const error = await errorOf(
      run(() => Promise.reject(new PostRefused("No.", said))),
    );
    expect(error.message).toBe("No. It said: Not with … or ….");
  });

  it("quotes no platform when the text has less than three words", async () => {
    const input = { ...WHOLE_INPUT, text: "Sold today" };
    const thrown = new PostRefused("No.", "Not that");
    const error = await errorOf(run(() => Promise.reject(thrown), input));
    expect(error.message).toBe("No.");
  });

  it("keeps the time to wait", async () => {
    const error = await errorOf(
      run(() => Promise.reject(new RateLimited("Slow down.", 30))),
    );
    expect(error).toMatchObject({
      name: "RateLimited",
      message: "Slow down. retry after 30 s",
    });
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
        Promise.reject(
          new PostRefused(
            "No.",
            `Neither ${access_token} nor refresh-4711-geheim`,
          ),
        ),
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
    expect(error.message).toBe("No. It said: Neither … nor ….");
  });
});
