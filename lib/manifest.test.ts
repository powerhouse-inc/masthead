import { ManifestSchema } from "@powerhousedao/shared/document-model";
import { readFileSync } from "node:fs";
import { serverBudgetFrom } from "../subgraphs/masthead-api/ai/budget.js";
import { defaultFor } from "../subgraphs/masthead-api/ai/defaults.js";

/** What whoever runs the Switchboard sees and sets in Vetra. */
const manifest = JSON.parse(
  readFileSync("powerhouse.manifest.json", "utf8"),
) as { config: { name: string; type: string; default?: string }[] };
const entry = (name: string) =>
  manifest.config.find((one) => one.name === name);

describe("the settings in the manifest", () => {
  it("have the form that Powerhouse reads", () => {
    expect(ManifestSchema.safeParse(manifest).error).toBeUndefined();
  });

  it("name the defaults that the code has", () => {
    expect(entry("MASTHEAD_AI_MONTHLY_USD")?.default).toBe(
      String(serverBudgetFrom({})),
    );
    for (const [name, kind] of [
      ["MASTHEAD_AI_MODEL", "text"],
      ["MASTHEAD_IMAGE_MODEL", "image"],
      ["MASTHEAD_VIDEO_MODEL", "video"],
    ] as const) {
      expect(entry(name)?.default).toBe(defaultFor(kind, {}));
    }
  });

  it("keep the key a secret, and leave the weaker mode off", () => {
    expect(entry("OPENROUTER_API_KEY")?.type).toBe("secret");
    expect(entry("MASTHEAD_WITHOUT_ENFORCEMENT")).toMatchObject({
      type: "var",
    });
    expect(entry("MASTHEAD_WITHOUT_ENFORCEMENT")?.default).toBeUndefined();
  });
});
