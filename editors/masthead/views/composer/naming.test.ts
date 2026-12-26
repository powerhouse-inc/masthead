import { describe, expect, it } from "vitest";
import { roomFor } from "../../dev/testing.js";
import { newsSays } from "./naming.js";

const { room, post } = roomFor("noor");
const { state } = post("kettle");
const [{ id: image }] = state.media;

describe("what others have changed", () => {
  it("is said with their names, a sentence for each", () => {
    expect(
      newsSays(
        [
          {
            what: "words",
            field: "body",
            was: "One",
            now: "One two",
            by: ["dario"],
          },
          {
            what: "words",
            field: "text:x",
            was: "One",
            now: "One two",
            by: ["dario"],
          },
          { what: "place", channelId: "bluesky", now: "new", by: ["dario"] },
          {
            what: "words",
            field: "slug",
            was: "one",
            now: "one-two",
            by: ["dario"],
          },
          { what: "cover", by: [] },
          {
            what: "words",
            field: "title",
            was: "One",
            now: "One two",
            by: ["noor"],
          },
        ],
        room,
        state,
      ),
    ).toBe(
      "Dario changed the text (1 new word), the text for X (1 new word) and the address and added Bluesky. Somebody changed the cover. You, in another window, changed the title (1 new word).",
    );
    expect(
      newsSays(
        [
          { what: "file", mediaId: image, now: "new", by: ["mika"] },
          { what: "place", channelId: "x", now: "gone", by: ["mika"] },
        ],
        room,
        state,
      ),
    ).toBe("Mika added an image and took X out.");
  });
});
