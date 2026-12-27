/** How many have to approve a post, and what that means for these people. */
import { useMemo, useState, type FormEvent } from "react";
import { after, changes } from "../../lib/after.js";
import { verdictsChanged } from "../../lib/consequences.js";
import { RULES_STAY, rulesBack } from "../../lib/setting-back.js";
import { teamSays } from "../../lib/team.js";
import { useEdits } from "../../lib/use-edits.js";
import { useAct, useReady, useRoom, wordsOf } from "../../lib/use-newsroom.js";
import { Checkbox, Field } from "../../ui/index.js";
import { Affected, postCount } from "../Affected.js";
import { useSettingBack } from "../use-setting-back.js";
import { Part, Save } from "./Part.js";
import { useMayChange } from "./use-may.js";

export function RulesPart() {
  const ready = useReady();
  const room = useRoom();
  const undoing = useSettingBack();
  const mayChange = useMayChange();
  const { act, isBusy } = useAct();
  const [error, setError] = useState<string | null>(null);
  const { requiredApprovals, allowSelfApproval } = room.publication;
  const { value, isChanged, theirs, set, reset } = useEdits("rules", {
    requiredApprovals,
    allowSelfApproval,
  });
  const { requiredApprovals: needed, allowSelfApproval: ownWords } = value;
  const next = useMemo(() => {
    const rules = { requiredApprovals: needed, allowSelfApproval: ownWords };
    const end = after(ready, changes.setReviewRules(rules));
    return end.ok ? end.room : room;
  }, [ready, room, needed, ownWords]);
  const lines = useMemo(
    () => verdictsChanged(ready.posts, room, next),
    [ready, room, next],
  );

  function save(event: FormEvent) {
    event.preventDefault();
    if (!isChanged) return;
    const back = rulesBack({ requiredApprovals, allowSelfApproval }, value);
    void act(() => ready.actions.setReviewRules(value), {
      done: "The review rules are saved.",
      undo: undoing({
        isMine: (now) => back(now) !== null,
        stays: RULES_STAY,
        step: (now) => changes.setReviewRules(back(now)!),
        back: (now) => ready.actions.setReviewRules(back(now)!),
      }),
      refused: (refusal) => setError(wordsOf(refusal)),
    }).then(({ ok }) => ok && reset());
  }
  return (
    <Part
      id="rules"
      title="Review rules"
      about="Nothing goes out unless it is approved. If anybody changes a word, the post needs a new approval."
    >
      <form className="grid max-w-160 gap-4" noValidate onSubmit={save}>
        <fieldset className="contents" disabled={!mayChange || isBusy}>
          <div className="max-w-60">
            <Field
              as="select"
              label="Approvals that a post needs"
              value={needed}
              hint={
                theirs.requiredApprovals === undefined
                  ? undefined
                  : `Somebody has set it to ${theirs.requiredApprovals} meanwhile. Saving replaces that.`
              }
              onChange={(event) => {
                set({ requiredApprovals: Number(event.target.value) });
                setError(null);
              }}
            >
              {[1, 2, 3, 4, 5].map((count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </Field>
          </div>
          <Checkbox
            label="Editors and admins may approve their own words"
            hint="If this is off, somebody else has to approve each post."
            isOn={ownWords}
            disabled={!mayChange || isBusy}
            onChange={(isOn) => {
              set({ allowSelfApproval: isOn });
              setError(null);
            }}
          />
        </fieldset>
        <div className="mh-notes" aria-live="polite">
          <h3 className="font-semibold">
            {isChanged ? "For this team, it would mean" : "For this team"}
          </h3>
          <ul className="grid gap-1">
            {teamSays(next).map(({ text, isStuck }) => (
              <li
                key={text}
                className={isStuck ? "font-semibold text-mh-red" : ""}
              >
                {text}
              </li>
            ))}
          </ul>
        </div>
        {lines.length > 0 && (
          <div className="grid gap-2">
            <p className="font-semibold">
              It changes something for {postCount(lines.length)}:
            </p>
            <Affected lines={lines} />
          </div>
        )}
        <p role="alert" className="font-semibold text-mh-red empty:-mt-4">
          {error}
        </p>
        {mayChange && (
          <Save
            isChanged={isChanged}
            isBusy={isBusy}
            onReset={() => {
              reset();
              setError(null);
            }}
          >
            Save the rules
          </Save>
        )}
      </form>
    </Part>
  );
}
