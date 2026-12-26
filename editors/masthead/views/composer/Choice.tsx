/** One of several, with what it means, or why it can’t be chosen. */
import type { ReactNode } from "react";

export const Group = ({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) => (
  <fieldset className="min-w-0">
    <legend className="mh-label">{name}</legend>
    <div className="grid gap-1">{children}</div>
  </fieldset>
);

export function Choice({
  name,
  isOn,
  onPick,
  hint,
  why = null,
  children,
}: {
  name: string;
  isOn: boolean;
  onPick: () => void;
  hint?: string | null;
  /** Why it can't be chosen now. */
  why?: string | null;
  children: ReactNode;
}) {
  return (
    <label className="mh-choice" data-off={why !== null || undefined}>
      <input
        type="radio"
        name={name}
        checked={isOn}
        disabled={why !== null}
        onChange={onPick}
      />
      <span className="min-w-0">
        <span className="block">{children}</span>
        {(why ?? hint) && (
          <small className="block text-mh-xs wrap-anywhere text-mh-ink-soft">
            {why ?? hint}
          </small>
        )}
      </span>
    </label>
  );
}
