/** The record of a post: https://atproto.com/specs/record-key */
import { createHash } from "node:crypto";
import { hashtagsIn } from "../../../integrations/bluesky/tags.js";
import { linksIn } from "../../../lib/text.js";

/** The letters of a TID, in the order in which they sort. */
const LETTERS = "234567abcdefghijklmnopqrstuvwxyz";
/** In microseconds, as a TID has it. */
const FIRST = BigInt(Date.UTC(2023, 0, 1)) * 1000n;
const SPAN = BigInt(Date.UTC(2026, 0, 1)) * 1000n - FIRST;

/**
 * The record key of a delivery, so that a second request can't make a second
 * post. A post's key must be a TID, a time and a number. Both come from the
 * delivery id here, with a time in the past: Bluesky orders posts by
 * `createdAt`, not by their keys.
 * https://atproto.com/specs/tid
 */
export function recordKey(deliveryId: string): string {
  const hash = createHash("sha256").update(deliveryId).digest();
  const time = FIRST + (hash.readBigUInt64BE(0) % SPAN);
  const tid = (time << 10n) | BigInt(hash.readUInt16BE(8) % 1024);
  return Array.from(
    { length: 13 },
    (_, at) => LETTERS[Number((tid >> BigInt(60 - at * 5)) & 31n)],
  ).join("");
}

const byte = (text: string, at: number) => Buffer.byteLength(text.slice(0, at));

const facet = (
  text: string,
  from: number,
  to: number,
  feature: Partial<Record<string, string>>,
) => ({
  index: { byteStart: byte(text, from), byteEnd: byte(text, to) },
  features: [feature],
});

/**
 * What makes links and hashtags clickable. Their places are counted in bytes.
 * A mention gets none, so that nobody is notified by a post.
 * https://bsky.network/docs/advanced-guides/post-richtext
 */
export function facetsOf(text: string) {
  const addresses = linksIn(text);
  const links = addresses.map(([from, to]) =>
    facet(text, from, to, {
      $type: "app.bsky.richtext.facet#link",
      uri: text.slice(from, to),
    }),
  );
  const tags = hashtagsIn(text).map(({ from, to, tag }) =>
    facet(text, from, to, { $type: "app.bsky.richtext.facet#tag", tag }),
  );
  return [...links, ...tags].sort(
    (one, other) => one.index.byteStart - other.index.byteStart,
  );
}
