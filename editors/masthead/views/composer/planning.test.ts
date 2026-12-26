import { describe, expect, it } from "vitest";
import { roomFor } from "../../dev/testing.js";
import { MINUTE } from "../../lib/time.js";
import { alsoThen, hasPassed } from "./planning.js";

const { posts, post } = roomFor("noor");
const at = (day: number, time: string) =>
  Date.parse(`2027-01-${day}T${time}:00.000Z`);

describe("another time for a post", () => {
  it("can be one that another post has, and says so", () => {
    expect(alsoThen(posts, post("bulb"), at(14, "10:00"))?.id).toBe("tram");
    expect(alsoThen(posts, post("bulb"), at(14, "10:01"))).toBeNull();
    // Its own time is no other post's, and an archived one goes nowhere.
    expect(alsoThen(posts, post("tram"), at(14, "10:00"))).toBeNull();
    const gone = posts.map((one) =>
      one.id === "tram"
        ? { ...one, state: { ...one.state, status: "ARCHIVED" as const } }
        : one,
    );
    expect(alsoThen(gone, post("bulb"), at(14, "10:00"))).toBeNull();
  });

  it("doesn't stay chosen once it has passed", () => {
    const now = at(12, "10:00");
    const slot = { is: "slot", at: now, slotId: "2-10:00" } as const;
    expect(hasPassed(slot, now - MINUTE)).toBe(false);
    expect(hasPassed(slot, now)).toBe(true);
    expect(hasPassed({ is: "swap", at: now, otherId: "p" }, now)).toBe(true);
    // What is typed says so itself, and keeps what was typed.
    expect(hasPassed({ is: "time" }, now)).toBe(false);
    expect(hasPassed(null, now)).toBe(false);
  });
});
