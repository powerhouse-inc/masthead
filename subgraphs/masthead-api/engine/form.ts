/**
 * What a person fills in to connect a channel. The form comes from the piece,
 * by way of the engine, so there is nothing to keep in step.
 */
import { problem } from "../errors.js";
import { ask, type Host } from "./runtime.js";
import type { Piece } from "./workflows.js";

export interface Field {
  name: string;
  label: string;
  description: string | null;
  required: boolean;
  /** It is never shown again, and stored encrypted. */
  secret: boolean;
  type: "TEXT" | "LONG_TEXT" | "YES_NO" | "CHOICE";
  options: { label: string; value: string }[];
  defaultValue: string | null;
}

export interface Form {
  /** How the engine calls this way to sign in. */
  authType: "CUSTOM_AUTH" | "OAUTH2";
  description: string | null;
  fields: Field[];
}

/** An input of a piece, as the engine describes it. */
interface Prop {
  name: string;
  displayName: string;
  type: string;
  required: boolean;
  description?: string;
  defaultValue?: string | number | boolean | null;
  staticOptions?: { label: string; value: unknown }[];
}

interface Descriptor {
  auth?: { type: string; description?: string; props?: Prop[] } | null;
}

const TYPES: Partial<Record<string, Field["type"]>> = {
  SHORT_TEXT: "TEXT",
  SECRET_TEXT: "TEXT",
  LONG_TEXT: "LONG_TEXT",
  CHECKBOX: "YES_NO",
  STATIC_DROPDOWN: "CHOICE",
};

function fieldOf(prop: Prop): Field {
  const type = TYPES[prop.type];
  if (!type) throw new Error(`No field for an input of type ${prop.type}`);
  return {
    name: prop.name,
    label: prop.displayName,
    description: prop.description ?? null,
    required: prop.required,
    secret: prop.type === "SECRET_TEXT",
    type,
    options: (prop.staticOptions ?? []).map(({ label, value }) => ({
      label,
      value: String(value),
    })),
    defaultValue: prop.defaultValue == null ? null : String(prop.defaultValue),
  };
}

/** The engine's own names for a developer app. The pieces don't list them. */
const APP: Field[] = [
  { name: "client_id", label: "Client ID", secret: false },
  { name: "client_secret", label: "Client Secret", secret: true },
].map((field) => ({
  ...field,
  description: null,
  required: true,
  type: "TEXT",
  options: [],
  defaultValue: null,
}));

const DESCRIPTOR = `query ($block: BlockInput!) {
  workflowRuntime { blockDescriptor(block: $block) }
}`;

/** The form of a piece. */
export async function formOf(host: Host, piece: Piece): Promise<Form> {
  const { pieceName, pieceVersion, actionName: name } = piece;
  const block = { pieceName, pieceVersion, name, kind: "action" };
  const { blockDescriptor } = await ask<{ blockDescriptor: Descriptor | null }>(
    host,
    DESCRIPTOR,
    { block },
  );
  const auth = blockDescriptor?.auth;
  if (auth?.type !== "CUSTOM_AUTH" && auth?.type !== "OAUTH2") {
    throw new Error(`${pieceName} doesn't say how to connect it`);
  }
  return {
    authType: auth.type,
    description: auth.description ?? null,
    fields: [
      ...(auth.type === "OAUTH2" ? APP : []),
      ...(auth.props ?? []).map(fieldOf),
    ],
  };
}

/** The address that has to be registered with a developer app. */
export async function redirectUri(host: Host): Promise<string | null> {
  const { oauthRedirectUri } = await ask<{ oauthRedirectUri: string | null }>(
    host,
    "query { workflowRuntime { oauthRedirectUri } }",
  );
  // A path alone comes from a Switchboard that doesn't know its own address.
  return oauthRedirectUri && URL.canParse(oauthRedirectUri)
    ? oauthRedirectUri
    : null;
}

export interface Filled {
  /** What goes into the document. */
  config: { [name: string]: string | boolean };
  secrets: Map<string, string>;
}

/**
 * Sorts what a person entered into settings and secrets. No message quotes a
 * value, nor a name that the form doesn't have: it could be a value.
 */
export function filledIn(
  { fields }: Form,
  entered: readonly { name: string; value: string }[],
): Filled {
  const values = new Map(
    entered.map(({ name, value }) => [name, value.trim()]),
  );
  if (
    values.size < entered.length ||
    entered.some(({ name }) => !fields.some((field) => field.name === name))
  ) {
    throw problem(
      "UNKNOWN_FIELD",
      "This form has changed. Reload the page and fill it in again.",
    );
  }
  const valueOf = ({ name, defaultValue }: Field) =>
    values.get(name) || (defaultValue ?? "");
  const missing = fields.filter((field) => field.required && !valueOf(field));
  if (missing.length > 0) {
    const labels = missing.map(({ label }) => label).join(", ");
    throw problem("FIELD_MISSING", `Fill in what is missing: ${labels}.`);
  }
  const filled: Filled = { config: {}, secrets: new Map() };
  for (const field of fields) {
    const value = valueOf(field);
    if (!value) continue;
    if (field.secret) filled.secrets.set(field.name, value);
    else filled.config[field.name] = settingOf(field, value);
  }
  return filled;
}

function settingOf({ type, label, options }: Field, value: string) {
  if (type === "YES_NO") {
    if (value === "true" || value === "false") return value === "true";
    throw problem("INVALID_FIELD", `Choose yes or no for “${label}”.`);
  }
  if (type === "CHOICE" && !options.some((option) => option.value === value)) {
    throw problem("INVALID_FIELD", `Choose one of the options of “${label}”.`);
  }
  return value;
}
