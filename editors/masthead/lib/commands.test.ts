import { describe, expect, it } from "vitest";
import { SAMPLE_NOW, sampleNewsroom, type Person } from "../dev/sample.js";
import { commandsFor, findCommands, ideaIn, shortcutOf } from "./commands.js";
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

  it("offers settings only to those who may change them", () => {
    expect(labels("settings")).toEqual(["Open settings"]);
    expect(labels("settings", "mika")).toEqual([]);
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
