/** Before somebody gets another role or goes: what it does to the posts. */
import { useMemo } from "react";
import type { Role } from "../../../../lib/roles.js";
import { after, changes } from "../../lib/after.js";
import { verdictsChanged } from "../../lib/consequences.js";
import { roleIn, roleStays } from "../../lib/setting-back.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import { Button, Dialog } from "../../ui/index.js";
import { Affected, postCount } from "../Affected.js";
import { useSettingBack } from "../use-setting-back.js";
import { asRole, openPostsOf, roleOf } from "./people.js";

export type MemberChange = { role: Role } | "remove";

export function MemberDialog({
  member: { id, name, role: old },
  change,
  onClose,
}: {
  member: { id: string; name: string; role: Role };
  change: MemberChange;
  onClose: () => void;
}) {
  const ready = useReady();
  const room = useRoom();
  const undoing = useSettingBack();
  const { act, isBusy } = useAct();
  const { actions, posts } = ready;
  const isRemoval = change === "remove";
  const role = isRemoval ? null : change.role;
  const { lines, why } = useMemo(() => {
    const end = after(
      ready,
      role === null
        ? changes.removeMember({ id })
        : changes.setMemberRole({ id, role }),
    );
    return end.ok
      ? { why: null, lines: verdictsChanged(ready.posts, room, end.room) }
      : { why: end.why, lines: [] };
  }, [ready, room, id, role]);
  const isMe = id === room.me.id;
  const theirs = openPostsOf(posts, id).length;

  const does =
    role === null
      ? `${name} can’t open this publication any more. What they wrote stays, with their name on it, and so does what their Connect has loaded already.`
      : `${isMe ? "You become" : `${name} becomes`} ${asRole(role)}. ${roleOf(role).may}`;
  const leave = () =>
    act(
      () =>
        role === null
          ? actions.removeMember(id)
          : actions.setMemberRole(id, role),
      {
        done:
          role === null
            ? `${name} is removed.`
            : `${name} is ${asRole(role)} now.`,
        // Whoever stops being an admin can't take that back.
        undo:
          role === null || isMe
            ? undefined
            : undoing({
                isMine: ({ members }) => roleIn(members, id) === role,
                stays: roleStays(name),
                step: () => changes.setMemberRole({ id, role: old }),
                back: () => actions.setMemberRole(id, old),
              }),
      },
    );
  return (
    <Dialog
      title={role === null ? `Remove ${name}?` : `Change the role of ${name}?`}
      onClose={onClose}
    >
      <div className="grid gap-4">
        <p>{does}</p>
        {isMe && (
          <p className="mh-notes" data-look="red">
            You can’t change this back yourself. Another admin can.
          </p>
        )}
        {isRemoval && theirs > 0 && (
          <p>
            {postCount(theirs)} of theirs {theirs === 1 ? "isn’t" : "aren’t"}{" "}
            out yet. Editors can go on with {theirs === 1 ? "it" : "them"}.
          </p>
        )}
        {lines.length > 0 && (
          <div className="grid gap-2">
            <p className="font-semibold">
              It changes who approves {postCount(lines.length)}:
            </p>
            <Affected lines={lines} />
          </div>
        )}
        <div className="flex flex-wrap items-start gap-2">
          <Button
            look="solid"
            busy={isBusy}
            why={why}
            onClick={() => void leave().then(onClose)}
          >
            {role === null
              ? "Remove them"
              : `Make ${isMe ? "me" : "them"} ${asRole(role)}`}
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Dialog>
  );
}
