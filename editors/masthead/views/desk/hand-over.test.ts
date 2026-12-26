import { describe, expect, it } from "vitest";
import { roomFor } from "../../dev/testing.js";
import type { PostState } from "../../lib/newsroom.js";
import { fileName, handOver } from "./hand-over.js";

const { room, post } = roomFor("noor");
const letter = post("letter41").state;

describe("what a person takes along to publish it by hand", () => {
  it("is all of the post: title, summary, text and image", () => {
    const withSummary = { ...letter, excerpt: "Sixty-one keys." };
    const taken = handOver(withSummary, "substack", room)!;
    expect(taken).toMatchObject({
      title: letter.title,
      summary: "Sixty-one keys.",
      image: { alt: "Three keys of different shapes" },
      link: null,
      lacksLink: false,
    });
    expect(taken.html).toContain("<p>");
    expect(handOver(letter, "substack", room)!.summary).toBeNull();
    expect(
      handOver({ ...letter, coverId: null }, "substack", room)!.image,
    ).toBeNull();
    expect(handOver(letter, "gone", room)).toBeNull();
  });

  it("has the main post's link in a copy, as soon as there is one", () => {
    const glue = post("glue").state;
    const copy: PostState = {
      ...glue,
      destinations: [
        ...glue.destinations,
        {
          ...glue.destinations[0],
          channelId: "substack",
          role: "COPY",
          text: "First [on the blog]({link}).",
        },
      ],
    };
    const url = "https://putright.example/three-glues";
    const taken = handOver(copy, "substack", room)!;
    expect(taken).toMatchObject({ link: url, lacksLink: false });
    expect(taken.html).toContain(`href="${url}"`);
    // It goes at once, so the link may not be there yet.
    const early = { ...copy, deliveries: [] };
    expect(handOver(early, "substack", room)).toMatchObject({
      link: null,
      lacksLink: true,
    });
  });

  it("has a file with a name that says what it is", () => {
    const [image] = letter.media;
    expect(fileName(letter, image)).toBe("letter-41.png");
    expect(fileName({ slug: null }, { ...image, mimeType: "image/jpeg" })).toBe(
      "image.jpg",
    );
  });
});
