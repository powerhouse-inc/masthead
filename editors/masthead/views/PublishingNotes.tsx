/**
 * What may keep posts from going out: posts that are held, a missing public
 * address, trouble on the Switchboard. That publishing is switched off stands
 * above every screen: see `shell/Offline.tsx`. Admins get the reasons with what to
 * do, and everybody else whom to ask.
 */
import { can } from "../../../lib/roles.js";
import { hrefOf } from "../lib/place.js";
import { adminsOf } from "../lib/room.js";
import { quoted } from "../lib/standing.js";
import { curly } from "../lib/time.js";
import { useMinute, useReady, useRoom } from "../lib/use-newsroom.js";
import { useKnown, usePublishing } from "../lib/use-known.js";
import type { PostDoc } from "../lib/newsroom.js";

const NOTES = "mh-notes max-w-[80ch]";

export function PublishingNotes({
  onlyAddress = false,
}: {
  /** Where only the links matter, such as beside the website's address. */
  onlyAddress?: boolean;
}) {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const state = usePublishing();
  if (state === null) return null;
  const { isOff, troubles, publicAddressMissing, held } = state;
  const isAdmin = can(room.me.role, "manageMembers", false);
  const says = onlyAddress || isOff ? [] : troubles;
  if (!isAdmin) {
    if (says.length === 0) return null;
    return (
      <div className={NOTES} data-look="red" role="status">
        <p>
          <b className="font-semibold">Posts may not go out right now.</b>{" "}
          Something is wrong on the Switchboard. Ask {adminsOf(room)}.
        </p>
      </div>
    );
  }
  const rows = onlyAddress ? [] : held;
  if (says.length + rows.length === 0 && publicAddressMissing === null) {
    return null;
  }
  return (
    <div className={NOTES} data-look="red" role="status">
      {says.map((one) => (
        <p key={one}>{curly(one)}</p>
      ))}
      {rows.map(({ postId, reason, since }) => {
        const post = posts.find(({ id }) => id === postId);
        return (
          <p key={postId} className="wrap-anywhere">
            {post ? (
              <a className="mh-link" href={hrefOf("post", postId)}>
                {quoted(post)}
              </a>
            ) : (
              <b className="font-semibold">A post that this page can’t show</b>
            )}{" "}
            has been held back since {room.times.when(Date.parse(since), now)}.{" "}
            {curly(reason)}
          </p>
        );
      })}
      {publicAddressMissing !== null && <p>{curly(publicAddressMissing)}</p>}
    </div>
  );
}

/** At the post itself, for editors as well: why it isn't sent although it is due. */
export function HeldBack({ post }: { post: PostDoc }) {
  const { held } = useKnown(post);
  if (held === null) return null;
  return (
    <div className="mh-notes" data-look="red" role="status">
      <p>
        <b className="font-semibold">Masthead holds this post back.</b>{" "}
        {curly(held.reason)}
        {!held.passes && " Then give it another time."}
      </p>
    </div>
  );
}
