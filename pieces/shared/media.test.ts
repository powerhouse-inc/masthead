import { coverOf, fetchMedia } from "./media.js";
import {
  errorOf,
  JPEG,
  MP4,
  PNG,
  type Reply,
  startPlatform,
} from "./testing.js";

const IMAGE = { types: ["image/png", "image/jpeg"], maxBytes: 1000 };

const image = (url: string, more = {}) => ({
  url,
  kind: "IMAGE" as const,
  mimeType: "image/png",
  bytes: PNG.length,
  alt: "A cat",
  aiGenerated: false,
  ...more,
});

/** Serves one file and tries to load it. */
async function load(reply: Reply, more = {}, limits = IMAGE) {
  await using server = await startPlatform(() => reply);
  return await fetchMedia(image(`${server.address}/m/1`, more), limits);
}

describe("fetchMedia", () => {
  it("gives the file, with its real type", async () => {
    const file = await load({ body: PNG });
    expect(file).toMatchObject({ name: "image.png", type: "image/png" });
    expect(Buffer.from(await file.arrayBuffer())).toEqual(PNG);
  });

  it.each([
    ["image/jpeg", JPEG],
    ["image/png", PNG],
    ["image/gif", Buffer.from("GIF89a........")],
    ["image/webp", Buffer.from("RIFF\n\0\0\0WEBPVP8 ")],
    ["video/mp4", MP4],
    ["video/quicktime", Buffer.from("\0\0\0\x14ftypqt  \0\0\0\0")],
  ])("knows %s by its first bytes", async (mimeType, body) => {
    const limits = { types: [mimeType], maxBytes: 1000 };
    const more = { mimeType, bytes: body.length };
    const file = await load({ body }, more, limits);
    expect(file.type).toBe(mimeType);
  });

  it.each<[string, Reply, object, RegExp]>([
    ["says it is too big", { body: PNG }, { bytes: 1001 }, /larger than/],
    [
      "is too big, and says so in its header",
      { body: Buffer.concat([PNG, Buffer.alloc(1000)]) },
      {},
      /larger than/,
    ],
    [
      "is too big, and doesn't say so",
      {
        body: Buffer.concat([PNG, Buffer.alloc(1000)]),
        headers: { "transfer-encoding": "chunked" },
      },
      {},
      /larger than/,
    ],
    [
      "is of another type than claimed",
      { body: JPEG },
      { bytes: JPEG.length },
      /isn't PNG/,
    ],
    [
      "is of no known type",
      { body: "<html></html>" },
      { bytes: 13 },
      /isn't PNG/,
    ],
    [
      "is of a type that the platform doesn't take",
      { body: MP4 },
      { mimeType: "video/mp4" },
      /doesn't take MP4/,
    ],
    [
      "isn't there",
      { status: 404 },
      {},
      /couldn't be loaded from Masthead\. Nothing/,
    ],
    [
      "is somewhere else",
      { status: 302, headers: { location: "/m/2" } },
      {},
      /couldn't be loaded from Masthead\. Nothing/,
    ],
    ["breaks off", "cut", {}, /couldn't be loaded.*failed/],
    [
      "was cut short without a word",
      {
        body: PNG.subarray(0, 12),
        headers: { "transfer-encoding": "chunked" },
      },
      {},
      /arrived incomplete/,
    ],
    ["is another one than approved", { body: PNG }, { bytes: 1 }, /incomplete/],
  ])("refuses a file that %s", async (_, reply, more, message) => {
    const error = await errorOf(load(reply, more));
    expect(error.name).toBe("PostRefused");
    expect(error.message).toMatch(message);
    expect(error.message).toMatch(/Nothing was posted\.$/);
  });

  it("refuses a file from a server that isn't there", async () => {
    const server = await startPlatform(() => ({}));
    await server[Symbol.asyncDispose]();
    for (const url of [server.address, "nonsense"]) {
      const error = await errorOf(fetchMedia(image(url), IMAGE));
      expect(error.name).toBe("PostRefused");
      expect(error.message).toMatch(/couldn't be loaded/);
      expect(error.message.match(/othing was posted/g)).toHaveLength(1);
    }
  });
});

describe("coverOf", () => {
  const cover = image("https://masthead.example/m/1");

  it("gives the one image, or nothing", () => {
    expect(coverOf([cover])).toBe(cover);
    expect(coverOf([])).toBeUndefined();
  });

  it.each([
    ["a video", [{ ...cover, kind: "VIDEO" as const }]],
    ["a second file", [cover, cover]],
  ])("refuses %s", (_, media) => {
    expect(() => coverOf(media)).toThrow(/one image.*Nothing was posted\.$/);
    expect(() => coverOf(media)).toThrow(
      expect.objectContaining({ name: "PostRefused" }),
    );
  });
});
