import { imageFacts, isMp4 } from "./files.js";

const bytes = (hex: string, length = 64) => {
  const all = new Uint8Array(length);
  all.set(Buffer.from(hex.replaceAll(" ", ""), "hex"));
  return all;
};

describe("imageFacts", () => {
  it("knows an image by its first bytes, and its size", () => {
    expect(
      imageFacts(bytes("89504e470d0a1a0a 0000000d 49484452 00000500 000002d0")),
    ).toEqual({
      type: "image/png",
      extension: "png",
      width: 1280,
      height: 720,
    });
    expect(imageFacts(bytes("474946383961 0005 d002"))).toEqual({
      type: "image/gif",
      extension: "gif",
      width: 1280,
      height: 720,
    });
    // A segment to skip, then the frame with its height and width.
    expect(
      imageFacts(bytes("ffd8 ffe00004abcd ffc0 0011 08 02d0 0500 03")),
    ).toEqual({
      type: "image/jpeg",
      extension: "jpg",
      width: 1280,
      height: 720,
    });
  });

  it("knows the three kinds of WebP", () => {
    const webp = { type: "image/webp", extension: "webp" };
    const size = { width: 1280, height: 720 };
    const riff = "52494646 00000000 57454250";
    expect(
      imageFacts(bytes(`${riff} 56503820 00000000 000000 9d012a 0005 d002`)),
    ).toEqual({ ...webp, ...size });
    // 14 bits each, less one: 1279 | 719 << 14
    const lossless = Buffer.alloc(4);
    lossless.writeUInt32LE(1279 + 719 * 2 ** 14);
    expect(
      imageFacts(
        bytes(`${riff} 5650384c 00000000 2f ${lossless.toString("hex")}`),
      ),
    ).toEqual({ ...webp, ...size });
    expect(
      imageFacts(bytes(`${riff} 56503858 00000000 00000000 ff0400 cf0200`)),
    ).toEqual({ ...webp, ...size });
  });

  it("doesn't take anything else for an image", () => {
    for (const wrong of [
      new Uint8Array(),
      bytes("ffd8", 2),
      new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"),
      new TextEncoder().encode("<!doctype html><script>alert(1)</script>"),
      bytes("52494646 00000000 57415645"),
      bytes("89504e47"),
    ]) {
      expect(imageFacts(wrong)).toBeNull();
    }
  });

  it("gives no size if the file doesn't say one", () => {
    expect(imageFacts(bytes("ffd8 ffd9"))).toMatchObject({
      type: "image/jpeg",
      width: null,
      height: null,
    });
  });
});

describe("isMp4", () => {
  it("goes by the first bytes", () => {
    expect(isMp4(bytes("00000020 66747970 69736f6d"))).toBe(true);
    expect(isMp4(bytes("1a45dfa3"))).toBe(false);
    expect(isMp4(new Uint8Array())).toBe(false);
  });
});
