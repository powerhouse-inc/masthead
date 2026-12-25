/** The record of a post: https://atproto.com/specs/record-key */
import { createHash } from "node:crypto";
import { MAX_TAGS, TAG_LENGTH } from "../../../integrations/bluesky/limits.js";
import { addressesIn, countGraphemes } from "../../../lib/text.js";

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

/**
 * `#word` after a space or at the start. Digits alone are no hashtag, and `#️⃣`
 * is an emoji.
 */
const HASHTAG = /(?<=^|\s)[#＃](?![\uFE0F\u20E3])([^\s\p{Cf}]+)/gu;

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

const hasHost = (address: string) =>
  /^https?:\/\/[^/?#]/i.test(address) && URL.canParse(address);

/**
 * What makes links and hashtags clickable. Their places are counted in bytes.
 * A mention gets none, so that nobody is notified by a post.
 * https://bsky.network/docs/advanced-guides/post-richtext
 */
export function facetsOf(text: string) {
  const addresses = addressesIn(text).filter(([from, to]) =>
    hasHost(text.slice(from, to)),
  );
  const links = addresses.map(([from, to]) =>
    facet(text, from, to, {
      $type: "app.bsky.richtext.facet#link",
      uri: text.slice(from, to),
    }),
  );
  const tags = [...text.matchAll(HASHTAG)].flatMap(
    ({ index, 0: all, 1: word }) => {
      const tag = word.replace(/\p{P}+$/u, "");
      if (/^\d*$/.test(tag) || countGraphemes(tag) > TAG_LENGTH) return [];
      const to = index + all.length - word.length + tag.length;
      // Two marks on one place would contradict each other.
      if (addresses.some(([start, end]) => start < to && index < end)) {
        return [];
      }
      return [
        facet(text, index, to, { $type: "app.bsky.richtext.facet#tag", tag }),
      ];
    },
  );
  return [...links, ...tags].sort(
    (one, other) => one.index.byteStart - other.index.byteStart,
  );
}

/** Tags beside the text. Those that are in it already are left out. */
export function extraTags(tags: string[], text: string): string[] {
  const written = new Set(
    facetsOf(text).map(({ features: [{ tag }] }) => tag?.toLowerCase()),
  );
  return tags
    .map((tag) => tag.trim().replace(/^[#＃]+/, ""))
    .filter(
      (tag) =>
        tag !== "" &&
        countGraphemes(tag) <= TAG_LENGTH &&
        !written.has(tag.toLowerCase()),
    )
    .slice(0, MAX_TAGS);
}
