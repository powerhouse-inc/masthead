import { describe, expect, it } from "vitest";
import { SAMPLE_NOW, sampleNewsroom, type Person } from "../dev/sample.js";
import {
  commandsFor,
  digitOf,
  findCommands,
  ideaIn,
  isSearch,
  shortcutOf,
} from "./commands.js";
import { roomOf } from "./room.js";

const commands = (me: Person = "noor") => {
  const { posts } = sampleNewsroom({ me }).snapshot();
  return commandsFor(
    posts,
    roomOf(sampleNewsroom({ me }).snapshot()),
    SAMPLE_NOW,
  );
};
const labels = (query: string, me?: Person) =>
  findCommands(commands(me), query).map(({ label }) => label);

describe("an idea in the palette", () => {
  it("is anything that somebody types, and comes last", () => {
    expect(ideaIn("lint in pockets")).toEqual({
      title: "lint in pockets",
      isMeant: false,
    });
    expect(ideaIn(" ab ")).toBeNull();
    expect(ideaIn("")).toBeNull();
  });
  it("comes first once somebody says that it is one", () => {
    expect(ideaIn("idea: lint in pockets")).toEqual({
      title: "lint in pockets",
      isMeant: true,
    });
    expect(ideaIn("Idea  tea")).toEqual({ title: "tea", isMeant: true });
    expect(ideaIn("idea: ")).toBeNull();
    expect(ideaIn("ideal chairs")?.isMeant).toBe(false);
  });
});

describe("a search with many results", () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      key: `post ${index}`,
      label: `Umbrella ${index}`,
    }));
  it("never leaves any out without a word", () => {
    expect(findCommands(many(12), "umbrella")).toHaveLength(12);
    const found = findCommands(many(13), "umbrella ");
    expect(found).toHaveLength(12);
    expect(found.at(-1)).toMatchObject({
      label: "See all of them on the board",
      href: "#/board?find=umbrella",
    });
  });
  it("starts with the third letter", () => {
    expect(["", "um", "idea: umbrella"].some(isSearch)).toBe(false);
    expect(isSearch("umb")).toBe(true);
  });
});

describe("what the palette offers", () => {
  it("starts with the ways to get around, then what comes next", () => {
    const shown = labels("");
    expect(shown.slice(0, 2)).toEqual(["New post", "Open the desk"]);
    expect(shown).toContain("The sewing machine that outlived its factory");
    expect(shown.length).toBeLessThanOrEqual(14);
  });

  it("finds a post by any word of its title, the best match first", () => {
    expect(labels("sew")[0]).toBe(
      "The sewing machine that outlived its factory",
    );
    expect(labels("The")[0]).toMatch(/^The /);
    expect(labels("kettle screws")).toEqual(["Why your kettle has no screws"]);
  });

  it("finds without accents, in any case, and with a letter left out", () => {
    expect(labels("CAFE")).toEqual(["What a repair café costs to run"]);
    expect(labels("calndar")).toEqual(["Open the calendar"]);
  });

  it("finds nothing for nonsense", () => {
    expect(labels("qqqq")).toEqual([]);
  });

  it("doesn't list what is archived", () => {
    expect(labels("holidays")).toEqual([]);
  });

  it("offers settings to everybody, since everybody may read them", () => {
    expect(labels("settings")).toEqual(["Open settings"]);
    expect(labels("settings", "mika")).toEqual(["Open settings"]);
  });

  it("says when a post goes out", () => {
    const [sewing] = findCommands(commands(), "sewing");
    expect(sewing).toMatchObject({ hint: "Today, 10:00", status: "APPROVED" });
  });
});

describe("shortcuts", () => {
  const key = (name: string, held: Partial<KeyboardEvent> = {}) => ({
    key: name,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...held,
  });

  it("are single letters, in either case", () => {
    expect(shortcutOf(key("n"), false)).toBe("new");
    expect(shortcutOf(key("D"), false)).toBe("desk");
    expect(shortcutOf(key("x"), false)).toBeNull();
  });

  it("can be switched off, for people whose hands or voice press by chance", () => {
    expect(shortcutOf(key("n"), false, false)).toBeNull();
    expect(shortcutOf(key("k", { ctrlKey: true }), false, false)).toBe(
      "palette",
    );
    expect(shortcutOf(key("z", { ctrlKey: true }), false, false)).toBe("undo");
  });

  it("leave typing and the browser's own keys alone", () => {
    expect(shortcutOf(key("n"), true)).toBeNull();
    expect(shortcutOf(key("n", { ctrlKey: true }), false)).toBeNull();
    expect(shortcutOf(key("d", { metaKey: true }), false)).toBeNull();
    expect(shortcutOf(key("c", { altKey: true }), false)).toBeNull();
  });

  it("open the palette from anywhere, also while typing", () => {
    expect(shortcutOf(key("k", { ctrlKey: true }), true)).toBe("palette");
    expect(shortcutOf(key("K", { metaKey: true }), false)).toBe("palette");
  });

  it("undo what the app has just done, but never in a text", () => {
    expect(shortcutOf(key("z", { ctrlKey: true }), false)).toBe("undo");
    expect(shortcutOf(key("z", { metaKey: true }), false)).toBe("undo");
    expect(shortcutOf(key("z", { ctrlKey: true }), true)).toBeNull();
    const redo = key("Z", { ctrlKey: true, shiftKey: true });
    expect(shortcutOf(redo, false)).toBeNull();
  });
});

describe("keys on other keyboards", () => {
  const none = {
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
  };
  it("count by their place where the letters aren't Latin", () => {
    // N and K on a Russian keyboard.
    expect(shortcutOf({ ...none, key: "т", code: "KeyN" }, false)).toBe("new");
    const ctrl = { ...none, ctrlKey: true };
    expect(shortcutOf({ ...ctrl, key: "л", code: "KeyK" }, false)).toBe(
      "palette",
    );
  });
  it("count by their letter where they are", () => {
    // On Dvorak, B stands where others have N.
    expect(shortcutOf({ ...none, key: "b", code: "KeyN" }, false)).toBe(
      "board",
    );
    expect(shortcutOf({ ...none, key: "m", code: "KeyN" }, false)).toBeNull();
  });
  it("mean nothing with AltGr, which writes other signs", () => {
    const altGr = (key: string, code: string) => ({
      ...none,
      key,
      code,
      getModifierState: (name: string) => name === "AltGraph",
    });
    // As Linux tells it: neither Ctrl nor Alt.
    expect(shortcutOf(altGr("d", "KeyD"), false)).toBeNull();
    expect(shortcutOf(altGr("ð", "KeyD"), false)).toBeNull();
    expect(digitOf(altGr("2", "Digit2"))).toBeNull();
    expect(digitOf(altGr("²", "Digit2"))).toBeNull();
    const ctrl = { ...altGr("k", "KeyK"), ctrlKey: true };
    expect(shortcutOf(ctrl, false)).toBeNull();
  });
  it("give a number also where it needs Shift", () => {
    expect(digitOf({ key: "3", code: "Digit3", shiftKey: false })).toBe(3);
    // French: the 1 without Shift, and with it.
    expect(digitOf({ key: "&", code: "Digit1", shiftKey: false })).toBe(1);
    expect(digitOf({ key: "1", code: "Digit1", shiftKey: true })).toBe(1);
    expect(digitOf({ key: "7", code: "Numpad7", shiftKey: false })).toBe(7);
    // An exclamation mark is no number.
    expect(digitOf({ key: "!", code: "Digit1", shiftKey: true })).toBeNull();
    expect(digitOf({ key: "0", code: "Digit0", shiftKey: false })).toBeNull();
  });
});
