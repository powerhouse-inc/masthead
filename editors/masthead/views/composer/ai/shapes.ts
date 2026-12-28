/** The shapes of images and videos, in words, and what they can start from. */
import type { PostState } from "../../../lib/newsroom.js";

const NAMES: Record<string, string> = {
  "1:1": "Square",
  "16:9": "Wide",
  "9:16": "Tall, for a phone",
};

/** Such as “Wide, 16:9”. */
export function shapeName(shape: string): string {
  const [across, down] = shape.split(":").map(Number);
  const name =
    NAMES[shape] ??
    (across > down ? "Landscape" : across < down ? "Portrait" : "Square");
  return `${name}, ${shape}`;
}

/** The kinds of images that the AI takes. */
const TAKEN = new Set(["image/png", "image/jpeg", "image/webp"]);
const MOST_BYTES = 8 * 1024 * 1024;

export const startsIn = ({ media }: PostState) =>
  media.filter(
    ({ kind, mimeType, bytes }) =>
      kind === "IMAGE" && TAKEN.has(mimeType) && bytes <= MOST_BYTES,
  );
