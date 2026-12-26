export interface SwitchProps {
  isOn: boolean;
  onChange: (isOn: boolean) => void;
  /** What is on or off. Or give the id of the text that says it. */
  label?: string;
  labelledBy?: string;
  disabled?: boolean;
}

/** For what takes effect at once. In a form that is saved, use a checkbox. */
export function Switch({
  isOn,
  onChange,
  label,
  labelledBy,
  disabled,
}: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      className="mh-switch"
      aria-checked={isOn}
      aria-label={label}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={() => onChange(!isOn)}
    />
  );
}
