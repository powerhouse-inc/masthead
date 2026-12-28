import { describe, expect, it } from "vitest";
import { atDesk, value } from "../../dev/testing.js";
import { sampleNewsroom } from "../../dev/sample.js";
import type { PlaceCopy } from "../../lib/newsroom.js";
import { fileName, handedOver } from "./hand-over.js";

const copy: PlaceCopy = {
  ...{
    title: "Letter",
    text: "Sixty-one keys.",
    html: "<p>Sixty-one keys.</p>",
  },
  ...{ excerpt: " ", tags: [], link: null },
  media: [
    {
      ...{ url: "https://switchboard.example/media/a.png", alt: "Keys" },
      ...{ kind: "IMAGE", mimeType: "image/png" },
    },
  ],
};

describe("what a person takes along to publish it by hand", () => {
  it("is the approved copy, word by word, with Masthead's own image", () => {
    expect(handedOver(copy)).toEqual({
      ...{ title: copy.title, text: copy.text, html: copy.html, link: null },
      ...{ summary: null, image: copy.media[0] },
    });
    const more = { ...copy, excerpt: "Keys.", media: [], link: "https://a.b/" };
    expect(handedOver(more)).toMatchObject({
      ...{ summary: "Keys.", image: null, link: "https://a.b/" },
    });
  });

  it("comes from the server, for the place that waits for a person", async () => {
    vi.useFakeTimers();
    const { actions, post } = atDesk(sampleNewsroom());
    const { places } = await value(actions.knownPlaces("letter41"));
    vi.useRealTimers();
    const its = places.find(({ channelId }) => channelId === "substack")!;
    expect(its.copy?.title).toBe(post("letter41").state.title);
    expect(its.copy?.media).toMatchObject([
      { alt: "Three keys of different shapes" },
    ]);
    // Nobody has to paste anything there.
    expect(places.find(({ channelId }) => channelId === "x")?.copy).toBeNull();
  });

  it("has a file with a name that says what it is", () => {
    const [image] = copy.media;
    expect(fileName({ slug: "letter-41" }, image)).toBe("letter-41.png");
    expect(fileName({ slug: null }, { ...image, mimeType: "image/jpeg" })).toBe(
      "image.jpg",
    );
  });
});
