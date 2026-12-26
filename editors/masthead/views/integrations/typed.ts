/** What somebody types into the form of a piece, before it is sent. */
import type { ConnectField, ConnectForm } from "../../lib/newsroom.js";

/** By the name of the field. Never kept anywhere but on the screen. */
export type Typed = Readonly<Partial<Record<string, string>>>;

export const valueOf = (typed: Typed, { name, defaultValue }: ConnectField) =>
  typed[name] ?? defaultValue ?? "";

/** `API key` and `Client Secret` keep their capitals. */
const lower = (label: string) =>
  /^\P{Lu}*$/u.test(label.slice(1))
    ? label.slice(0, 1).toLowerCase() + label.slice(1)
    : label;

/** What is wrong with it already, by field. */
export function missingIn({ fields }: ConnectForm, typed: Typed): Typed {
  return Object.fromEntries(
    fields
      .filter((field) => field.required && valueOf(typed, field).trim() === "")
      .map(({ name, label }) => [name, `Enter the ${lower(label)}.`]),
  );
}

/** Every field of the form, as the server wants it. */
export const keysOf = (
  { fields }: ConnectForm,
  typed: Typed,
): Record<string, string> =>
  Object.fromEntries(
    fields.map((field) => [field.name, valueOf(typed, field).trim()]),
  );

/** What stays once the keys are saved: nothing that is secret. */
export function withoutSecrets({ fields }: ConnectForm, typed: Typed): Typed {
  const secret = new Set(
    fields.filter((field) => field.secret).map(({ name }) => name),
  );
  return Object.fromEntries(
    Object.entries(typed).filter(([name]) => !secret.has(name)),
  );
}
