/** One field for each input of a piece. */
import type { ConnectField, ConnectForm } from "../../lib/newsroom.js";
import { Checkbox, Field, FORGET, SecretField } from "../../ui/index.js";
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

interface OneFieldProps {
  field: ConnectField;
  value: string;
  error?: string;
  onChange: (value: string) => void;
}

function OneField({ field, value, error, onChange }: OneFieldProps) {
  const { label, description, required, secret, type, options } = field;
  const hint = description === null ? undefined : <Prose text={description} />;
  const shared = {
    label: required ? label : `${label} (if you like)`,
    hint,
    error,
  };
  if (secret) return <SecretField {...shared} onChange={onChange} />;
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
        {...shared}
        as="select"
        label={label}
        value={value}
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
  if (type === "LONG_TEXT") {
    return (
      <Field
        {...FORGET}
        {...shared}
        as="textarea"
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }
  return (
    <Field
      {...FORGET}
      {...shared}
      autoComplete="off"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
