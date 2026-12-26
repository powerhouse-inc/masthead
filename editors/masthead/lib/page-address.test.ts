import { describe, expect, it } from "vitest";
import { roomFor } from "../dev/testing.js";
import { liveLink } from "./page-address.js";

describe("the link of a place that has the post", () => {
  const { state } = roomFor("noor").post("glue");
  const of = (channelId: string, from = state) =>
    liveLink(
      from,
      from.deliveries.find((one) => one.channelId === channelId)!,
    );

  it("goes with the page once the post is off the blog, and no other does", () => {
    expect(of("blog")).toBe("https://putright.example/three-glues");
    expect(of("x")).toBe("https://x.example/three-glues");
    expect(of("bluesky")).toBeNull();
    const off = { ...state, offBlogAt: "2027-01-12T09:00:00.000Z" };
    expect(of("blog", off)).toBeNull();
    // Somebody may want to delete that one now.
    expect(of("x", off)).toBe("https://x.example/three-glues");
  });
});
