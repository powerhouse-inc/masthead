/** Where a post may be out already, for whoever approves or writes it. */
import { maybeOutKey, maybeOutOf, maybeOutSays } from "../lib/may-be-out.js";
import type { MayBeOut as Maybe, PostDoc } from "../lib/newsroom.js";
import { shortAddress } from "../lib/page-address.js";
import { useMinute, useRoom } from "../lib/use-newsroom.js";

export function MaybeOutLine({ one, post }: { one: Maybe; post: PostDoc }) {
  const room = useRoom();
  const now = useMinute();
  return (
    <p className="border-l-4 border-mh-red pl-3 text-mh-sm wrap-anywhere">
      {maybeOutSays(one, post, room, now)}{" "}
      {one.url && (
        <a className="mh-link" href={one.url} target="_blank" rel="noreferrer">
          {shortAddress(one.url)}
        </a>
      )}
    </p>
  );
}

/** All of them, each with a name for `useSeen`: nobody approves before that. */
export function MaybeOutList({ post, only }: { post: PostDoc; only?: string }) {
  const all = maybeOutOf(post, only);
  if (all.length === 0) return null;
  return (
    <ul className="grid gap-2" aria-label="Where it may be out already">
      {all.map((one) => (
        <li key={one.channelId} data-see={`out ${maybeOutKey(one)}`}>
          <MaybeOutLine one={one} post={post} />
        </li>
      ))}
    </ul>
  );
}
