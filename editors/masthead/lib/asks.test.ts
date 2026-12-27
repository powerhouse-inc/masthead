import { describe, expect, it } from "vitest";
import { SAMPLE_NOW } from "../dev/sample.js";
import { roomFor } from "../dev/testing.js";
import { askSays } from "./asks.js";
import { asksOf } from "./needs.js";
import type { Room } from "./room.js";

const said = (
  me: Parameters<typeof roomFor>[0],
  change: (room: Room) => Room = (room) => room,
) => {
  const { room, posts } = roomFor(me);
  const here = change(room);
  return asksOf(posts, here, SAMPLE_NOW).map((need) =>
    askSays(need, here, SAMPLE_NOW),
  );
};

describe("what only somebody else can do", () => {
  it("names the thing, and whom to ask", () => {
    expect(said("dario")).toEqual([
      {
        title: "A week in the tram depot, on the night shift",
        says: "can’t go to LinkedIn on Thu 14 Jan at 11:00. LinkedIn needs a new sign-in. Ask Noor.",
      },
    ]);
    expect(said("wren")).toEqual([
      {
        title: "Is this worth soldering? Three questions to ask first",
        says: "missed its slot on Fri 8 Jan at 16:00. An editor can give it another one.",
      },
    ]);
  });

  it("says who can change that nobody can approve it", () => {
    const three = said("wren", (room) => ({
      ...room,
      rules: { ...room.rules, requiredApprovals: 3 },
    }));
    expect(three[0]).toEqual({
      title: "How to tell a dead battery from a dead charger",
      says: "can’t be approved. An admin can add one more editor or ask for two approvals only. Ask Noor.",
    });
  });
});
