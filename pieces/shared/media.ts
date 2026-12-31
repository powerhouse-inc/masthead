/** Loads a post's images and videos for platforms that want the file itself. */
import type { PublishInput } from "../../integrations/types.js";
import { PostRefused } from "./errors.js";
import { httpsUrl, send, TooLarge } from "./http.js";

export type MediaItem = PublishInput["media"][number];

export interface MediaLimits {
  /** MIME types. */
  types: readonly string[];
  maxBytes: number;
}

const MEGABYTE = 1024 * 1024;

/** The brands of an MP4 container that isn't an MP4 video. */
const OTHER_BRANDS = /^(?:avi[fs]|he[iv]|mif1|msf1|M4[AB] |3g|crx )/;

/** The type of a file by its first bytes, whatever it claims to be. */
async function typeOf(content: Blob): Promise<string | undefined> {
  const bytes = await content.slice(0, 12).arrayBuffer();
  const start = Buffer.from(bytes).toString("latin1");
  if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (/^GIF8[79]a/.test(start)) return "image/gif";
  if (/^RIFF[^]{4}WEBP/.test(start)) return "image/webp";
  if (start.slice(4, 8) !== "ftyp") return undefined;
  const brand = start.slice(8);
  if (brand === "qt  ") return "video/quicktime";
  return OTHER_BRANDS.test(brand) ? undefined : "video/mp4";
}

const EXTENSIONS: Partial<Record<string, string>> = {
  "image/jpeg": "jpg",
  "video/quicktime": "mov",
};

const subtype = (type: string) => type.slice(type.indexOf("/") + 1);

/**
 * The one image of a platform that takes a cover and nothing else. Refuses
 * anything more, because leaving it out would change what people approved.
 */
export function coverOf(media: PublishInput["media"]): MediaItem | undefined {
  if (media.length > 1 || media.some(({ kind }) => kind !== "IMAGE")) {
    throw new PostRefused(
      "This platform takes one image as the cover, and no video. Remove the other files. Nothing was posted.",
    );
  }
  return media[0];
}

/**
 * Loads one file from Masthead's address. It refuses the post if the file is
 * too big, isn't of the size and type it claims, is of a type the platform
 * doesn't take, or can't be loaded. So call it for all files before the first request to the platform:
 *
 *     const files = await Promise.all(
 *       input.media.map((item) => fetchMedia(item, LIMITS)),
 *     );
 */
export async function fetchMedia(
  item: MediaItem,
  { types, maxBytes }: MediaLimits,
): Promise<File> {
  const noun = item.kind === "IMAGE" ? "image" : "video";
  const refuse = (why: string) =>
    new PostRefused(
      /nothing was posted/i.test(why) ? why : `${why} Nothing was posted.`,
    );
  const tooBig = () => {
    const most = Math.floor((maxBytes * 10) / MEGABYTE) / 10;
    return refuse(
      `The ${noun} is larger than ${most} MB, the most this platform takes. Choose a smaller one.`,
    );
  };
  const claimed = subtype(item.mimeType).toUpperCase();

  if (!types.includes(item.mimeType)) {
    throw refuse(`This platform doesn't take ${claimed}. Choose another file.`);
  }
  if (item.bytes > maxBytes) throw tooBig();

  const { status, content } = await (async () =>
    send(new URL(item.url), {
      method: "GET",
      timeoutMs: 60_000,
      maxBytes,
    }))().catch((error: unknown) => {
    if (error instanceof TooLarge) throw tooBig();
    throw refuse(
      `The ${noun} couldn't be loaded from Masthead. ${(error as Error).message}`,
    );
  });
  if (status !== 200) {
    console.error(`[masthead] The ${noun} came with status ${status}.`);
    throw refuse(`The ${noun} couldn't be loaded from Masthead.`);
  }
  // Not every server says when it broke off.
  if (content.size !== item.bytes) {
    throw refuse(
      `The ${noun} arrived incomplete, or isn't the one that was chosen. Try again, or upload it again.`,
    );
  }
  const type = await typeOf(content);
  if (type !== item.mimeType) {
    throw refuse(
      `The ${noun} isn't ${claimed}, as it claims. Upload it again.`,
    );
  }
  const extension = EXTENSIONS[type] ?? subtype(type);
  return new File([content], `${noun}.${extension}`, { type });
}

/**
 * The cover of an email, whose readers load it from Masthead's address. An
 * email can't be mended, so it refuses a cover they couldn't see.
 */
export async function coverForEmail(
  media: PublishInput["media"],
  limits: MediaLimits,
): Promise<MediaItem | undefined> {
  const cover = coverOf(media);
  if (!cover) return undefined;
  if (httpsUrl(cover.url) === null) {
    throw new PostRefused(
      "Readers couldn't load the cover: it needs a public https address. Nothing was posted. Ask whoever looks after your workspace to set one up, or remove the image.",
    );
  }
  await fetchMedia(cover, limits);
  return cover;
}
