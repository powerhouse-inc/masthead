import { afterEach, describe, expect, it, vi } from "vitest";
import { forTheTab, onDevice } from "./device.js";
import { hasLetters, setLetters } from "./use-letters.js";

afterEach(() => vi.unstubAllGlobals());

/** As Chrome and Safari do it, when cookies are switched off. */
const block = () => {
  const blocked = {
    get: () => {
      throw new DOMException("Access is denied", "SecurityError");
    },
    configurable: true,
  };
  for (const name of ["localStorage", "sessionStorage"]) {
    vi.stubGlobal(name, undefined);
    Object.defineProperty(globalThis, name, blocked);
  }
};

describe("a browser that keeps nothing", () => {
  it("has nothing, and says so if something is to be kept", () => {
    block();
    for (const storage of [onDevice, forTheTab]) {
      expect(storage.getItem("one")).toBeNull();
      expect(storage.length).toBe(0);
      expect(storage.key(0)).toBeNull();
      expect(() => storage.removeItem("one")).not.toThrow();
      expect(() => storage.setItem("one", "1")).toThrow();
    }
  });

  it("still knows if letters are shortcuts, for as long as the page is there", () => {
    block();
    expect(hasLetters()).toBe(true);
    setLetters(false);
    expect(hasLetters()).toBe(false);
    setLetters(true);
    expect(hasLetters()).toBe(true);
  });
});
