import { describe, expect, it } from "vitest";
import { languageTag, timezoneName, walletAddress } from "./typed.js";

describe("what people type", () => {
  it("is a wallet address in lower case", () => {
    const address = `0x${"aB".repeat(20)}`;
    expect(walletAddress(` ${address} `)).toBe(address.toLowerCase());
    for (const typed of ["", "0x12", "noor", `${address}0`]) {
      expect(walletAddress(typed)).toBeNull();
    }
  });

  it("is a time zone that knows summer time", () => {
    expect(timezoneName("Europe/Lisbon")).toBe("Europe/Lisbon");
    for (const typed of ["Mars/Phobos", "+02:00", ""]) {
      expect(timezoneName(typed)).toBeNull();
    }
  });

  it("is a language in its usual spelling", () => {
    expect(languageTag("de-de")).toBe("de-DE");
    expect(languageTag("not a language")).toBeNull();
    expect(languageTag("")).toBeNull();
  });
});
