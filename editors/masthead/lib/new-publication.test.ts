import { describe, expect, it } from "vitest";
import { guessFrom, problemsOf, TIMEZONES } from "./new-publication.js";

describe("creating a publication", () => {
  it("takes the time zone and the language from the browser", () => {
    expect(guessFrom(["pt-PT", "en"], "Europe/Lisbon")).toEqual({
      timezone: "Europe/Lisbon",
      language: "pt",
    });
  });

  it("falls back to what it offers", () => {
    expect(guessFrom(["xx-YY"], "Mars/Olympus")).toEqual({
      timezone: "UTC",
      language: "en",
    });
    expect(guessFrom([], undefined)).toMatchObject({ language: "en" });
  });

  it("knows the zones, UTC among them", () => {
    expect(TIMEZONES).toContain("Europe/Berlin");
    expect(TIMEZONES).toContain("UTC");
  });

  it("says what is missing", () => {
    expect(problemsOf({ name: " ", myName: "" })).toEqual({
      name: "Give the publication a name.",
      myName: "Enter your name. Others see it on what you approve.",
    });
    expect(problemsOf({ name: "Put Right", myName: "Noor" })).toEqual({});
  });
});
