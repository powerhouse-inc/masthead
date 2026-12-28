import { expect, it } from "vitest";
import { findQuote, fitOf, withPart } from "./fit.js";

const WAS = "One gull came back.\n\nNobody knows why.\n\nWe asked.";
const NEXT = withPart(WAS, 21, "Nobody knows why.", "Why? Nobody can say.");

it("puts it in the place of what was marked, or of all", () => {
  expect(NEXT).toBe("One gull came back.\n\nWhy? Nobody can say.\n\nWe asked.");
  expect(withPart(WAS, 0, null, "Gulls.")).toBe("Gulls.");
});

it("fits as long as nobody has changed the text", () => {
  expect(fitOf("body", WAS, NEXT, WAS)).toBe("same");
});

it("fits beside what somebody has changed elsewhere", () => {
  const now = WAS.replace("We asked.", "We asked the keeper.");
  expect(fitOf("body", WAS, NEXT, now)).toBe("beside");
});

it("doesn’t fit once the same words have changed", () => {
  const now = WAS.replace("Nobody knows why.", "The keeper knows why.");
  expect(fitOf("body", WAS, NEXT, now)).toBe("changed");
});

it("knows that it was taken", () => {
  expect(fitOf("title", "", "Gulls", "Gulls")).toBe("there");
});

it("asks whoever comes back to look, unless there is nothing", () => {
  expect(fitOf("title", null, "Gulls", "")).toBe("same");
  expect(fitOf("title", null, "Gulls", "Terns")).toBe("changed");
});

it("doesn’t take the place of words that came where there were none", () => {
  expect(fitOf("title", "", "Gulls", "Terns")).toBe("changed");
});

it("finds a quote, or says that it is gone", () => {
  expect(findQuote(WAS, "Nobody knows")).toEqual([21, 33]);
  expect(findQuote(WAS, "Everybody knows")).toBeNull();
});
