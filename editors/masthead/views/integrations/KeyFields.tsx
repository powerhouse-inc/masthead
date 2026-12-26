/** One field for each input of a piece. A secret one can be shown while typed. */
import { useState } from "react";
import type { ConnectField, ConnectForm } from "../../lib/newsroom.js";
import { Checkbox, Field } from "../../ui/index.js";
import { CopyAddress } from "./CopyAddress.js";
import { Prose } from "./Prose.js";
import { valueOf, type Typed } from "./typed.js";

interface KeyFieldsProps {
  form: ConnectForm;
  serviceName: string;
  typed: Typed;
  errors: Typed;
  onChange: (name: string, value: string) => void;
}

export const KeyFields = ({
  form: { fields, signIn, callbackAddress },
  serviceName,
  typed,
  errors,
  onChange,
}: KeyFieldsProps) => (
  <>
    {signIn && callbackAddress !== null && (
      <CopyAddress
        label="Callback address"
        hint={`Register it at ${serviceName}, letter by letter. ${serviceName} sends you back there after you have signed in.`}
        address={callbackAddress}
      />
    )}
    {fields.map((field) => (
      <OneField
        key={field.name}
        field={field}
        value={valueOf(typed, field)}
        error={errors[field.name]}
        onChange={(value) => onChange(field.name, value)}
      />
    ))}
  </>
);

/** Password managers and the browser's own memory are asked to stay out. */
const FORGET = {
  autoComplete: "off",
  autoCapitalize: "none",
  autoCorrect: "off",
  spellCheck: false,
  "data-1p-ignore": true,
  "data-lpignore": "true",
  "data-bwignore": true,
} as const;

interface OneFieldProps {
  field: ConnectField;
  value: string;
  error?: string;
  onChange: (value: string) => void;
}

function OneField({ field, value, error, onChange }: OneFieldProps) {
  const { label, description, required, secret, type, options } = field;
  const [isShown, setShown] = useState(false);
  const hint = description === null ? undefined : <Prose text={description} />;
  const name = required ? label : `${label} (if you like)`;
  if (type === "YES_NO") {
    return (
      <Checkbox
        label={label}
        hint={hint}
        isOn={value === "true"}
        onChange={(isOn) => onChange(String(isOn))}
      />
    );
  }
  if (type === "CHOICE") {
    return (
      <Field
        as="select"
        label={label}
        hint={hint}
        value={value}
        error={error}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Field>
    );
  }
  if (type === "LONG_TEXT" && !secret) {
    return (
      <Field
        as="textarea"
        label={name}
        hint={hint}
        value={value}
        error={error}
        onChange={(event) => onChange(event.target.value)}
        {...FORGET}
      />
    );
  }
  return (
    <div className="relative">
      <Field
        {...FORGET}
        label={name}
        hint={hint}
        // `new-password` keeps a browser from filling in one that it knows.
        type={secret && !isShown ? "password" : "text"}
        autoComplete={secret ? "new-password" : "off"}
        value={value}
        error={error}
        onChange={(event) => onChange(event.target.value)}
      />
      {secret && value !== "" && (
        <button
          type="button"
          className="mh-link absolute top-0 right-0 text-mh-sm"
          aria-pressed={isShown}
          aria-label={`Show the ${label}`}
          onClick={() => setShown(!isShown)}
        >
          {isShown ? "Hide" : "Show"}
        </button>
      )}
    </div>
  );
}
