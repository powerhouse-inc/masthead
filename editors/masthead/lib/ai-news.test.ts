import { expect, it } from "vitest";
import { answerSays, videoSays } from "./ai-news.js";

it("names the post only for whoever looks at something else", () => {
  expect(answerSays("draft", true, null)).toBe("The draft is here.");
  expect(answerSays("images", true, "“Gulls”")).toBe(
    "The images for “Gulls” are here.",
  );
});

it("doesn’t call a no an answer", () => {
  expect(answerSays("teasers", false, null)).toBe(
    "There are no teasers. The AI says why.",
  );
});

it("says how a video ended", () => {
  expect(videoSays({ state: "READY" }, "“Gulls”")).toBe(
    "The video for “Gulls” is ready.",
  );
  expect(videoSays({ state: "UNCLEAR" }, null)).toMatch(/^Nobody knows/);
});
