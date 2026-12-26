import { describe, expect, it } from "vitest";
import { modules } from "../../../../integrations/registry.js";
import { roomFor, withChannel } from "../../dev/testing.js";
import { sampleModules } from "../../dev/modules.js";
import { NOT_YET } from "../../lib/not-yet.js";
import {
  countOf,
  galleryOf,
  standOf,
  takesOf,
  type Cell,
  type Shown,
} from "./gallery.js";

const { room } = roomFor("noor");
const ALL: Shown = { category: "all", query: "" };
const cellsOf = (shown: Partial<Shown>, from = room) =>
  galleryOf(sampleModules, from, { ...ALL, ...shown }).flatMap(
    ({ cells }) => cells,
  );
const names = (cells: Cell[]) => cells.map(({ name }) => name);
const module = (id: string) => modules.find((one) => one.id === id)!;

describe("the gallery", () => {
  it("shows every module once, and those that will come", () => {
    const shown = cellsOf({}).map(({ moduleId }) => moduleId);
    const expected = [...sampleModules, ...NOT_YET].map((one) =>
      "id" in one ? one.id : one.moduleId,
    );
    expect(shown.toSorted()).toEqual(expected.toSorted());
  });

  it("starts with the blog, and has a place for a module it doesn't know", () => {
    const strange = { ...module("dev"), id: "strange", name: "Strange" };
    const [first] = galleryOf([strange, ...modules], room, ALL);
    expect(first.id).toBe("publishing");
    expect(names(first.cells).at(0)).toBe("Blog");
    expect(names(first.cells).at(-1)).toBe("Strange");
  });

  it("gives each channel of a module a cell of its own", () => {
    const [x] = room.publication.channels.filter(({ id }) => id === "x");
    const channels = [
      ...room.publication.channels,
      { ...x, id: "x2", name: "X for events", accountLabel: "@events" },
    ];
    const two = { ...room, publication: { ...room.publication, channels } };
    const found = cellsOf({ query: "x" }, two);
    expect(names(found).slice(0, 2)).toEqual(["X", "X for events"]);
    expect(found[1].channel?.id).toBe("x2");
  });

  it("finds by name, account, category and what it is for", () => {
    expect(names(cellsOf({ query: "SLA" }))).toEqual(["Slack"]);
    expect(names(cellsOf({ query: "@putright@social" }))).toEqual(["Mastodon"]);
    expect(names(cellsOf({ query: "newsletter" }))).toEqual([
      "Mailchimp",
      "Buttondown",
    ]);
    expect(names(cellsOf({ query: "zapier" }))).toEqual(["Webhook"]);
    expect(cellsOf({ query: "tiktok" })).toEqual([]);
  });

  it("can show one category only", () => {
    const only = galleryOf(sampleModules, room, {
      ...ALL,
      category: "community",
    });
    expect(only.map(({ id }) => id)).toEqual(["community"]);
  });
});

describe("a cell", () => {
  const stand = (id: string, from = room) =>
    standOf(
      cellsOf({}, from).find((cell) => cell.moduleId === id)!,
      from,
    );

  it("says how its channel is connected", () => {
    expect(stand("blog")).toEqual({ text: "On, built in", mark: "on" });
    expect(stand("x")).toEqual({
      text: "Connected as @putright",
      mark: "on",
    });
    expect(stand("substack").text).toBe(
      "On. Published by hand on letters.putright.example",
    );
    expect(stand("telegram")).toEqual({ text: "Off", mark: "off" });
    expect(stand("instagram")).toEqual({
      text: "Not available yet",
      mark: "off",
    });
  });

  it("is red only where a person is needed", () => {
    expect(stand("linkedin")).toEqual({
      text: "Needs a new sign-in",
      mark: "trouble",
    });
    const cut = {
      connectionState: "DISCONNECTED",
      accountLabel: null,
    } as const;
    expect(stand("x", withChannel(room, "x", cut))).toEqual({
      text: "Not connected yet",
      mark: "trouble",
    });
  });

  it("speaks of a sign-in only where there is one", () => {
    const broken = { connectionState: "NEEDS_RECONNECT" } as const;
    expect(stand("discord", withChannel(room, "discord", broken)).text).toBe(
      "Has to be connected again",
    );
    expect(stand("x", withChannel(room, "x", broken)).text).toBe(
      "Needs a new sign-in",
    );
  });

  it("is calm when it is off, and still says that the sign-in is gone", () => {
    const off = withChannel(room, "x", { enabled: false });
    expect(stand("x", off)).toEqual({
      text: "Off. Connected as @putright",
      mark: "off",
    });
    const both = withChannel(room, "linkedin", { enabled: false });
    expect(stand("linkedin", both)).toEqual({
      text: "Off. Needs a new sign-in",
      mark: "off",
    });
  });
});

describe("the line on top", () => {
  it("counts what gets posts, not what only looks switched on", () => {
    // Blog, Substack, X, Bluesky, Mastodon and Discord. LinkedIn gets nothing.
    expect(countOf(sampleModules, room)).toEqual({
      ready: 6,
      all: sampleModules.length,
      trouble: ["LinkedIn"],
    });
  });
});

describe("what a module takes", () => {
  it("is said in a few words", () => {
    expect(takesOf(module("x"))).toBe("280 characters, images, video");
    expect(takesOf(module("blog"))).toBe("Full posts");
    expect(takesOf(module("substack"))).toBe("Full posts, pasted by hand");
    expect(takesOf(module("mailchimp"))).toBe("Full posts, as an email");
  });

  it("is said of every module", () => {
    for (const one of modules) expect(takesOf(one)).toMatch(/^[A-Z0-9].{5}/);
  });
});
