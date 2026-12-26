import { describe, expect, it } from "vitest";
import { modules } from "../../../../integrations/registry.js";
import forms from "../../dev/connect-forms.json" with { type: "json" };
import { factsOf, guideOf, linked, notesOf } from "./guide.js";

const module = (id: string) => modules.find((one) => one.id === id)!;
const everything = Object.values(forms).flatMap(({ description, fields }) => [
  description,
  ...fields.map((field) => field.description),
]);

describe("what to do at the service first", () => {
  it("is steps where the piece numbers them", () => {
    const { intro, steps } = guideOf(forms.x.description);
    expect(intro).toBe(
      "Masthead posts through a developer app of your own, and X charges for each post.",
    );
    expect(steps).toHaveLength(6);
    expect(steps[0]).toMatch(/^Open https:\/\/console\.x\.com, sign in/);
    expect(steps[4]).toContain("OAuth 2.0 Client ID");
  });

  it("isn't cut at a number that is no step", () => {
    const text = "Up to 1. Then version 2. 0 comes. It has 3. of them.";
    expect(guideOf(text)).toEqual({ intro: text, steps: [] });
    expect(guideOf(null)).toEqual({ intro: "", steps: [] });
  });

  it("keeps every word", () => {
    for (const text of everything) {
      const { intro, steps } = guideOf(text);
      const words = (from: string) => from.replace(/\s|\d\./g, "");
      expect(words([intro, ...steps].join(" "))).toBe(words(text ?? ""));
    }
  });
});

describe("the guide of every piece", () => {
  const all = Object.entries(forms);

  it("is steps for somebody who has never done it", () => {
    for (const [id, { description }] of all) {
      const { intro, steps } = guideOf(description);
      expect(steps.length, id).toBeGreaterThanOrEqual(3);
      expect(intro.length, id).toBeGreaterThan(20);
      expect(intro.length, id).toBeLessThan(260);
      // What a scope or an endpoint is called belongs into a step.
      expect(intro, id).not.toMatch(/[a-z]+:[a-z]+/);
      for (const step of steps) expect(step, id).toMatch(/^\p{Lu}.*\.$/u);
    }
  });

  it("leaves short hints for the fields", () => {
    for (const [id, { fields }] of all) {
      for (const { name, description } of fields) {
        const length = description?.length ?? 0;
        expect(length, `${id} ${name}: ${description}`).toBeLessThan(215);
      }
    }
  });

  it("never puts a token into an address that a browser remembers", () => {
    const { chat } = Object.fromEntries(
      forms.telegram.fields.map(({ name, description }) => [name, description]),
    );
    expect(chat).toMatch(/private window/);
  });
});

describe("addresses in a text", () => {
  it("become links, without the sign after them", () => {
    const text = "Open https://bsky.app/settings/app-passwords (in Bluesky).";
    expect(linked(text)).toEqual([
      { text: "Open " },
      {
        text: "https://bsky.app/settings/app-passwords",
        href: "https://bsky.app/settings/app-passwords",
      },
      { text: " (in Bluesky)." },
    ]);
    expect(linked("See https://dev.to/x. Then go on.")[1].href).toBe(
      "https://dev.to/x",
    );
  });

  it("stay text where something has to be put in first", () => {
    const text = "open https://api.telegram.org/bot<your token>/getUpdates in";
    expect(linked(text)).toEqual([{ text }]);
    expect(linked("It starts with https://. In Zapier")).toEqual([
      { text: "It starts with https://. In Zapier" },
    ]);
  });

  it("stay as they are written, and examples lead nowhere", () => {
    const text = "The front page, such as https://example.com, of your site.";
    expect(linked(text)).toEqual([{ text }]);
    const ghost = "Copy the API URL, such as https://example.ghost.io.";
    expect(linked(ghost)).toEqual([{ text: ghost }]);
  });

  it("are whole in every text of a piece", () => {
    for (const text of everything) {
      for (const { href } of linked(text ?? "")) {
        if (href !== undefined) expect(URL.canParse(href), href).toBe(true);
      }
    }
  });
});

describe("the notes", () => {
  it("have what it costs among the first, for every service", () => {
    for (const { delivery, notes, name } of modules) {
      if (delivery.kind !== "piece") continue;
      const { first, more } = notesOf(notes);
      expect(first.length, name).toBeLessThanOrEqual(3);
      expect([...first, ...more].toSorted()).toEqual(notes.toSorted());
      const says = first.some((note) =>
        /free|paid|plan|charges|no longer supports|gives out no new/i.test(
          note,
        ),
      );
      expect(says, name).toBe(true);
    }
  });
});

describe("what it costs", () => {
  it("is said in all cases, such as another plan on WordPress.com", () => {
    const { first } = notesOf(module("wordpress").notes);
    expect(first.some((note) => note.includes("WordPress.com"))).toBe(true);
    expect(first.some((note) => note.startsWith("Free"))).toBe(true);
  });
});

describe("the facts", () => {
  it("say what a post for it can be", () => {
    expect(factsOf(module("telegram"))).toEqual([
      ["Used for", "teasers, posts of their own"],
      ["Length", "4,096 characters, 1,024 with an image or video"],
      ["Image", "if you like"],
      ["Video", "if you like"],
      ["Link back", "not always. If not, a person is asked for it"],
    ]);
    const facts = Object.fromEntries(factsOf(module("substack")));
    expect(facts["Used for"]).toMatch(/main place/);
    expect(facts["Link back"]).toBe("a person brings it back");
  });
});
