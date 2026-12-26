/**
 * The dev page shows the real forms. Pieces only run on a server, so what the
 * page needs of them is written down in `connect-forms.json`, and this test
 * fails once they differ. `pnpm exec vitest run -u editors/masthead/dev` writes
 * it again.
 */
import { describe, expect, it } from "vitest";
import { modules } from "../../../integrations/registry.js";
import type { ConnectField, ConnectForm } from "../lib/newsroom.js";

interface Prop {
  displayName: string;
  type: string;
  required: boolean;
  description?: string;
  defaultValue?: string | boolean;
  options?: { options: { label: string; value: unknown }[] };
}
interface Auth {
  type: string;
  description?: string;
  props?: Record<string, Prop>;
}

const TYPES: Record<string, ConnectField["type"]> = {
  SHORT_TEXT: "TEXT",
  SECRET_TEXT: "TEXT",
  LONG_TEXT: "LONG_TEXT",
  CHECKBOX: "YES_NO",
  STATIC_DROPDOWN: "CHOICE",
};

/** As `subgraphs/masthead-api/engine/form.ts` makes it of what the engine says. */
const fieldOf = ([name, prop]: [string, Prop]): ConnectField => ({
  name,
  label: prop.displayName,
  description: prop.description ?? null,
  required: prop.required,
  secret: prop.type === "SECRET_TEXT",
  type: TYPES[prop.type],
  options: (prop.options?.options ?? []).map(({ label, value }) => ({
    label,
    value: String(value),
  })),
  defaultValue: prop.defaultValue == null ? null : String(prop.defaultValue),
});

const APP = [
  ["client_id", { displayName: "Client ID", type: "SHORT_TEXT" }],
  ["client_secret", { displayName: "Client Secret", type: "SECRET_TEXT" }],
] as const;

function formOf({ type, description, props = {} }: Auth): ConnectForm {
  const signIn = type === "OAUTH2";
  const app = APP.map(([name, prop]) =>
    fieldOf([name, { ...prop, required: true }]),
  );
  return {
    description: description ?? null,
    signIn,
    callbackAddress: signIn
      ? "https://switchboard.example/workflows/oauth/callback"
      : null,
    fields: [...(signIn ? app : []), ...Object.entries(props).map(fieldOf)],
  };
}

describe("a module", () => {
  it("says whether people sign in there, as its piece does", async () => {
    const { default: forms } = await import("./connect-forms.json", {
      with: { type: "json" },
    });
    const all = forms as Partial<Record<string, ConnectForm>>;
    for (const { id, signIn = false } of modules) {
      expect(signIn, id).toBe(all[id]?.signIn ?? false);
    }
  });
});

describe("the forms of the dev page", () => {
  it("are those of the pieces", async () => {
    const forms: [string, ConnectForm][] = [];
    for (const { id, delivery } of modules) {
      if (delivery.kind !== "piece") continue;
      const path = new URL(`../../../pieces/${id}/index.ts`, import.meta.url);
      const { default: piece } = (await import(
        /* @vite-ignore */ path.href
      )) as { default: { auth?: Auth | Auth[] } };
      const auth = [piece.auth ?? []].flat().at(0);
      if (!auth) throw new Error(`${id} has no way to sign in.`);
      forms.push([id, formOf(auth)]);
    }
    const text = `${JSON.stringify(Object.fromEntries(forms), null, 2)}\n`;
    await expect(text).toMatchFileSnapshot("./connect-forms.json");
  });
});
