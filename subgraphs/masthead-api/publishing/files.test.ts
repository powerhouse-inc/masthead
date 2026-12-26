const { safeFetch } = vi.hoisted(() => ({ safeFetch: vi.fn() }));
vi.mock("../../../lib/safe-fetch.js", async (original) => ({
  ...(await original()),
  safeFetch,
}));
const { UnsafeAddress } = await import("../../../lib/safe-fetch.js");
const {
  fetchImage,
  getFile,
  introduceAttachments,
  isForGood,
  lookAtFile,
  whyNot,
} = await import("./files.js");

const PNG = new Uint8Array(40);
PNG.set(Buffer.from("\x89PNG\r\n\x1a\n", "latin1"));
PNG.set([0, 0, 0, 4, 0, 0, 0, 5], 16);

const ADDRESS = "https://a.example/p.png";
const get = () => fetchImage(ADDRESS);
const answers = (...list: (Response | Error)[]) => {
  safeFetch.mockReset();
  for (const one of list) {
    if (one instanceof Error) safeFetch.mockRejectedValueOnce(one);
    else safeFetch.mockResolvedValueOnce(one);
  }
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("an image from another server", () => {
  it("is kept with its real type, whatever the server calls it", async () => {
    const headers = { "content-type": "text/html" };
    answers(new Response(PNG, { headers }));
    const file = await get();
    expect(file).toMatchObject({
      ...{ mime_type: "image/png", bytes: 40, width: 4, height: 5 },
      ...{ data: Buffer.from(PNG).toString("base64"), problem: null },
    });
    expect(file.name).toMatch(/^[\w-]{24}\.png$/);
  });

  it("is found behind redirects, and each is checked", async () => {
    const to = (location: string) =>
      new Response(null, { status: 302, headers: { location } });
    answers(to("/q.png"), to("https://b.example/r.png"), new Response(PNG));
    await get();
    expect(safeFetch.mock.calls.map(([address]) => address as string)).toEqual([
      ADDRESS,
      "https://a.example/q.png",
      "https://b.example/r.png",
    ]);
    answers(...Array.from({ length: 9 }, () => to("/again")));
    await expect(get()).rejects.toThrow("from one to the next");
    expect(safeFetch).toHaveBeenCalledTimes(6);
  });

  const status = (code: number) => new Response("no", { status: code });
  it.each([
    [status(404), true, "Its server answered with status 404."],
    [status(429), false, "Its server answered with status 429."],
    [status(503), false, "Its server answered with status 503."],
    [new Error("reset"), false, "Its server doesn't answer."],
    [new Response("<svg></svg>"), true, "It isn't a JPEG"],
    [
      new Response(null, {
        ...{ status: 302, headers: { location: "http://a.example/p.png" } },
      }),
      ...([true, "It leads on to an address that doesn't start with"] as const),
    ],
    [
      new Response(PNG, { headers: { "content-length": "99999999" } }),
      ...([true, "It is larger than 8 MB."] as const),
    ],
    [new UnsafeAddress("This address is private."), true, "This address is"],
  ])(
    "can't be used, and why is said, and whether for good (%#)",
    async (one, isOver, why) => {
      answers(one);
      const error: unknown = await get().catch((caught: unknown) => caught);
      expect(whyNot(error)).toContain(why);
      expect(isForGood(error)).toBe(isOver);
    },
  );
});

describe("a file of the post", () => {
  const said = { mimeType: "image/png", bytes: 40, kind: "IMAGE" as const };
  const sleep = vi.fn(async () => {});
  const look = (media = said) =>
    getFile({ source: "ref:attachment://v1:a", media }, "p", {
      ...{ lookAtFile, sleep },
    });
  const download = vi.fn();
  const holds = (sizeBytes: number, bytes: Uint8Array) =>
    download.mockImplementation(() =>
      Promise.resolve({
        header: { sizeBytes, mimeType: "image/png" },
        body: new Blob([bytes as BlobPart]).stream(),
      }),
    );

  it("can't be looked at until the Switchboard hands over its files", async () => {
    expect((await look()).problem).toMatch(/couldn't read/);
    introduceAttachments({ download });
  });

  it("is what the post says, or isn't used", async () => {
    holds(40, PNG);
    expect(await look()).toMatchObject({
      ...{ mime_type: "image/png", bytes: 40, data: null, problem: null },
    });
    expect(download).toHaveBeenCalledWith({
      ...{ ref: "attachment://v1:a", documentId: "p" },
    });
    for (const other of [
      { ...said, bytes: 41 },
      { ...said, mimeType: "image/jpeg" },
    ]) {
      expect((await look(other)).problem).toMatch(/isn't what the post says/);
    }
  });

  it("is looked at again if that failed for a moment", async () => {
    holds(40, PNG);
    download.mockRejectedValueOnce(new Error("busy"));
    expect((await look()).problem).toBeNull();
    expect(sleep).toHaveBeenCalled();
  });

  it("has to be uploaded whole", async () => {
    const pending = Object.assign(new Error(), { name: "AttachmentPending" });
    download.mockRejectedValue(pending);
    expect((await look()).problem).toMatch(/upload hasn't finished/);
  });
});
