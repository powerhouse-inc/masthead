/** What a place takes of images and videos, and what the app itself takes. */
import type {
  IntegrationModule,
  MediaRule,
} from "../../../../integrations/types.js";
import { secondsOf, sizeOf, typeName } from "../../../../lib/compose.js";
import { joined } from "../../lib/time.js";

const MB = 1024 * 1024;

/** The files that a post can have, whatever its places take. */
export const FILES = {
  "image/jpeg": 8 * MB,
  "image/png": 8 * MB,
  "image/webp": 8 * MB,
  "image/gif": 8 * MB,
  "video/mp4": 100 * MB,
} as const satisfies Record<string, number>;

export const ACCEPT = Object.keys(FILES).join(",");

/** Why a post can't have this file, or null if it can. */
export function whyNotFile({ type, size, name }: File): string | null {
  const most = (FILES as Partial<Record<string, number>>)[type];
  if (most === undefined) {
    return `“${name}” is neither a JPEG, PNG, WebP or GIF image nor an MP4 video. Convert it, or choose another file.`;
  }
  if (size > most) {
    return `“${name}” is ${sizeOf(size, Math.ceil)}, and a post takes up to ${sizeOf(most, Math.floor)}. Make it smaller, or choose another file.`;
  }
  return null;
}

/** So many are explained one by one. */
const EXPLAINED = 3;

/** The same for several at once, each by its name. Null if all of them fit. */
export function whyNotFiles(files: readonly File[]): string | null {
  const unfit = files.filter((file) => whyNotFile(file) !== null);
  if (unfit.length === 0) return null;
  const rest = unfit.slice(EXPLAINED).map(({ name }) => `“${name}”`);
  return [
    ...unfit.slice(0, EXPLAINED).map(whyNotFile),
    ...(rest.length > 0 ? [`${joined(rest)} can’t be used, either.`] : []),
  ].join(" ");
}

function kindSays(rule: MediaRule, noun: string): string | null {
  if (rule.use === "none") return null;
  // What is over the app's own limit never gets here.
  const own = noun === "images" ? FILES["image/jpeg"] : FILES["video/mp4"];
  const size = sizeOf(Math.min(rule.maxBytes, own), Math.floor);
  const types = joined(
    rule.types.filter((type) => type in FILES).map(typeName),
  );
  const { aspectRatio, minSeconds, maxSeconds } = rule;
  const more = [
    ...(aspectRatio
      ? [
          `with a width of ${aspectRatio.min.toFixed(2)} to ${aspectRatio.max.toFixed(2)} times the height`,
        ]
      : []),
    ...(minSeconds !== undefined || maxSeconds !== undefined
      ? [`of ${secondsOf(rule)}`]
      : []),
  ];
  return [`${types} ${noun} up to ${size}`, ...more].join(", ");
}

/** What the place takes, in a sentence. */
export function takesSays({ name, content }: IntegrationModule): string {
  const { image, video } = content;
  const parts = [kindSays(image, "images"), kindSays(video, "videos")].filter(
    (part) => part !== null,
  );
  if (parts.length === 0) return `${name} takes no images or videos.`;
  return `${name} takes ${parts.join(", and ")}.`;
}

export const needsMedia = ({ content }: IntegrationModule): string | null =>
  content.image.use === "required"
    ? "image"
    : content.video.use === "required"
      ? "video"
      : null;

export const takesNone = ({ content }: IntegrationModule): boolean =>
  content.image.use === "none" && content.video.use === "none";
