import { useId, type ReactNode } from "react";

export interface CheckboxProps {
  label: string;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
  hint?: ReactNode;
  disabled?: boolean;
}

/** A yes or no in a form that is saved. What takes effect at once is a switch. */
export function Checkbox({
  label,
  isOn,
  onChange,
  hint,
  disabled,
}: CheckboxProps) {
  const id = useId();
  return (
    <div className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5">
      <input
        id={id}
        type="checkbox"
        className="mh-check"
        checked={isOn}
        disabled={disabled}
        aria-describedby={hint ? `${id}hint` : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      {hint && (
        <p id={`${id}hint`} className="col-start-2 text-mh-sm text-mh-ink-soft">
          {hint}
        </p>
      )}
    </div>
  );
}
