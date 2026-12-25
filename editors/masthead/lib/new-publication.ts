/** What the form for a new publication starts from, and checks. */
import type { NewPublication } from "./newsroom.js";

/** The languages that a publication can be written in, by their own names. */
export const LANGUAGES: readonly [code: string, name: string][] = [
  ["en", "English"],
  ["de", "Deutsch"],
  ["es", "Español"],
  ["fr", "Français"],
  ["it", "Italiano"],
  ["nl", "Nederlands"],
  ["pl", "Polski"],
  ["pt", "Português"],
  ["sv", "Svenska"],
  ["tr", "Türkçe"],
  ["uk", "Українська"],
  ["ar", "العربية"],
  ["hi", "हिन्दी"],
  ["ja", "日本語"],
  ["ko", "한국어"],
  ["zh", "中文"],
];

export const TIMEZONES: readonly string[] = [
  "UTC",
  ...Intl.supportedValuesOf("timeZone").filter((zone) => zone !== "UTC"),
];

/** The first of the browser's languages that is offered, and its time zone. */
export function guessFrom(
  languages: readonly string[],
  timezone: string | undefined,
): Pick<NewPublication, "language" | "timezone"> {
  const codes = languages.map((language) => language.split("-")[0]);
  return {
    language:
      codes.find((code) => LANGUAGES.some(([known]) => known === code)) ?? "en",
    timezone:
      timezone !== undefined && TIMEZONES.includes(timezone) ? timezone : "UTC",
  };
}

type Names = Pick<NewPublication, "name" | "myName">;

export function problemsOf({ name, myName }: Names): Partial<Names> {
  const found: Partial<Names> = {};
  if (name.trim() === "") found.name = "Give the publication a name.";
  if (myName.trim() === "") {
    found.myName = "Enter your name. Others see it on what you approve.";
  }
  return found;
}
