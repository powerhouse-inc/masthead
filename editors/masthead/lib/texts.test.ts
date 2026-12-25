import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { sampleNewsroom } from "../dev/sample.js";
import { asDoc } from "./memory-posts.js";
import { roomOf } from "./room.js";
import { textsOf } from "./texts.js";

const ready = sampleNewsroom().snapshot();
const room = roomOf(ready);
const post = (id: string) => ready.posts.find((one) => one.id === id)!;
const AT = "2027-01-11T09:00:00.000Z";

describe("what a reviewer reads", () => {
  it("is the text of each place, as it goes out", () => {
    const texts = textsOf(post("kettle"), room);
    expect(texts.map(({ name, isLong }) => [name, isLong])).toEqual([
      ["Blog", true],
      ["X", false],
      ["Mastodon", false],
      ["Discord", false],
    ]);
    expect(texts[0].text).toContain("We asked six makers why.");
    expect(texts[1].text).toMatch(/^Turn your kettle over/);
  });

  it("comes with what was approved before", () => {
    const [blog, x] = textsOf(post("kettle"), room);
    expect(blog.approved).toContain("We asked four makers why.");
    expect(x.approved).toBe(x.text);
    expect(textsOf(post("battery"), room)[0].approved).toBeNull();
  });

  it("is made from the title where a teaser has no text of its own", () => {
    const [, x] = textsOf(post("radio"), room);
    expect(x.text).toBe("The radio shop with no internet\n\n{link}");
  });

  it("has nothing approved for a place that came later", () => {
    const built = asDoc(
      buildPost(
        {
          id: "p",
          title: "A post",
          author: "mika",
          at: AT,
          body: "Some words.",
          destinations: [goesTo.main("blog")],
        },
        steps.submitted("mika", AT),
        steps.approved("noor", AT, room.rules),
      ),
    );
    const later = {
      ...built,
      state: {
        ...built.state,
        destinations: [
          ...built.state.destinations,
          {
            channelId: "x",
            role: "TEASER" as const,
            text: "New {link}",
            mediaId: null,
            delayMinutes: 0,
          },
        ],
      },
    };
    const [blog, x] = textsOf(later, room);
    expect(blog.approved).toBe("Some words.");
    expect(x.approved).toBeNull();
  });

  it("leaves out places that are gone", () => {
    const gone = {
      ...room,
      moduleOf: (id: string) => (id === "x" ? undefined : room.moduleOf(id)),
    };
    expect(textsOf(post("tram"), gone).map(({ name }) => name)).toEqual([
      "Blog",
      "LinkedIn",
    ]);
  });
});
