/** Files in memory: a pretended upload, and what is known of a file. */
import { fail } from "./memory-actions.js";
import type { Memory } from "./memory-newsroom.js";
import type { UploadOptions } from "./newsroom.js";

const PARTS = 10;

/** What has gone up already: the post may refuse it, and then only that is new. */
const up = new WeakSet<File>();
/** It is in a post now, so the next time it goes up again. */
export const isUsed = (file: File) => void up.delete(file);

/** Takes ten times as long as another answer, and can be stopped. */
export async function upload(
  memory: Memory,
  file: File,
  { onProgress, signal }: UploadOptions = {},
) {
  if (up.has(file)) return onProgress?.(1);
  for (let part = 0; part <= PARTS; part++) {
    if (signal?.aborted) throw fail("CANCELLED");
    onProgress?.(part / PARTS);
    if (part < PARTS) await memory.wait();
  }
  up.add(file);
}

/** Its kind and size, and the width and height of an image. */
export async function factsOf(file: File) {
  const kind = file.type.startsWith("video/") ? "VIDEO" : "IMAGE";
  const facts = { kind, mimeType: file.type, bytes: file.size } as const;
  if (kind === "VIDEO") return facts;
  const { width, height } = await createImageBitmap(file);
  return { ...facts, width, height };
}
