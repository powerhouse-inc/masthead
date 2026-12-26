import { describe, expect, it } from "vitest";
import json from "../../dev/connect-forms.json" with { type: "json" };
import type { ConnectForm } from "../../lib/newsroom.js";
import { keysOf, missingIn, withoutSecrets } from "./typed.js";

const forms = json as Record<string, ConnectForm>;

describe("the form of a piece", () => {
  it("says what is missing, by its name", () => {
    expect(missingIn(forms.telegram, { botToken: "  " })).toEqual({
      botToken: "Enter the bot token.",
      chat: "Enter the channel or group.",
    });
    expect(missingIn(forms.linkedin, {})).toEqual({
      client_id: "Enter the Client ID.",
      client_secret: "Enter the Client Secret.",
    });
    expect(missingIn(forms.ghost, { address: "https://a.example" })).toEqual({
      adminKey: "Enter the Admin API key.",
    });
  });

  it("doesn't ask for what has a value to start with", () => {
    const { visibility } = keysOf(forms.mastodon, { accessToken: " t " });
    expect(visibility).toBe("public");
    expect(missingIn(forms.mastodon, {}).visibility).toBeUndefined();
  });

  it("sends every field, without the spaces of a copied one", () => {
    const keys = keysOf(forms.telegram, { botToken: " 1:a\n", chat: "@a" });
    expect(keys).toEqual({ botToken: "1:a", chat: "@a" });
  });

  it("forgets the secrets, of every piece", () => {
    for (const form of Object.values(forms)) {
      const typed = Object.fromEntries(
        form.fields.map(({ name }) => [name, `typed ${name}`]),
      );
      const kept = withoutSecrets(form, typed);
      for (const { name, secret } of form.fields) {
        expect(name in kept).toBe(!secret);
      }
    }
  });
});
