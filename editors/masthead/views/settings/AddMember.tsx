/** Somebody new, from the address that they send to the link they need. */
import { useState, type FormEvent } from "react";
import type { Role } from "../../../../lib/roles.js";
import { walletAddress } from "../../../../lib/typed.js";
import { useAct, useReady, useRoom, wordsOf } from "../../lib/use-newsroom.js";
import { Button, Field, SidePanel } from "../../ui/index.js";
import { CopyAddress } from "../integrations/CopyAddress.js";
import { asRole, ROLES } from "./people.js";

export function AddMember({ onClose }: { onClose: () => void }) {
  const { actions, driveAddress } = useReady();
  const { publication } = useRoom();
  const { act, isBusy } = useAct();
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("AUTHOR");
  const [errors, setErrors] = useState<{ address?: string; name?: string }>({});

  function save(event: FormEvent) {
    event.preventDefault();
    const id = walletAddress(address);
    const there = publication.members.find((member) => member.id === id);
    const found = {
      ...(id === null
        ? {
            address:
              "This isn’t a whole address. It starts with 0x, and 40 digits and letters from a to f follow.",
          }
        : there
          ? { address: `This is ${there.name}, who is a member already.` }
          : {}),
      ...(name.trim() === "" ? { name: "Enter their name." } : {}),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    void act(() => actions.addMember({ address, name: name.trim(), role }), {
      done: `${name.trim()} is ${asRole(role)} now, and can open the publication.`,
      refused: (refusal) => setErrors({ address: wordsOf(refusal) }),
    }).then(({ ok }) => ok && onClose());
  }

  return (
    <SidePanel title="Add a member" onClose={onClose}>
      <form className="grid gap-5" noValidate onSubmit={save}>
        <ol className="mh-steps">
          <li>
            <span>
              They sign in in Connect, with the button at the bottom left. The
              same button then shows their address, which starts with 0x. They
              copy it and send it to you.
            </span>
          </li>
          <li>
            <span>Enter it here, and add them.</span>
          </li>
          <li>
            <div className="grid gap-2">
              <span>
                Then send them the address of this publication. In Connect, they
                add it as a drive. It doesn’t open for them before they are a
                member.
              </span>
              {driveAddress !== null && (
                <CopyAddress
                  label="Address of the publication"
                  address={driveAddress}
                />
              )}
            </div>
          </li>
        </ol>
        <Field
          label="Their address"
          placeholder="0x"
          hint="It is no secret. It is how Masthead knows them when they sign in."
          value={address}
          error={errors.address}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) => {
            setAddress(event.target.value);
            setErrors({ ...errors, address: undefined });
          }}
        />
        <Field
          label="Their name"
          hint="Others see it on what they write and approve."
          value={name}
          error={errors.name}
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value);
            setErrors({ ...errors, name: undefined });
          }}
        />
        <fieldset className="grid gap-2.5">
          <legend className="mh-label">Role</legend>
          {ROLES.map((one) => (
            <label
              key={one.id}
              className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5"
            >
              <input
                type="radio"
                name="role"
                className="mh-check"
                checked={role === one.id}
                onChange={() => setRole(one.id)}
              />
              <span>
                <b className="font-semibold">{one.name}</b>
                <span className="block text-mh-sm text-mh-ink-soft">
                  {one.may}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <Button
            look="solid"
            type="submit"
            busy={isBusy}
            busyLabel="Adding them"
          >
            Add them
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </SidePanel>
  );
}
