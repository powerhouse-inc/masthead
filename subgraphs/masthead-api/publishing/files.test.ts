import type { FileRow } from "./ledger.js";

const { safeFetch } = vi.hoisted(() => ({ safeFetch: vi.fn() }));
vi.mock("../../../lib/safe-fetch.js", async (original) => ({
  ...(await original()),
  safeFetch,
}));
const { UnsafeAddress } = await import("../../../lib/safe-fetch.js");
const { fetchImage, getFile, introduceAttachments, lookAtFile } =
  await import("./files.js");

const PNG = new Uint8Array(40);
PNG.set(Buffer.from("\x89PNG\r\n\x1a\n", "latin1"));
PNG.set([0, 0, 0, 4, 0, 0, 0, 5], 16);

const parts = { lookAtFile, fetchImage, sleep: vi.fn(async () => {}) };
const ADDRESS = "https://a.example/p.png";
const get = (): Promise<FileRow> =>
  getFile({ source: `src:${ADDRESS}`, shown: "p.png" }, "post-1", parts);
const answers = (...list: (Response | Error)[]) => {
  safeFetch.mockReset();
  for (const one of list) {
    if (one instanceof Error) safeFetch.mockRejectedValueOnce(one);
    else safeFetch.mockResolvedValueOnce(one);
  }
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  parts.sleep.mockClear();
});
afterEach(() => vi.restoreAllMocks());

describe("an image from another server", () => {
  it("is kept with its real type, whatever the server calls it", async () => {
    const headers = { "content-type": "text/html" };
    answers(new Response(PNG, { headers }));
    const file = await get();
    expect(file).toMatchObject({
      ...{ post_id: "post-1", source: `src:${ADDRESS}`, problem: null },
      ...{ mime_type: "image/png", bytes: 40, width: 4, height: 5 },
      data: Buffer.from(PNG).toString("base64"),
    });
    expect(file.name).toMatch(/^[\w-]{24}\.png$/);
  });

  it("is found behind redirects, and each is checked", async () => {
    const to = (location: string) =>
      new Response(null, { status: 302, headers: { location } });
    answers(to("/q.png"), to("https://b.example/r.png"), new Response(PNG));
    expect((await get()).problem).toBeNull();
    expect(safeFetch.mock.calls.map(([address]) => address as string)).toEqual([
      ADDRESS,
      "https://a.example/q.png",
      "https://b.example/r.png",
    ]);
    answers(...Array.from({ length: 9 }, () => to("/again")));
    expect((await get()).problem).toMatch(/p\.png can't be copied/);
    expect(safeFetch).toHaveBeenCalledTimes(6);
  });

  it.each([
    [new Response("no", { status: 404 }), /status 404/],
    [new Response("<svg></svg>"), /isn't a JPEG/],
    [
      new Response(null, {
        ...{ status: 302, headers: { location: "http://a.example/p.png" } },
      }),
      /p\.png can't be copied\. It leads on to an address that doesn't start with/,
    ],
    [
      new Response(PNG, { headers: { "content-length": "99999999" } }),
      /larger than 8 MB/,
    ],
    [new UnsafeAddress("This address is private."), /private/],
  ])("can't be used, and which one and why is said (%#)", async (one, why) => {
    answers(one);
    expect(await get()).toMatchObject({
      problem: expect.stringMatching(why) as string,
      data: null,
    });
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("is tried again if its server doesn't answer", async () => {
    answers(
      new Error("reset"),
      new Response("", { status: 429 }),
      new Response(PNG),
    );
    expect((await get()).problem).toBeNull();
    answers(
      ...Array.from({ length: 3 }, () => new Response("", { status: 503 })),
    );
    expect((await get()).problem).toMatch(/p\.png .*status 503/);
    answers(new Error("a"), new Error("b"), new Error("c"));
    expect((await get()).problem).toMatch(/p\.png .*doesn't answer/);
  });
});

describe("a file of the post", () => {
  const said = { mimeType: "image/png", bytes: 40, kind: "IMAGE" as const };
  const look = (media = said) =>
    getFile({ source: "ref:attachment://v1:a", shown: "", media }, "p", parts);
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

  it("has to be uploaded whole", async () => {
    const pending = Object.assign(new Error(), { name: "AttachmentPending" });
    download.mockRejectedValue(pending);
    expect((await look()).problem).toMatch(/upload hasn't finished/);
  });
});
