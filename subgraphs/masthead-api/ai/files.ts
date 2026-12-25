/**
 * What a file is, by its first bytes. What a service or a browser says of it
 * isn't trusted: a page with a script in it could call itself an image.
 */
import { badInput } from "./problems.js";

const MB = 1024 * 1024;
/** As for uploads. */
export const MAX_IMAGE_BYTES = 8 * MB;

export interface ImageFacts {
  type: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  extension: string;
  /** Null if the file doesn't say, or says it in an unusual way. */
  width: number | null;
  height: number | null;
}

type Size = Pick<ImageFacts, "width" | "height">;
const NO_SIZE: Size = { width: null, height: null };

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const textAt = (bytes: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...bytes.subarray(start, end));

/** Frames that hold a size: C0 to CF, without three that mean another thing. */
const isFrame = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

function jpegSize(bytes: Uint8Array): Size {
  const view = viewOf(bytes);
  let at = 2;
  while (at + 9 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (isFrame(marker)) {
      return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    }
    // The picture itself, or the end.
    if (marker === 0xda || marker === 0xd9) break;
    at += 2 + view.getUint16(at + 2);
  }
  return NO_SIZE;
}

function webpSize(bytes: Uint8Array): Size {
  if (bytes.length < 30) return NO_SIZE;
  const view = viewOf(bytes);
  switch (textAt(bytes, 12, 16)) {
    case "VP8 ":
      return {
        width: view.getUint16(26, true) % 2 ** 14,
        height: view.getUint16(28, true) % 2 ** 14,
      };
    case "VP8L": {
      const both = view.getUint32(21, true);
      return {
        width: (both % 2 ** 14) + 1,
        height: (Math.floor(both / 2 ** 14) % 2 ** 14) + 1,
      };
    }
    case "VP8X":
      return {
        width: view.getUint16(24, true) + bytes[26] * 2 ** 16 + 1,
        height: view.getUint16(27, true) + bytes[29] * 2 ** 16 + 1,
      };
    default:
      return NO_SIZE;
  }
}

/** Null if it isn't a JPEG, PNG, WebP or GIF. */
export function imageFacts(bytes: Uint8Array): ImageFacts | null {
  const view = viewOf(bytes);
  if (textAt(bytes, 0, 8) === "\x89PNG\r\n\x1a\n" && bytes.length >= 24) {
    return {
      type: "image/png",
      extension: "png",
      width: view.getUint32(16),
      height: view.getUint32(20),
    };
  }
  if (bytes.length > 3 && textAt(bytes, 0, 3) === "\xff\xd8\xff") {
    return { type: "image/jpeg", extension: "jpg", ...jpegSize(bytes) };
  }
  if (/^GIF8[79]a$/.test(textAt(bytes, 0, 6)) && bytes.length >= 10) {
    return {
      type: "image/gif",
      extension: "gif",
      width: view.getUint16(6, true),
      height: view.getUint16(8, true),
    };
  }
  if (textAt(bytes, 0, 4) === "RIFF" && textAt(bytes, 8, 12) === "WEBP") {
    return { type: "image/webp", extension: "webp", ...webpSize(bytes) };
  }
  return null;
}

const MP4_BRAND =
  /^(?:isom|iso[2-9a-c]|mp4[12]|avc1|M4V |M4VH|M4VP|dash|MSNV)$/;
/** QuickTime, HEIC, AVIF and others that start the same way. */
const OTHER_BRAND = /^(?:qt {2}|hei[cxms]|hev[cxms]|mif[12]|msf1|avi[fso])$/;

/** By the brands in its first box: its own, and those it is compatible with. */
export function isMp4(bytes: Uint8Array): boolean {
  if (textAt(bytes, 4, 8) !== "ftyp") return false;
  const own = textAt(bytes, 8, 12);
  if (OTHER_BRAND.test(own)) return false;
  const end = Math.min(viewOf(bytes).getUint32(0), bytes.length, 256);
  const brands = [own];
  for (let at = 16; at + 4 <= end; at += 4) {
    brands.push(textAt(bytes, at, at + 4));
  }
  return brands.some((brand) => MP4_BRAND.test(brand));
}

/** An image to send along, as a `data:` address with its real type. */
export async function imageAddress(file: Blob): Promise<string> {
  if (file.size > MAX_IMAGE_BYTES) {
    throw badInput("The image is larger than 8 MB. Choose a smaller one.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const facts = imageFacts(bytes);
  if (!facts) {
    throw badInput(
      "This isn't a JPEG, PNG, WebP or GIF. Choose another image.",
    );
  }
  return `data:${facts.type};base64,${Buffer.from(bytes).toString("base64")}`;
}
