import { expect, it } from "vitest";
import { roomFor } from "../dev/testing.js";
import { aiCommandsFor } from "./ai-commands.js";
import { findCommands } from "./commands.js";
import type { PostDoc } from "./newsroom.js";

const post = (author: string, status: PostDoc["state"]["status"]) => {
  const one = roomFor("noor").post("kettle");
  const state = { ...one.state, status, author: { id: author } };
  return { ...one, state };
};
const labels = (me: "mika" | "dario", one: PostDoc) =>
  aiCommandsFor(one, roomFor(me).room).map(({ label }) => label);

it("has all of it for whoever writes", () => {
  expect(labels("mika", post("mika", "DRAFT"))).toHaveLength(6);
  expect(labels("dario", post("mika", "IN_REVIEW"))).toHaveLength(6);
});

it("has only the check for whoever reads, and once the post is out", () => {
  const check = ["Check the text with the AI"];
  expect(labels("mika", post("wren", "DRAFT"))).toEqual(check);
  expect(labels("dario", post("mika", "PUBLISHED"))).toEqual(check);
});

it("takes one line from the start, and is found by name", () => {
  const all = aiCommandsFor(post("mika", "DRAFT"), roomFor("mika").room);
  expect(findCommands(all, "")).toHaveLength(1);
  expect(findCommands(all, "teasers")[0].label).toMatch(/teasers/);
});
