import { describe, expect, it } from "vitest";
import type { ChannelCheck } from "../../lib/newsroom.js";
import { endOf } from "./use-connect.js";

const fine: ChannelCheck = {
  state: "CONNECTED",
  account: "@putright",
  readers: null,
  countedAt: null,
  problem: null,
  signIn: false,
  needsKeys: false,
};

describe("a check that ends after somebody has closed the panel", () => {
  it("says how, with the channel's name", () => {
    expect(endOf("X", fine)).toBe("X is connected as @putright.");
    expect(endOf("X", { ...fine, account: null })).toBe("X is connected.");
    expect(endOf("X", { ...fine, signIn: true, account: null })).toBe(
      "X has its keys. Open it again to sign in there.",
    );
    const problem = "Nobody has signed in to this channel yet.";
    expect(endOf("X", { ...fine, problem })).toBe(`X: ${problem}`);
  });
});
