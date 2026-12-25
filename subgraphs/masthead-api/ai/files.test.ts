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
    const film = (...brands: string[]) =>
      new Uint8Array(
        Buffer.from(
          `\0\0\0${String.fromCharCode(16 + 4 * (brands.length - 1))}ftyp${brands[0]}\0\0\0\0${brands.slice(1).join("")}mdat`,
          "latin1",
        ),
      );
    for (const brand of ["isom", "iso5", "mp41", "mp42", "avc1", "M4V "]) {
      expect(isMp4(film(brand))).toBe(true);
    }
    // A brand of a maker's own, for what says that it is MP4, too.
    expect(isMp4(film("XYZ1", "isom", "mp42"))).toBe(true);
    expect(isMp4(film("XYZ1", "XYZ2"))).toBe(false);
    for (const brand of ["qt  ", "heic", "heix", "mif1", "avif", "avis"]) {
      expect(isMp4(film(brand))).toBe(false);
      expect(isMp4(film(brand, "isom", "mp42"))).toBe(false);
    }
    // What follows the box isn't a brand.
    expect(isMp4(film("XYZ1").with(16, 0x69))).toBe(false);
    expect(isMp4(bytes("1a45dfa3"))).toBe(false);
    expect(isMp4(new Uint8Array())).toBe(false);
  });
});
