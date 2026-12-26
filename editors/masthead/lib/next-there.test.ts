import { describe, expect, it } from "vitest";
import { roomFor, withChannel } from "../dev/testing.js";
import { heldPlaces } from "./places.js";
import { nextThere } from "./next-there.js";

const { room, posts } = roomFor("noor");
const ids = (found: { post: { id: string } }[]) =>
  found.map(({ post }) => post.id);

describe("what is planned for a channel", () => {
  it("goes there, the next one first", () => {
    const { planned, held } = nextThere("x", posts, room, true);
    expect(ids(planned).at(0)).toBe("sewing");
    expect(planned.length).toBeGreaterThan(5);
    const times = planned.flatMap(({ at }) => at ?? []);
    expect(times).toEqual(times.toSorted((one, other) => one - other));
    for (const { post } of held) {
      expect(heldPlaces(post.state, room)).toContain("x");
    }
  });

  it("only waits while the channel gets nothing", () => {
    const all = nextThere("x", posts, room, true);
    const count = all.planned.length + all.held.length;
    for (const change of [
      { enabled: false },
      { connectionState: "NEEDS_RECONNECT" },
      { connectionState: "DISCONNECTED" },
    ] as const) {
      const other = withChannel(room, "x", change);
      const { planned, held } = nextThere("x", posts, other, true);
      expect(planned).toEqual([]);
      expect(held).toHaveLength(count);
    }
  });

  it("waits without workflows, unless people publish there by hand", () => {
    const { planned, held } = nextThere("x", posts, room, false);
    expect(planned).toEqual([]);
    expect(ids(held)).toContain("sewing");
    // The blog and a hand-off don't need them.
    expect(nextThere("blog", posts, room, false).planned.length).toBe(
      nextThere("blog", posts, room, true).planned.length,
    );
  });

  it("is nothing where nothing goes", () => {
    expect(nextThere("telegram", posts, room, true)).toEqual({
      planned: [],
      held: [],
    });
  });
});
