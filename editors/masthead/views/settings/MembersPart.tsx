/** Who works here, in which role, and how somebody new gets in. */
import { useMemo, useState, type FormEvent } from "react";
import type { Role } from "../../../../lib/roles.js";
import { after, changes } from "../../lib/after.js";
import { verdictsChanged } from "../../lib/consequences.js";
import type { PublicationState } from "../../lib/newsroom.js";
import { roleIn, roleStays, settingBack } from "../../lib/setting-back.js";
import {
  useAct,
  useLatest,
  useReady,
  useRoom,
  wordsOf,
} from "../../lib/use-newsroom.js";
import { Avatar, Button, Field } from "../../ui/index.js";
import { useSettingBack } from "../use-setting-back.js";
import { AddMember } from "./AddMember.js";
import { MemberDialog, type MemberChange } from "./MemberDialog.js";
import { Part } from "./Part.js";
import { asRole, roleOf, ROLES, shortWallet } from "./people.js";
import { useMayChange } from "./use-may.js";
import { WhoElse } from "./WhoElse.js";

type Member = PublicationState["members"][number];

export function MembersPart() {
  const { publication } = useRoom();
  const mayChange = useMayChange();
  const [isAdding, setAdding] = useState(false);
  return (
    <Part
      id="members"
      title="Members"
      about="Who can open this publication, and what each may do. You add people here, not by sharing the drive in Connect."
    >
      {mayChange && <WhoElse />}
      <ul className="border-b-[1.5px] border-mh-rule">
        {publication.members.map((member) => (
          <MemberRow key={member.id} member={member} mayChange={mayChange} />
        ))}
      </ul>
      {mayChange && (
        <div>
          <Button icon="plus" onClick={() => setAdding(true)}>
            Add a member
          </Button>
        </div>
      )}
      {isAdding && <AddMember onClose={() => setAdding(false)} />}
    </Part>
  );
}

function MemberRow({
  member: { id, name, role },
  mayChange,
}: {
  member: Member;
  mayChange: boolean;
}) {
  const ready = useReady();
  const room = useRoom();
  const undoing = useSettingBack();
  const { act, isBusy } = useAct();
  const [asks, setAsks] = useState<MemberChange | null>(null);
  const [isRenaming, setRenaming] = useState(false);
  const isMe = id === room.me.id;
  // The only admin can't become anything else, and nobody can take them out.
  const fixed = useMemo(() => {
    const end = after(ready, changes.setMemberRole({ id, role: "AUTHOR" }));
    return end.ok ? null : end.why;
  }, [ready, id]);

  function setRole(next: Role) {
    const end = after(ready, changes.setMemberRole({ id, role: next }));
    const isQuiet =
      end.ok && verdictsChanged(ready.posts, room, end.room).length === 0;
    if (isMe || !isQuiet) return setAsks({ role: next });
    void act(() => ready.actions.setMemberRole(id, next), {
      done: `${name} is ${asRole(next)} now.`,
      undo: undoing({
        isMine: ({ members }) => roleIn(members, id) === next,
        stays: roleStays(name),
        step: () => changes.setMemberRole({ id, role }),
        back: () => ready.actions.setMemberRole(id, role),
      }),
    });
  }

  return (
    <li className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t-[1.5px] border-mh-rule py-3 mh-phone:grid-cols-[28px_minmax(0,1fr)]!">
      <Avatar name={name} />
      {isRenaming ? (
        <Rename id={id} name={name} onEnd={() => setRenaming(false)} />
      ) : (
        <div>
          <h3 className="font-semibold wrap-anywhere">
            {name}
            {isMe && <span className="font-normal"> (you)</span>}
          </h3>
          <p className="text-mh-sm text-mh-ink-soft" title={id}>
            {shortWallet(id)}. {roleOf(role).may}
          </p>
        </div>
      )}
      {mayChange && !isRenaming && (
        <div className="flex flex-wrap items-center gap-1 mh-phone:col-start-2!">
          <div className="w-32">
            <Field
              as="select"
              label={`Role of ${name}`}
              hideLabel
              value={role}
              disabled={fixed !== null || isBusy}
              onChange={(event) => setRole(event.target.value as Role)}
            >
              {ROLES.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
            </Field>
          </div>
          <Button look="quiet" onClick={() => setRenaming(true)}>
            Rename<span className="sr-only"> {name}</span>
          </Button>
          {!isMe && (
            <Button look="quiet" onClick={() => setAsks("remove")}>
              Remove<span className="sr-only"> {name}</span>
            </Button>
          )}
        </div>
      )}
      {mayChange && isMe && (
        <p className="col-start-2 col-end-[-1] text-mh-sm text-mh-ink-soft">
          {fixed ?? "Only another admin can remove you."}
        </p>
      )}
      {asks !== null && (
        <MemberDialog
          member={{ id, name, role }}
          change={asks}
          onClose={() => setAsks(null)}
        />
      )}
    </li>
  );
}

function Rename({
  id,
  name,
  onEnd,
}: {
  id: string;
  name: string;
  onEnd: () => void;
}) {
  const { actions } = useReady();
  const latest = useLatest();
  const { act, isBusy } = useAct();
  const [typed, setTyped] = useState(name);
  const [error, setError] = useState<string | null>(null);
  function save(event: FormEvent) {
    event.preventDefault();
    if (typed.trim() === name) return onEnd();
    const next = typed.trim();
    void act(() => actions.renameMember(id, typed), {
      done: `Everybody sees the name ${next} now.`,
      undo: settingBack({
        latest,
        isMine: ({ members }) =>
          members.find((one) => one.id === id)?.name === next,
        stays: "Somebody has changed this name since, so it stays as it is.",
        back: () => actions.renameMember(id, name),
      }),
      refused: (refusal) => setError(wordsOf(refusal)),
    }).then(({ ok }) => ok && onEnd());
  }
  return (
    <form
      className="col-end-[-1] flex flex-wrap items-end gap-2"
      noValidate
      onSubmit={save}
    >
      <Field
        label={`Name of ${name}`}
        value={typed}
        error={error}
        autoFocus
        autoComplete="off"
        onChange={(event) => {
          setTyped(event.target.value);
          setError(null);
        }}
      />
      <Button look="solid" type="submit" busy={isBusy}>
        Save
      </Button>
      <Button onClick={onEnd}>Cancel</Button>
    </form>
  );
}
