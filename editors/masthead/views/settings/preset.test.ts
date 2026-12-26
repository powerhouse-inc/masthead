import { describe, expect, it } from "vitest";
import { sampleModuleOf } from "../../dev/sample.js";
import { roomFor } from "../../dev/testing.js";
import { presetSays, rolesOf, withPlace, type PresetPlace } from "./preset.js";

const { room } = roomFor("noor");
const preset = (id: string) =>
  room.publication.presets.find((one) => one.id === id)!;
const { destinations } = preset("blog-post");

const inWords = (places: PresetPlace[]) =>
  places.map(
    ({ channelId, role, delayMinutes }) =>
      `${channelId} ${role} ${delayMinutes}`,
  );

describe("a preset", () => {
  it("is said in one line", () => {
    expect(presetSays(preset("blog-post"), room)).toBe(
      "The blog, then X after 30 min, Bluesky after 30 min and Discord after 2 h",
    );
    expect(presetSays(preset("short"), room)).toBe("X, Bluesky and Mastodon");
    expect(presetSays(preset("blog-only"), room)).toBe("The blog");
  });

  it("has one main place: another takes over", () => {
    const next = withPlace(destinations, "substack", "MAIN");
    expect(inWords(next)).toEqual([
      "substack MAIN 0",
      "x TEASER 30",
      "bluesky TEASER 30",
      "discord TEASER 120",
    ]);
  });

  it("gains and loses places, and keeps the delay of one that changes", () => {
    const more = withPlace(destinations, "mastodon", "TEASER");
    expect(inWords(more).at(-1)).toBe("mastodon TEASER 30");
    const own = withPlace(destinations, "discord", "POST");
    expect(inWords(own).at(-1)).toBe("discord POST 120");
    expect(withPlace(destinations, "x", null)).toHaveLength(3);
  });

  it("offers only what the module does", () => {
    expect(rolesOf(sampleModuleOf("x"))).toEqual(["TEASER", "POST"]);
    expect(rolesOf(undefined)).toEqual([]);
  });
});
